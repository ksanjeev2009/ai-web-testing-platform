/**
 * Passive HTTP security header, version disclosure, and caching checks.
 */

import { sanitizeText } from "../../../browser-testing/src/index.js";
import type { SecurityFinding } from "../types.js";

function parseCsp(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    map.set(tokens[0]!.toLowerCase(), tokens.slice(1).map((t) => t.toLowerCase()));
  }
  return map;
}

export function checkHeadersDisclosureAndCache(
  headers: Headers,
  targetUrl: string,
  pageIndex: number
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const isHttps = targetUrl.startsWith("https://");
  const prefix = `p${pageIndex}`;

  // 1. HSTS (HTTPS targets only)
  const hsts = headers.get("strict-transport-security")?.trim() ?? null;
  if (isHttps) {
    const maxAge = Number(hsts?.match(/max-age\s*=\s*(\d+)/i)?.[1] ?? 0);
    const ok = Boolean(hsts && maxAge >= 15_768_000);
    findings.push({
      id: `${prefix}-hsts`,
      checkId: ok ? "hsts-configured" : hsts ? "weak-hsts" : "missing-hsts",
      title: ok ? "HSTS header is properly configured" : "Missing or weak Strict-Transport-Security header",
      target: targetUrl,
      category: "headers",
      severity: ok ? "info" : hsts ? "medium" : "high",
      disposition: ok ? "passed" : "confirmed",
      status: ok ? "PASS" : "FAIL",
      confidence: "high",
      evidence: hsts ? sanitizeText(hsts, 180) : "Strict-Transport-Security header absent",
      reproductionSteps: `Send GET ${targetUrl} and inspect response headers.`,
      impact: "Without adequate HSTS, browsers may allow protocol-downgrade attempts on first navigation.",
      remediation: "Set `Strict-Transport-Security: max-age=31536000; includeSubDomains` on HTTPS responses.",
    });
  }

  // 2. CSP
  const csp = headers.get("content-security-policy")?.trim() ?? null;
  if (!csp) {
    findings.push({
      id: `${prefix}-csp`,
      checkId: "missing-csp",
      title: "Missing Content-Security-Policy (CSP) header",
      target: targetUrl,
      category: "headers",
      severity: "high",
      disposition: "confirmed",
      status: "FAIL",
      confidence: "high",
      evidence: "Content-Security-Policy header absent",
      reproductionSteps: `Send GET ${targetUrl} and inspect Content-Security-Policy.`,
      impact: "Missing CSP weakens defense-in-depth against XSS and untrusted script execution.",
      remediation: "Deploy a strict CSP starting from `default-src 'self'` without `'unsafe-inline'` or `'unsafe-eval'`.",
    });
  } else {
    const directives = parseCsp(csp);
    const scriptSrc = directives.get("script-src") ?? directives.get("default-src") ?? [];
    const defaultSrc = directives.get("default-src") ?? [];
    const issues: string[] = [];
    if (scriptSrc.includes("'unsafe-eval'")) issues.push("'unsafe-eval'");
    if (scriptSrc.includes("'unsafe-inline'")) issues.push("'unsafe-inline'");
    if (scriptSrc.includes("*") || defaultSrc.includes("*")) issues.push("wildcard '*'");
    const ok = issues.length === 0;
    findings.push({
      id: `${prefix}-csp`,
      checkId: ok ? "csp-configured" : "weak-csp",
      title: ok ? "CSP header present without unsafe script wildcards" : "CSP permits unsafe directives",
      target: targetUrl,
      category: "headers",
      severity: ok ? "info" : "medium",
      disposition: ok ? "passed" : "confirmed",
      status: ok ? "PASS" : "FAIL",
      confidence: "high",
      evidence: ok ? sanitizeText(csp, 200) : `Unsafe directive(s): ${issues.join(", ")}`,
      reproductionSteps: `Send GET ${targetUrl} and inspect Content-Security-Policy directives.`,
      impact: "Permissive CSP directives significantly reduce XSS protection.",
      remediation: "Use nonces or hashes instead of `'unsafe-inline'`, `'unsafe-eval'`, or wildcard `*`.",
    });
  }

  // 3. X-Content-Type-Options
  const xcto = headers.get("x-content-type-options")?.trim() ?? null;
  const xctoOk = xcto?.toLowerCase() === "nosniff";
  findings.push({
    id: `${prefix}-xcto`,
    checkId: xctoOk ? "xcto-configured" : "missing-xcto",
    title: xctoOk ? "X-Content-Type-Options set to nosniff" : "Missing or invalid X-Content-Type-Options",
    target: targetUrl,
    category: "headers",
    severity: xctoOk ? "info" : "medium",
    disposition: xctoOk ? "passed" : "confirmed",
    status: xctoOk ? "PASS" : "FAIL",
    confidence: "high",
    evidence: xcto ? sanitizeText(xcto, 80) : "Header absent",
    reproductionSteps: `Send GET ${targetUrl} and inspect X-Content-Type-Options.`,
    impact: "Browsers may MIME-sniff non-script responses into executable content.",
    remediation: "Return `X-Content-Type-Options: nosniff` on all responses.",
  });

  // 4. Framing protection
  const xfo = headers.get("x-frame-options")?.trim() ?? null;
  const hasFrameAncestors = Boolean(csp && parseCsp(csp).has("frame-ancestors"));
  const framingOk = Boolean((xfo && /^(DENY|SAMEORIGIN)$/i.test(xfo)) || hasFrameAncestors);
  findings.push({
    id: `${prefix}-framing`,
    checkId: framingOk ? "framing-protected" : "missing-framing-protection",
    title: framingOk ? "Clickjacking protection configured" : "Missing framing/clickjacking protection",
    target: targetUrl,
    category: "headers",
    severity: framingOk ? "info" : "medium",
    disposition: framingOk ? "passed" : "confirmed",
    status: framingOk ? "PASS" : "FAIL",
    confidence: "high",
    evidence: framingOk
      ? hasFrameAncestors
        ? "CSP frame-ancestors present"
        : `X-Frame-Options: ${sanitizeText(xfo ?? "", 40)}`
      : "Neither X-Frame-Options nor CSP frame-ancestors present",
    reproductionSteps: `Send GET ${targetUrl} and inspect framing headers.`,
    impact: "Pages without framing restrictions may be embedded in hostile iframes for clickjacking.",
    remediation: "Set CSP `frame-ancestors 'none'` (or `'self'`) and `X-Frame-Options: DENY`.",
  });

  // 5. Referrer-Policy
  const refPolicy = headers.get("referrer-policy")?.trim() ?? null;
  const safeRefs = new Set([
    "no-referrer",
    "same-origin",
    "strict-origin",
    "strict-origin-when-cross-origin",
    "origin-when-cross-origin",
  ]);
  const refOk = Boolean(refPolicy && refPolicy.split(",").some((p) => safeRefs.has(p.trim().toLowerCase())));
  findings.push({
    id: `${prefix}-referrer`,
    checkId: refOk ? "referrer-policy-configured" : "missing-referrer-policy",
    title: refOk ? "Referrer-Policy configured" : "Missing or overly permissive Referrer-Policy",
    target: targetUrl,
    category: "headers",
    severity: refOk ? "info" : "low",
    disposition: refOk ? "passed" : "confirmed",
    status: refOk ? "PASS" : "FAIL",
    confidence: "high",
    evidence: refPolicy ? sanitizeText(refPolicy, 80) : "Header absent",
    reproductionSteps: `Send GET ${targetUrl} and inspect Referrer-Policy.`,
    impact: "Full URLs containing sensitive path segments or query parameters may leak to third parties.",
    remediation: "Set `Referrer-Policy: strict-origin-when-cross-origin`.",
  });

  // 6. Permissions-Policy
  const perm = headers.get("permissions-policy")?.trim() ?? null;
  findings.push({
    id: `${prefix}-permissions`,
    checkId: perm ? "permissions-policy-configured" : "missing-permissions-policy",
    title: perm ? "Permissions-Policy configured" : "Missing Permissions-Policy header",
    target: targetUrl,
    category: "headers",
    severity: perm ? "info" : "low",
    disposition: perm ? "passed" : "suspected",
    status: perm ? "PASS" : "FAIL",
    confidence: "medium",
    evidence: perm ? sanitizeText(perm, 120) : "Header absent",
    reproductionSteps: `Send GET ${targetUrl} and inspect Permissions-Policy.`,
    impact: "Browser hardware/feature APIs are not explicitly restricted at the HTTP layer.",
    remediation: "Set `Permissions-Policy: camera=(), microphone=(), geolocation=()` as needed.",
  });

  // 7. Server / framework version disclosure
  const disclosed: string[] = [];
  const server = headers.get("server")?.trim();
  if (server && /\/\d/.test(server)) disclosed.push(`server: ${sanitizeText(server, 80)}`);
  for (const h of ["x-powered-by", "x-aspnet-version", "x-generator", "x-runtime"]) {
    const val = headers.get(h)?.trim();
    if (val) disclosed.push(`${h}: ${sanitizeText(val, 80)}`);
  }
  findings.push({
    id: `${prefix}-disclosure`,
    checkId: disclosed.length > 0 ? "version-header-disclosure" : "no-version-disclosure",
    title: disclosed.length > 0 ? "Verbose server/framework version header exposed" : "No version disclosure headers detected",
    target: targetUrl,
    category: "disclosure",
    severity: disclosed.length > 0 ? "low" : "info",
    disposition: disclosed.length > 0 ? "confirmed" : "passed",
    status: disclosed.length > 0 ? "FAIL" : "PASS",
    confidence: "high",
    evidence: disclosed.length > 0 ? disclosed.join("; ") : "0 version disclosure headers",
    reproductionSteps: `Send GET ${targetUrl} and check Server / X-Powered-By headers.`,
    impact: "Exposes exact software versions that aid targeted reconnaissance.",
    remediation: "Disable `X-Powered-By` and strip version numbers from `Server` headers.",
  });

  // 8. Sensitive caching check (only flags if Set-Cookie or Authorization-related signals present)
  const hasCookie = Boolean(headers.get("set-cookie"));
  const cacheControl = headers.get("cache-control")?.toLowerCase() ?? "";
  if (hasCookie) {
    const safeCache = cacheControl.includes("no-store") || cacheControl.includes("private");
    findings.push({
      id: `${prefix}-cache`,
      checkId: safeCache ? "cookie-response-cache-safe" : "unsafe-caching-with-cookies",
      title: safeCache
        ? "Cookie-issuing response sets private/no-store cache policy"
        : "Cookie-issuing response omits private/no-store Cache-Control",
      target: targetUrl,
      category: "caching",
      severity: safeCache ? "info" : "medium",
      disposition: safeCache ? "passed" : "suspected",
      status: safeCache ? "PASS" : "FAIL",
      confidence: "medium",
      evidence: cacheControl ? `Cache-Control: ${sanitizeText(cacheControl, 120)}` : "Cache-Control absent",
      reproductionSteps: `Send GET ${targetUrl} and inspect Cache-Control alongside Set-Cookie.`,
      impact: "Shared caches or proxies could inadvertently store personalized/session responses.",
      remediation: "Set `Cache-Control: private, no-store` on responses issuing cookies or sensitive data.",
    });
  }

  return findings;
}

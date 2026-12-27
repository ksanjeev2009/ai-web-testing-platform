/**
 * Static passive HTML/JSON privacy & weakness checks.
 * Treats all response bodies strictly as untrusted data and NEVER logs secret values.
 */

import { sanitizeText } from "../../../browser-testing/src/index.js";
import type { SecurityFinding } from "../types.js";

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ["API key prefix (sk_/rk_)", /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/],
  ["Google API key (AIza)", /\bAIza[0-9A-Za-z_-]{30,}\b/],
  ["GitHub token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/],
  ["AWS access key (AKIA)", /\bAKIA[0-9A-Z]{16}\b/],
  ["Private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

export function checkContentAndPrivacy(params: {
  bodyText: string;
  contentType?: string;
  targetUrl: string;
  pageIndex: number;
  syntheticPrivacyMarkers?: string[];
}): SecurityFinding[] {
  const { bodyText, contentType, targetUrl, pageIndex, syntheticPrivacyMarkers } = params;
  const findings: SecurityFinding[] = [];
  const prefix = `p${pageIndex}`;
  const isHtml = Boolean(contentType && /text\/html|application\/xhtml\+xml/i.test(contentType));
  const parsedUrl = new URL(targetUrl);
  const isHttps = parsedUrl.protocol === "https:";

  if (isHtml) {
    // Mixed content on HTTPS pages
    if (isHttps) {
      const mixed = Array.from(
        bodyText.matchAll(/<(?:script|link|iframe|img)\b[^>]*\b(?:src|href)\s*=\s*["']\s*(http:\/\/[^"'\s>]+)/gi)
      );
      findings.push({
        id: `${prefix}-mixed`,
        checkId: mixed.length > 0 ? "mixed-content-detected" : "no-mixed-content",
        title: mixed.length > 0 ? "Mixed HTTP resources referenced on HTTPS page" : "No mixed HTTP content references",
        target: targetUrl,
        category: "transport",
        severity: mixed.length > 0 ? "high" : "info",
        disposition: mixed.length > 0 ? "confirmed" : "passed",
        status: mixed.length > 0 ? "FAIL" : "PASS",
        confidence: "high",
        evidence: `${mixed.length} insecure http:// sub-resource reference(s)`,
        reproductionSteps: `Inspect HTML returned by GET ${targetUrl} for http:// src/href attributes.`,
        impact: "Active mixed content undermines TLS integrity and confidentiality.",
        remediation: "Serve all embedded resources over HTTPS or relative URLs.",
      });
    }

    // Cross-origin scripts missing SRI
    const scripts = bodyText.match(/<script\b[^>]*>/gi) ?? [];
    const missingSri: string[] = [];
    for (const tag of scripts) {
      const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1];
      if (!src) continue;
      try {
        const resolved = new URL(src, targetUrl);
        if (
          (resolved.protocol === "http:" || resolved.protocol === "https:") &&
          resolved.origin.toLowerCase() !== parsedUrl.origin.toLowerCase() &&
          !/\bintegrity\s*=\s*["'][^"']+["']/i.test(tag)
        ) {
          missingSri.push(sanitizeText(resolved.origin + resolved.pathname, 100));
        }
      } catch {
        // Ignore unparseable URLs.
      }
    }
    findings.push({
      id: `${prefix}-sri`,
      checkId: missingSri.length > 0 ? "external-script-missing-sri" : "sri-ok",
      title: missingSri.length > 0 ? "External script(s) missing Subresource Integrity (SRI)" : "No cross-origin scripts missing SRI",
      target: targetUrl,
      category: "headers",
      severity: missingSri.length > 0 ? "medium" : "info",
      disposition: missingSri.length > 0 ? "confirmed" : "passed",
      status: missingSri.length > 0 ? "FAIL" : "PASS",
      confidence: "high",
      evidence: missingSri.length > 0 ? `Missing SRI: ${missingSri.slice(0, 3).join(", ")}` : "0 missing SRI scripts",
      reproductionSteps: `Inspect external <script src> tags on ${targetUrl}.`,
      impact: "Compromised third-party CDN scripts could execute arbitrary code.",
      remediation: "Add `integrity=\"sha384-...\"` and `crossorigin=\"anonymous\"` or self-host scripts.",
    });

    // Reverse tabnabbing links
    const blankLinks = bodyText.match(/<a\b[^>]*\btarget\s*=\s*["']_blank["'][^>]*>/gi) ?? [];
    const unsafeBlank = blankLinks.filter((tag) => {
      const rel = tag.match(/\brel\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? "";
      return !rel.includes("noopener") && !rel.includes("noreferrer");
    }).length;
    findings.push({
      id: `${prefix}-tabnab`,
      checkId: unsafeBlank > 0 ? "target-blank-missing-noopener" : "target-blank-safe",
      title: unsafeBlank > 0 ? 'Links with target="_blank" omit rel="noopener"' : "Blank-target links safe",
      target: targetUrl,
      category: "headers",
      severity: unsafeBlank > 0 ? "low" : "info",
      disposition: unsafeBlank > 0 ? "confirmed" : "passed",
      status: unsafeBlank > 0 ? "FAIL" : "PASS",
      confidence: "high",
      evidence: `${unsafeBlank} of ${blankLinks.length} target="_blank" link(s) missing noopener/noreferrer`,
      reproductionSteps: `Inspect <a target="_blank"> links on ${targetUrl}.`,
      impact: "Legacy browsers without implicit noopener may expose window.opener.",
      remediation: 'Add `rel="noopener noreferrer"` to external `target="_blank"` links.',
    });
  }

  // Accidental secret pattern scan (NEVER logs the matched secret value!)
  const matchedLabels: string[] = [];
  for (const [label, regex] of SECRET_PATTERNS) {
    if (regex.test(bodyText)) matchedLabels.push(label);
  }
  findings.push({
    id: `${prefix}-secrets`,
    checkId: matchedLabels.length > 0 ? "potential-secret-exposed" : "no-secrets-detected",
    title:
      matchedLabels.length > 0
        ? "Potential secret or API key pattern exposed in response"
        : "No known secret patterns detected in response",
    target: targetUrl,
    category: "privacy",
    severity: matchedLabels.length > 0 ? "critical" : "info",
    disposition: matchedLabels.length > 0 ? "confirmed" : "passed",
    status: matchedLabels.length > 0 ? "FAIL" : "PASS",
    confidence: "high",
    evidence:
      matchedLabels.length > 0
        ? `Matched pattern type(s): ${matchedLabels.join(", ")} (values redacted)`
        : "0 secret patterns matched",
    reproductionSteps: `Inspect response body from GET ${targetUrl} for embedded credential patterns.`,
    impact: "Exposed credentials allow unauthorized access to external or internal services.",
    remediation: "Remove credentials from public responses and rotate exposed keys immediately.",
  });

  // Optional synthetic privacy marker scan (never echoes matched marker!)
  if (syntheticPrivacyMarkers && syntheticPrivacyMarkers.length > 0) {
    const hitCount = syntheticPrivacyMarkers.filter((m) => m.length > 0 && bodyText.includes(m)).length;
    findings.push({
      id: `${prefix}-privacy-markers`,
      checkId: hitCount > 0 ? "synthetic-privacy-marker-exposed" : "no-synthetic-privacy-exposure",
      title:
        hitCount > 0
          ? "Supplied synthetic privacy marker exposed in response"
          : "No supplied synthetic privacy markers exposed",
      target: targetUrl,
      category: "privacy",
      severity: hitCount > 0 ? "high" : "info",
      disposition: hitCount > 0 ? "confirmed" : "passed",
      status: hitCount > 0 ? "FAIL" : "PASS",
      confidence: "high",
      evidence:
        hitCount > 0
          ? `${hitCount} synthetic marker(s) detected in response (values redacted)`
          : "0 synthetic markers detected",
      reproductionSteps: `Request ${targetUrl} and check for presence of authorized synthetic test markers.`,
      impact: "Indicates unintended exposure of sensitive or user-scoped data.",
      remediation: "Filter response payloads to return only minimal authorized fields.",
    });
  }

  return findings;
}

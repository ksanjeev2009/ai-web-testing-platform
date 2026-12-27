/**
 * Passive Set-Cookie flag inspection.
 * Cookie VALUES are unconditionally discarded/redacted.
 */

import { sanitizeText } from "../../../browser-testing/src/index.js";
import type { SecurityFinding } from "../types.js";

function readSetCookies(headers: Headers): string[] {
  const fn = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof fn === "function") return fn.call(headers);
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

export function checkCookieAttributes(
  headers: Headers,
  targetUrl: string,
  pageIndex: number
): SecurityFinding[] {
  const cookies = readSetCookies(headers);
  const prefix = `p${pageIndex}`;

  if (cookies.length === 0) {
    return [
      {
        id: `${prefix}-cookies-none`,
        checkId: "cookies-checked-none",
        title: "No Set-Cookie headers observed",
        target: targetUrl,
        category: "cookies",
        severity: "info",
        disposition: "passed",
        status: "PASS",
        confidence: "high",
        evidence: "0 Set-Cookie headers on unauthenticated GET",
        reproductionSteps: `Send GET ${targetUrl} and inspect Set-Cookie headers.`,
        impact: "No cookie exposure detected on this response.",
        remediation: "No action required.",
      },
    ];
  }

  return cookies.map((raw, idx) => {
    const parts = raw.split(";").map((s) => s.trim());
    const namePart = parts[0] ?? "";
    const eq = namePart.indexOf("=");
    const cookieName = sanitizeText((eq >= 0 ? namePart.slice(0, eq) : namePart).trim() || "unnamed", 64);

    let httpOnly = false;
    let secure = false;
    let sameSite: string | null = null;
    for (const attr of parts.slice(1)) {
      const lower = attr.toLowerCase();
      if (lower === "httponly") httpOnly = true;
      else if (lower === "secure") secure = true;
      else if (lower.startsWith("samesite=")) sameSite = attr.slice("samesite=".length).trim();
    }

    const missing: string[] = [];
    if (!httpOnly) missing.push("HttpOnly");
    if (!secure) missing.push("Secure");
    if (!sameSite) missing.push("SameSite");
    const noneWithoutSecure = sameSite?.toLowerCase() === "none" && !secure;
    const ok = missing.length === 0 && !noneWithoutSecure;

    return {
      id: `${prefix}-cookie-${idx}`,
      checkId: ok ? "cookie-flags-hardened" : "insecure-cookie-flags",
      title: ok
        ? `Cookie "${cookieName}" sets hardened security flags`
        : `Cookie "${cookieName}" missing security attribute(s)`,
      target: targetUrl,
      category: "cookies",
      severity: ok ? "info" : noneWithoutSecure ? "high" : missing.includes("HttpOnly") || missing.includes("Secure") ? "medium" : "low",
      disposition: ok ? "passed" : "confirmed",
      status: ok ? "PASS" : "FAIL",
      confidence: "high",
      evidence: `${cookieName}=[REDACTED] (${httpOnly ? "HttpOnly" : "no HttpOnly"}, ${secure ? "Secure" : "no Secure"}, ${sameSite ? `SameSite=${sanitizeText(sameSite, 20)}` : "no SameSite"})`,
      reproductionSteps: `Send GET ${targetUrl} and check Set-Cookie flags for "${cookieName}" (do not record value).`,
      impact: "Missing HttpOnly/Secure/SameSite increases exposure to XSS theft, plaintext interception, or CSRF.",
      remediation: ok
        ? "No action required."
        : `Set missing attribute(s): ${[...missing, ...(noneWithoutSecure ? ["Secure (required with SameSite=None)"] : [])].join(", ")}.`,
    };
  });
}

/**
 * Passive CORS misconfiguration analysis (with optional benign Origin reflection probe).
 */

import { sanitizeText } from "../../../browser-testing/src/index.js";
import type { SecurityFinding } from "../types.js";

export const CORS_PROBE_ORIGIN = "https://untrusted-audit-probe.invalid";

export function analyzeCorsConfiguration(
  headers: Headers,
  targetUrl: string,
  pageIndex: number,
  probedOrigin?: string
): SecurityFinding {
  const prefix = `p${pageIndex}`;
  const acao = headers.get("access-control-allow-origin")?.trim() ?? null;
  const acac = headers.get("access-control-allow-credentials")?.trim().toLowerCase() === "true";

  if (!acao) {
    return {
      id: `${prefix}-cors`,
      checkId: "cors-not-exposed",
      title: probedOrigin ? "No arbitrary CORS origin reflection detected" : "No permissive CORS header exposed",
      target: targetUrl,
      category: "cors",
      severity: "info",
      disposition: "passed",
      status: "PASS",
      confidence: "high",
      evidence: "Access-Control-Allow-Origin not present",
      reproductionSteps: `Send GET ${targetUrl}${probedOrigin ? ` with Origin: ${probedOrigin}` : ""}.`,
      impact: "Cross-origin reads are blocked by browser same-origin policy.",
      remediation: "No action required.",
    };
  }

  if (acao === "*" && acac) {
    return {
      id: `${prefix}-cors`,
      checkId: "cors-wildcard-credentials",
      title: "CORS combines wildcard origin with credentials",
      target: targetUrl,
      category: "cors",
      severity: "critical",
      disposition: "confirmed",
      status: "FAIL",
      confidence: "high",
      evidence: "ACAO: *, ACAC: true",
      reproductionSteps: `Send GET ${targetUrl} and inspect CORS headers.`,
      impact: "Indicates a severely misconfigured cross-origin credential policy.",
      remediation: "Restrict `Access-Control-Allow-Origin` to explicit trusted origins.",
    };
  }

  if (probedOrigin && acao.toLowerCase() === probedOrigin.toLowerCase()) {
    return {
      id: `${prefix}-cors`,
      checkId: acac ? "cors-reflects-origin-credentials" : "cors-reflects-origin",
      title: acac
        ? "CORS reflects arbitrary origins with credentials enabled"
        : "CORS reflects arbitrary untrusted origins",
      target: targetUrl,
      category: "cors",
      severity: acac ? "critical" : "high",
      disposition: "confirmed",
      status: "FAIL",
      confidence: "high",
      evidence: `Probe origin reflected (ACAO: ${sanitizeText(acao, 100)}, ACAC: ${acac})`,
      reproductionSteps: `Send GET ${targetUrl} with Origin: ${probedOrigin}.`,
      impact: acac
        ? "Untrusted websites may read authenticated responses cross-origin."
        : "Any origin may read responses from this endpoint.",
      remediation: "Match `Origin` strictly against a server-side allowlist before emitting CORS headers.",
    };
  }

  return {
    id: `${prefix}-cors`,
    checkId: acao === "*" ? "cors-wildcard-public" : "cors-explicit-origin",
    title: acao === "*" ? "CORS wildcard without credentials" : "CORS uses explicit origin",
    target: targetUrl,
    category: "cors",
    severity: "info",
    disposition: "passed",
    status: "PASS",
    confidence: "high",
    evidence: `ACAO: ${sanitizeText(acao, 100)}, ACAC: ${acac}`,
    reproductionSteps: `Send GET ${targetUrl} and inspect CORS headers.`,
    impact: "Acceptable for public non-credentialed assets or explicit trusted origins.",
    remediation: "Confirm origin policy matches intended API audience.",
  };
}

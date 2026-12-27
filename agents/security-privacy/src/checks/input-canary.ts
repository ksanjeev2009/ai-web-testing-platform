/**
 * Harmless canary reflection checks for authorized GET endpoints.
 *
 * Security guarantees:
 * - Uses a completely benign non-executable marker string (never `<script>`, JS URIs, or SQLi payloads).
 * - Reports reflection in HTML responses as `suspected` (not proof of exploitability).
 */

import { sanitizeText, sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  buildEndpointUrl,
  executeHttpRequestSafely,
  serializeApiError,
  type ResolvedApiRunnerLimits,
} from "../../../api-testing/src/index.js";
import type {
  InputCanaryCheckDefinition,
  SecurityFinding,
  TargetAuthorization,
} from "../types.js";

export const DEFAULT_HARMLESS_CANARY = "agent6<canary>probe";

export async function runInputCanaryChecks(params: {
  checks: readonly InputCanaryCheckDefinition[];
  targetUrl: string;
  primaryOrigin: string;
  authorization: TargetAuthorization;
  apiLimits: ResolvedApiRunnerLimits;
  maxResponseBytes: number;
  allowLoopbackForLocalTesting: boolean;
  skipDnsLookup: boolean;
  userAgent?: string;
  counters: { requestsSent: number; blockedRequests: number };
  onFinding?: (finding: SecurityFinding) => void;
}): Promise<SecurityFinding[]> {
  const {
    checks,
    targetUrl,
    primaryOrigin,
    authorization,
    apiLimits,
    maxResponseBytes,
    allowLoopbackForLocalTesting,
    skipDnsLookup,
    userAgent,
    counters,
    onFinding,
  } = params;

  const findings: SecurityFinding[] = [];
  const record = (f: SecurityFinding): void => {
    findings.push(f);
    onFinding?.(f);
  };

  for (const check of checks) {
    const canary = check.canaryValue ?? DEFAULT_HARMLESS_CANARY;
    let endpointUrl: string;
    let safeTarget: string;
    try {
      endpointUrl = buildEndpointUrl(targetUrl, check.pathOrUrl, {
        [check.queryParam]: canary,
      });
      safeTarget = sanitizeUrl(endpointUrl);
    } catch (err) {
      const serialized = serializeApiError(err);
      record({
        id: `${check.id}-canary`,
        checkId: "input-canary-invalid-target",
        title: `Invalid target for canary check "${sanitizeText(check.name, 70)}"`,
        target: sanitizeText(check.pathOrUrl, 120),
        category: "input",
        severity: "info",
        disposition: "inconclusive",
        status: "ERROR",
        confidence: "low",
        evidence: sanitizeText(serialized.message, 200),
        reproductionSteps: "Fix the configured pathOrUrl and rerun.",
        impact: "Reflection check could not execute.",
        remediation: "Use a valid authorized relative path or target-origin URL.",
        error: serialized,
      });
      continue;
    }

    if (check.skip) {
      record({
        id: `${check.id}-canary`,
        checkId: "input-canary-skipped",
        title: `Input canary check skipped: ${sanitizeText(check.name, 70)}`,
        target: safeTarget,
        category: "input",
        severity: "info",
        disposition: "not_tested",
        status: "SKIPPED",
        confidence: "low",
        evidence: check.skipReason ? sanitizeText(check.skipReason, 180) : "Explicitly skipped by config",
        reproductionSteps: "Not executed.",
        impact: "Reflected input encoding was not tested for this parameter.",
        remediation: "Re-enable when ready to verify encoding behavior.",
      });
      continue;
    }

    try {
      const res = await executeHttpRequestSafely({
        url: endpointUrl,
        method: "GET",
        headers: {},
        primaryOrigin,
        authorization,
        limits: apiLimits,
        timeoutMs: apiLimits.requestTimeoutMs,
        maxResponseBytes,
        allowLoopbackForLocalTesting,
        skipDnsLookup,
        userAgent,
        counters,
      });

      const isHtml = Boolean(res.contentType && /text\/html|application\/xhtml\+xml/i.test(res.contentType));
      const reflectedRaw = isHtml && res.bodyText.includes(canary);
      const escapedCanary = canary.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      const reflectedEncoded = isHtml && !reflectedRaw && res.bodyText.includes(escapedCanary);

      if (reflectedRaw) {
        record({
          id: `${check.id}-canary`,
          checkId: "unencoded-canary-reflection",
          title: `Unencoded harmless canary reflected in HTML (${sanitizeText(check.queryParam, 40)})`,
          target: safeTarget,
          category: "input",
          severity: "high",
          disposition: "suspected",
          status: "FAIL",
          confidence: "medium",
          evidence: `Benign marker for query parameter "${sanitizeText(check.queryParam, 40)}" appeared unencoded inside ${sanitizeText(res.contentType ?? "HTML", 40)} response (HTTP ${res.status}).`,
          reproductionSteps: `Send GET ${safeTarget} and check whether angle brackets in "${sanitizeText(check.queryParam, 40)}" are HTML-escaped.`,
          impact: "Unencoded reflection of untrusted query input may indicate reflected XSS risk depending on context and CSP.",
          remediation: "Contextually HTML-encode untrusted input before rendering and enforce a strict Content-Security-Policy.",
        });
      } else {
        record({
          id: `${check.id}-canary`,
          checkId: "canary-reflection-safe",
          title: `No unencoded canary reflection detected (${sanitizeText(check.queryParam, 40)})`,
          target: safeTarget,
          category: "input",
          severity: "info",
          disposition: "passed",
          status: "PASS",
          confidence: isHtml ? "high" : "medium",
          evidence: !isHtml
            ? `Response content-type is ${sanitizeText(res.contentType ?? "unknown", 60)} (non-HTML, HTTP ${res.status})`
            : reflectedEncoded
              ? `Canary marker was HTML-escaped properly (HTTP ${res.status})`
              : `Canary marker was not reflected unencoded (HTTP ${res.status})`,
          reproductionSteps: `Send GET ${safeTarget} and inspect HTML output encoding.`,
          impact: "No unencoded reflection observed for this specific query parameter.",
          remediation: "No action required.",
        });
      }
    } catch (err) {
      const serialized = serializeApiError(err);
      record({
        id: `${check.id}-canary`,
        checkId: "input-canary-error",
        title: `Input canary check error (${sanitizeText(check.name, 70)})`,
        target: safeTarget,
        category: "input",
        severity: "info",
        disposition: "inconclusive",
        status: "ERROR",
        confidence: "low",
        evidence: sanitizeText(serialized.message, 200),
        reproductionSteps: `Re-run GET ${safeTarget} and verify target availability.`,
        impact: "Reflection check could not complete.",
        remediation: "Verify endpoint availability and timeout limits.",
        error: serialized,
      });
    }
  }

  return findings;
}

/**
 * Execution orchestrator for Agent 6 — AI Security & Privacy Testing Agent.
 *
 * Guarantees:
 * - Requires explicit target authorization (`authorization.confirmed === true`).
 * - Strictly read-only HTTP GET checks bounded by timeouts, request budget, redirect cap,
 *   response-size cap, and path cap.
 * - Reuses Agent 1 sanitizers and Agent 2 SSRF-safe HTTP client.
 * - Redacts cookies, tokens, secrets, and synthetic privacy markers from all outputs.
 * - Isolates per-check errors so one failure never crashes the run.
 */

import { randomUUID } from "node:crypto";
import { sanitizeText, sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  ApiAgentError,
  buildEndpointUrl,
  executeHttpRequestSafely,
  serializeApiError,
  validateApiTargetUrl,
  type ResolvedApiRunnerLimits,
} from "../../../api-testing/src/index.js";
import { checkHeadersDisclosureAndCache } from "../checks/headers.js";
import { checkCookieAttributes } from "../checks/cookies.js";
import { analyzeCorsConfiguration, CORS_PROBE_ORIGIN } from "../checks/cors.js";
import { checkContentAndPrivacy } from "../checks/content-privacy.js";
import { runAccessControlChecks } from "../checks/authz.js";
import { runInputCanaryChecks } from "../checks/input-canary.js";
import {
  computeSecurityScore,
  deduplicateFindings,
  determineSecurityStatus,
} from "../scoring.js";
import type {
  AgentDescriptor,
  ApiSerializedError,
  ResolvedSecurityPrivacyLimits,
  ScannedPageSummary,
  SecurityFinding,
  SecurityPrivacyInput,
  SecurityPrivacyResult,
  SecuritySeverity,
} from "../types.js";

export const SECURITY_PRIVACY_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-06-security-privacy",
  name: "AI Security & Privacy Testing Agent",
  version: "0.1.0",
  slot: 6,
  description:
    "Non-destructive security headers, cookie flags, CORS, HTML/privacy hygiene, authorized RBAC/cross-user isolation, and harmless canary reflection auditor.",
  capabilities: [
    "security-headers-audit",
    "cookie-attributes-audit",
    "cors-reflection-probe",
    "html-privacy-hygiene",
    "synthetic-secret-scan",
    "authorized-authz-matrix",
    "harmless-canary-reflection",
    "ssrf-and-redaction-guards",
  ],
};

export const DEFAULT_SECURITY_PRIVACY_LIMITS: ResolvedSecurityPrivacyLimits = {
  requestTimeoutMs: 10_000,
  maxRequests: 40,
  maxRedirects: 5,
  maxBodyBytes: 512 * 1024,
  maxPaths: 10,
};

const SENSITIVE_CONFIG_PATHS = ["/.env", "/.git/config"] as const;
const VALID_FAIL_SEVERITIES = new Set<Exclude<SecuritySeverity, "info">>([
  "critical",
  "high",
  "medium",
  "low",
]);

const DEFAULT_USER_AGENT = "AI-WebTesting-SecurityPrivacyAgent/0.1 (+authorized-passive-audit)";

function resolveLimits(input?: SecurityPrivacyInput["limits"]): ResolvedSecurityPrivacyLimits {
  const clamp = (value: number | undefined, fallback: number, min: number, max: number): number => {
    if (value === undefined) return fallback;
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new ApiAgentError(
        "INVALID_LIMIT",
        "validation",
        `Limit value ${String(value)} must be between ${min} and ${max}.`
      );
    }
    return Math.floor(value);
  };

  return {
    requestTimeoutMs: clamp(input?.requestTimeoutMs, DEFAULT_SECURITY_PRIVACY_LIMITS.requestTimeoutMs, 100, 60_000),
    maxRequests: clamp(input?.maxRequests, DEFAULT_SECURITY_PRIVACY_LIMITS.maxRequests, 1, 100),
    maxRedirects: clamp(input?.maxRedirects, DEFAULT_SECURITY_PRIVACY_LIMITS.maxRedirects, 0, 10),
    maxBodyBytes: clamp(input?.maxBodyBytes, DEFAULT_SECURITY_PRIVACY_LIMITS.maxBodyBytes, 1024, 5 * 1024 * 1024),
    maxPaths: clamp(input?.maxPaths, DEFAULT_SECURITY_PRIVACY_LIMITS.maxPaths, 1, 25),
  };
}

function buildExplicitLimitations(hasAuthzChecks: boolean, hasCanaryChecks: boolean): string[] {
  const limitations = [
    "Passive and safe non-destructive checks only; does not perform exploitation, brute-forcing, or destructive payloads.",
    "DNS rebinding protection checks resolved IPs prior to fetch; kernel-level socket IP pinning is not yet implemented.",
    "TLS cipher-suite grading, certificate chain auditing, and port scanning require dedicated network tooling outside this agent.",
    "A passing check does not prove the entire application is free of vulnerabilities.",
    "Core engine is deterministic and requires no LLM API key.",
  ];
  if (!hasAuthzChecks) {
    limitations.push("No access-control checks were configured; RBAC and cross-user isolation were not tested.");
  }
  if (!hasCanaryChecks) {
    limitations.push("No input canary checks were configured; reflected input encoding was not tested.");
  }
  return limitations;
}

function buildChecksNotPerformed(input: SecurityPrivacyInput): string[] {
  const notPerformed = [
    "Active SQL/NoSQL/command injection exploitation",
    "Credential stuffing or password brute-forcing",
    "Full TLS cipher & protocol version audit (e.g., TLS 1.0/1.1 negotiation)",
    "Authenticated browser DOM XSS/CSRF workflow execution",
    "Denial-of-service or rate-limit stress testing",
  ];
  if (!input.options?.checkSensitiveConfigPaths) {
    notPerformed.push("Sensitive configuration file probing (/.env, /.git/config)");
  }
  if (input.options?.checkCorsReflection === false) {
    notPerformed.push("CORS Origin reflection probe");
  }
  if (!input.accessControlChecks || input.accessControlChecks.length === 0) {
    notPerformed.push("Unauthenticated, RBAC, and cross-user authorization matrix");
  }
  if (!input.inputCanaryChecks || input.inputCanaryChecks.length === 0) {
    notPerformed.push("Harmless canary HTML reflection check");
  }
  return notPerformed;
}

function looksLikeSensitiveConfigContent(path: string, body: string): boolean {
  if (path === "/.env") {
    return /^[A-Z][A-Z0-9_]{2,}\s*=/m.test(body);
  }
  if (path === "/.git/config") {
    return /\[core\]/i.test(body) || /\[remote\s+"/i.test(body);
  }
  return false;
}

function buildErrorResult(params: {
  runId: string;
  targetService: string;
  sanitizedTarget: string;
  scope?: string;
  startedAt: string;
  startMs: number;
  failOnSeverity: Exclude<SecuritySeverity, "info">;
  runError: ApiSerializedError;
  input: SecurityPrivacyInput;
}): SecurityPrivacyResult {
  const completedAt = new Date().toISOString();
  return {
    runId: params.runId,
    agent: SECURITY_PRIVACY_AGENT_DESCRIPTOR,
    targetService: params.targetService,
    sanitizedTarget: params.sanitizedTarget,
    scope: params.scope,
    startedAt: params.startedAt,
    completedAt,
    durationMs: Date.now() - params.startMs,
    overallStatus: "ERROR",
    totalChecks: 0,
    passedChecks: 0,
    failedChecks: 0,
    skippedChecks: 0,
    errorChecks: 0,
    requestsSent: 0,
    blockedRequests: 0,
    scoreSummary: computeSecurityScore([], params.failOnSeverity),
    pagesScanned: [],
    findings: [],
    explicitLimitations: buildExplicitLimitations(
      Boolean(params.input.accessControlChecks?.length),
      Boolean(params.input.inputCanaryChecks?.length)
    ),
    checksNotPerformed: buildChecksNotPerformed(params.input),
    runError: params.runError,
  };
}

export async function runSecurityPrivacyAudit(
  input: SecurityPrivacyInput
): Promise<SecurityPrivacyResult> {
  const runId = input.runId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const failOnSeverity = input.options?.failOnSeverity ?? "medium";
  const allowLoopback = Boolean(input.options?.allowLoopbackForLocalTesting);
  const skipDnsLookup = Boolean(input.options?.skipDnsLookup);
  const checkCorsReflection = input.options?.checkCorsReflection !== false;
  const checkSensitiveConfigPaths = Boolean(input.options?.checkSensitiveConfigPaths);
  const userAgent = input.options?.userAgent ?? DEFAULT_USER_AGENT;

  let sanitizedTarget = sanitizeText(input.targetUrl ?? "", 200);
  try {
    sanitizedTarget = sanitizeUrl(input.targetUrl);
  } catch {
    // Keep sanitized raw string if URL is malformed.
  }

  let targetService = input.serviceName?.trim() || "authorized-target";

  // 1. Validate failOnSeverity & explicit authorization before ANY network call
  if (!VALID_FAIL_SEVERITIES.has(failOnSeverity)) {
    return buildErrorResult({
      runId,
      targetService,
      sanitizedTarget,
      scope: input.authorization?.scopeNote,
      startedAt,
      startMs,
      failOnSeverity: "medium",
      runError: serializeApiError(
        new ApiAgentError(
          "INVALID_CONFIG",
          "validation",
          `Invalid failOnSeverity "${sanitizeText(String(failOnSeverity), 40)}". Expected one of: critical, high, medium, low.`
        )
      ),
      input,
    });
  }

  if (!input.authorization || input.authorization.confirmed !== true) {
    return buildErrorResult({
      runId,
      targetService,
      sanitizedTarget,
      scope: input.authorization?.scopeNote,
      startedAt,
      startMs,
      failOnSeverity,
      runError: serializeApiError(
        new ApiAgentError(
          "AUTHORIZATION_REQUIRED",
          "security",
          "Explicit target authorization (authorization.confirmed = true) is required before running Agent 6."
        )
      ),
      input,
    });
  }

  // 2. Validate limits & paths
  let limits: ResolvedSecurityPrivacyLimits;
  try {
    limits = resolveLimits(input.limits);
    if (input.paths && input.paths.length > limits.maxPaths) {
      throw new ApiAgentError(
        "PATH_BUDGET_EXCEEDED",
        "validation",
        `Configured paths (${input.paths.length}) exceed maxPaths limit (${limits.maxPaths}).`
      );
    }
  } catch (err) {
    return buildErrorResult({
      runId,
      targetService,
      sanitizedTarget,
      scope: input.authorization.scopeNote,
      startedAt,
      startMs,
      failOnSeverity,
      runError: serializeApiError(err),
      input,
    });
  }

  // 3. Validate primary target URL (SSRF / scheme / allowlist / DNS)
  let primaryOrigin: string;
  try {
    const validated = await validateApiTargetUrl(input.targetUrl, {
      authorization: input.authorization,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup,
      contextLabel: "Security target URL",
    });
    primaryOrigin = validated.url.origin;
    sanitizedTarget = validated.sanitized;
    if (!input.serviceName?.trim()) {
      targetService = validated.url.hostname;
    }
  } catch (err) {
    return buildErrorResult({
      runId,
      targetService,
      sanitizedTarget,
      scope: input.authorization.scopeNote,
      startedAt,
      startMs,
      failOnSeverity,
      runError: serializeApiError(err),
      input,
    });
  }

  const apiLimits: ResolvedApiRunnerLimits = {
    requestTimeoutMs: limits.requestTimeoutMs,
    maxRequestTimeoutMs: 60_000,
    maxResponseBytes: limits.maxBodyBytes,
    maxRequestsPerRun: limits.maxRequests,
    maxRedirects: limits.maxRedirects,
    maxTestCases: 100,
  };

  const counters = { requestsSent: 0, blockedRequests: 0 };
  const pagesScanned: ScannedPageSummary[] = [];
  const rawFindings: SecurityFinding[] = [];
  const record = (f: SecurityFinding): void => {
    rawFindings.push(f);
    input.hooks?.onFindingRecorded?.(f);
  };

  const rawPaths = input.paths && input.paths.length > 0 ? input.paths : [new URL(input.targetUrl).pathname || "/"];

  // 4. Passive checks on each authorized path
  for (let i = 0; i < rawPaths.length; i++) {
    const pathOrUrl = rawPaths[i]!;
    let pageUrl: string;
    let safePageUrl: string;
    try {
      pageUrl = buildEndpointUrl(input.targetUrl, pathOrUrl);
      safePageUrl = sanitizeUrl(pageUrl);
    } catch (err) {
      const serialized = serializeApiError(err);
      record({
        id: `p${i}-target-error`,
        checkId: "page-target-invalid",
        title: `Invalid scan path "${sanitizeText(pathOrUrl, 80)}"`,
        target: sanitizeText(pathOrUrl, 120),
        category: "transport",
        severity: "info",
        disposition: "inconclusive",
        status: "ERROR",
        confidence: "low",
        evidence: sanitizeText(serialized.message, 200),
        reproductionSteps: "Provide a valid relative path or URL on the authorized target origin.",
        impact: "Path was not scanned.",
        remediation: "Correct the path configuration.",
        error: serialized,
      });
      continue;
    }

    try {
      const res = await executeHttpRequestSafely({
        url: pageUrl,
        method: "GET",
        headers: {},
        primaryOrigin,
        authorization: input.authorization,
        limits: apiLimits,
        timeoutMs: limits.requestTimeoutMs,
        maxResponseBytes: limits.maxBodyBytes,
        allowLoopbackForLocalTesting: allowLoopback,
        skipDnsLookup,
        userAgent,
        counters,
      });

      pagesScanned.push({
        requestedUrl: safePageUrl,
        finalUrl: sanitizeUrl(res.finalUrl),
        httpStatus: res.status,
        redirectsFollowed: res.redirectsFollowed,
        contentType: res.contentType,
        bodyBytesRead: res.bytesRead,
      });

      const finalSafeUrl = sanitizeUrl(res.finalUrl);

      for (const f of checkHeadersDisclosureAndCache(res.headers, finalSafeUrl, i)) {
        record(f);
      }
      for (const f of checkCookieAttributes(res.headers, finalSafeUrl, i)) {
        record(f);
      }
      for (const f of checkContentAndPrivacy({
        bodyText: res.bodyText,
        contentType: res.contentType,
        targetUrl: finalSafeUrl,
        pageIndex: i,
        syntheticPrivacyMarkers: input.syntheticPrivacyMarkers,
      })) {
        record(f);
      }

      if (checkCorsReflection) {
        try {
          const corsRes = await executeHttpRequestSafely({
            url: pageUrl,
            method: "GET",
            headers: { Origin: CORS_PROBE_ORIGIN },
            primaryOrigin,
            authorization: input.authorization,
            limits: apiLimits,
            timeoutMs: limits.requestTimeoutMs,
            maxResponseBytes: limits.maxBodyBytes,
            allowLoopbackForLocalTesting: allowLoopback,
            skipDnsLookup,
            userAgent,
            counters,
          });
          record(analyzeCorsConfiguration(corsRes.headers, finalSafeUrl, i, CORS_PROBE_ORIGIN));
        } catch (corsErr) {
          // Fall back to passive CORS observation + record error if budget/network failed
          const serialized = serializeApiError(corsErr);
          record({
            id: `p${i}-cors`,
            checkId: "cors-probe-error",
            title: "CORS reflection probe could not complete",
            target: finalSafeUrl,
            category: "cors",
            severity: "info",
            disposition: "inconclusive",
            status: "ERROR",
            confidence: "low",
            evidence: sanitizeText(serialized.message, 200),
            reproductionSteps: `Send GET ${finalSafeUrl} with Origin: ${CORS_PROBE_ORIGIN}.`,
            impact: "Origin reflection behavior was not verified.",
            remediation: "Increase maxRequests budget or check network connectivity.",
            error: serialized,
          });
        }
      } else {
        record(analyzeCorsConfiguration(res.headers, finalSafeUrl, i));
      }
    } catch (err) {
      const serialized = serializeApiError(err);
      record({
        id: `p${i}-fetch-error`,
        checkId: "page-fetch-error",
        title: "Security scan request failed",
        target: safePageUrl,
        category: "transport",
        severity: "info",
        disposition: "inconclusive",
        status: "ERROR",
        confidence: "low",
        evidence: sanitizeText(serialized.message, 220),
        reproductionSteps: `Send GET ${safePageUrl} and verify reachability.`,
        impact: "Passive security checks could not be completed for this path.",
        remediation: "Verify the path, target allowlist, redirect policy, and timeout limits.",
        error: serialized,
      });
    }
  }

  // 5. Optional sensitive configuration path exposure checks (never logs file contents!)
  if (checkSensitiveConfigPaths) {
    for (let idx = 0; idx < SENSITIVE_CONFIG_PATHS.length; idx++) {
      const cfgPath = SENSITIVE_CONFIG_PATHS[idx]!;
      const cfgUrl = buildEndpointUrl(primaryOrigin, cfgPath);
      const safeCfgUrl = sanitizeUrl(cfgUrl);
      try {
        const res = await executeHttpRequestSafely({
          url: cfgUrl,
          method: "GET",
          headers: {},
          primaryOrigin,
          authorization: input.authorization,
          limits: apiLimits,
          timeoutMs: limits.requestTimeoutMs,
          maxResponseBytes: Math.min(limits.maxBodyBytes, 32 * 1024),
          allowLoopbackForLocalTesting: allowLoopback,
          skipDnsLookup,
          userAgent,
          counters,
        });

        const exposed =
          res.status === 200 && looksLikeSensitiveConfigContent(cfgPath, res.bodyText);
        record({
          id: `cfg-${idx}`,
          checkId: exposed ? "sensitive-config-exposed" : "sensitive-config-not-exposed",
          title: exposed
            ? `Sensitive configuration path appears publicly accessible (${cfgPath})`
            : `Sensitive configuration path not exposed (${cfgPath})`,
          target: safeCfgUrl,
          category: "disclosure",
          severity: exposed ? "critical" : "info",
          disposition: exposed ? "confirmed" : "passed",
          status: exposed ? "FAIL" : "PASS",
          confidence: exposed ? "high" : "medium",
          evidence: exposed
            ? `HTTP 200 with config-like structure (${res.bytesRead} bytes; contents NOT recorded)`
            : `HTTP ${res.status} (${exposed ? "exposed" : "not matching config signature"})`,
          reproductionSteps: `Send GET ${safeCfgUrl} and verify access is denied (403/404).`,
          impact: exposed
            ? "Publicly reachable configuration files may disclose secrets or repository metadata."
            : "Configuration file was not exposed at this path.",
          remediation: exposed
            ? "Block web server access to dotfiles, remove secrets from public web roots, and rotate exposed credentials."
            : "No action required.",
        });
      } catch (err) {
        const serialized = serializeApiError(err);
        record({
          id: `cfg-${idx}`,
          checkId: "sensitive-config-probe-error",
          title: `Sensitive config check error (${cfgPath})`,
          target: safeCfgUrl,
          category: "disclosure",
          severity: "info",
          disposition: "inconclusive",
          status: "ERROR",
          confidence: "low",
          evidence: sanitizeText(serialized.message, 200),
          reproductionSteps: `Check reachability of ${safeCfgUrl}.`,
          impact: "Config exposure check could not be completed.",
          remediation: "Verify request budget and network connectivity.",
          error: serialized,
        });
      }
    }
  }

  // 6. Optional authorized access-control checks
  if (input.accessControlChecks && input.accessControlChecks.length > 0) {
    const authzFindings = await runAccessControlChecks({
      checks: input.accessControlChecks,
      targetUrl: input.targetUrl,
      primaryOrigin,
      authorization: input.authorization,
      apiLimits,
      maxResponseBytes: limits.maxBodyBytes,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup,
      userAgent,
      counters,
      onFinding: input.hooks?.onFindingRecorded,
    });
    rawFindings.push(...authzFindings);
  }

  // 7. Optional harmless input canary reflection checks
  if (input.inputCanaryChecks && input.inputCanaryChecks.length > 0) {
    const canaryFindings = await runInputCanaryChecks({
      checks: input.inputCanaryChecks,
      targetUrl: input.targetUrl,
      primaryOrigin,
      authorization: input.authorization,
      apiLimits,
      maxResponseBytes: limits.maxBodyBytes,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup,
      userAgent,
      counters,
      onFinding: input.hooks?.onFindingRecorded,
    });
    rawFindings.push(...canaryFindings);
  }

  const findings = deduplicateFindings(rawFindings);
  const scoreSummary = computeSecurityScore(findings, failOnSeverity);
  const overallStatus = determineSecurityStatus(findings, failOnSeverity, false);

  const passedChecks = findings.filter((f) => f.status === "PASS").length;
  const failedChecks = findings.filter((f) => f.status === "FAIL").length;
  const skippedChecks = findings.filter((f) => f.status === "SKIPPED").length;
  const errorChecks = findings.filter((f) => f.status === "ERROR").length;

  const completedAt = new Date().toISOString();
  return {
    runId,
    agent: SECURITY_PRIVACY_AGENT_DESCRIPTOR,
    targetService,
    sanitizedTarget,
    scope: input.authorization.scopeNote,
    startedAt,
    completedAt,
    durationMs: Date.now() - startMs,
    overallStatus,
    totalChecks: findings.length,
    passedChecks,
    failedChecks,
    skippedChecks,
    errorChecks,
    requestsSent: counters.requestsSent,
    blockedRequests: counters.blockedRequests,
    scoreSummary,
    pagesScanned,
    findings,
    explicitLimitations: buildExplicitLimitations(
      Boolean(input.accessControlChecks?.length),
      Boolean(input.inputCanaryChecks?.length)
    ),
    checksNotPerformed: buildChecksNotPerformed(input),
  };
}

/**
 * Safe reproduction plan builder and executors for HTTP API (Agent 2),
 * Browser UI (Agent 1), and static code defects (Agent 7).
 */

import { BrowserTestingAgent, sanitizeText, sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  ApiAgentError,
  executeHttpRequestSafely,
  resolveHeaderEnvRefs,
  serializeApiError,
  type ResolvedApiRunnerLimits,
} from "../../../api-testing/src/index.js";
import { CodeAnalysisAgent } from "../../../code-analysis/src/index.js";
import type {
  BugVerificationItemResult,
  BugVerificationStatus,
  FixVerificationOutcome,
  NormalizedBugFinding,
  ReproductionPlan,
  ResolvedBugVerificationLimits,
  TargetAuthorization,
  VerificationAttemptRecord,
} from "../types.js";

const SAFE_READ_METHODS = new Set(["GET"]);

export function buildReproductionPlan(
  finding: NormalizedBugFinding,
  limits: ResolvedBugVerificationLimits
): ReproductionPlan {
  return {
    preconditions: [
      "Explicit target authorization confirmed.",
      `Target environment reachable (${finding.target ?? "unspecified"}).`,
    ],
    steps:
      finding.reproductionSteps.length > 0
        ? finding.reproductionSteps
        : [`Execute bounded ${finding.mode} verification check for "${finding.title}".`],
    expectedBehavior: finding.expected,
    actualBehaviorToCheck: finding.actual,
    environment: finding.mode,
    evidenceToCollect:
      finding.mode === "http_api"
        ? ["HTTP status code", "sanitized headers/outcome", "duration"]
        : finding.mode === "browser_ui"
          ? ["assertion outcome", "page status", "console error count"]
          : finding.mode === "code_static"
            ? ["matching ruleId", "relative file path", "line/column"]
            : ["existing finding evidence references"],
    maxAttempts: finding.mode === "code_static" || finding.mode === "evidence_only" ? 1 : limits.reproAttempts,
    stopCondition: "Stop after maxAttempts, timeout, security block, or consequential-action guard.",
  };
}

export function evaluateFixComparison(
  priorStatus: BugVerificationStatus | undefined,
  currentStatus: BugVerificationStatus
): FixVerificationOutcome {
  if (!priorStatus) return "pending";
  if (priorStatus === "reproduced" && currentStatus === "not_reproduced") {
    return "verified_fixed";
  }
  if (priorStatus === "reproduced" && currentStatus === "reproduced") {
    return "still_reproducible";
  }
  if (
    (priorStatus === "not_reproduced" || priorStatus === "previously_resolved") &&
    currentStatus === "reproduced"
  ) {
    return "regressed";
  }
  return "inconclusive";
}

export async function verifySingleFinding(params: {
  finding: NormalizedBugFinding;
  authorization: TargetAuthorization;
  limits: ResolvedBugVerificationLimits;
  allowLoopbackForLocalTesting: boolean;
  skipDnsLookup: boolean;
  allowStateChangingMethods: boolean;
  priorResult?: BugVerificationItemResult;
}): Promise<BugVerificationItemResult> {
  const {
    finding,
    authorization,
    limits,
    allowLoopbackForLocalTesting,
    skipDnsLookup,
    allowStateChangingMethods,
    priorResult,
  } = params;

  const plan = buildReproductionPlan(finding, limits);
  const attempts: VerificationAttemptRecord[] = [];
  const verifiedAt = new Date().toISOString();

  const finish = (
    status: BugVerificationStatus,
    summary: string,
    reasoning: string,
    actualObserved: string,
    recommendedNextAction: string,
    blockingReason?: string
  ): BugVerificationItemResult => {
    const reproducedCount = attempts.filter((a) => a.outcome === "bug_observed").length;
    const passedCount = attempts.filter((a) => a.outcome === "passed_expected").length;
    const environmentErrorCount = attempts.filter((a) => a.outcome === "environment_error").length;

    const fixOutcome = priorResult ? evaluateFixComparison(priorResult.status, status) : undefined;

    return {
      findingId: finding.id,
      sourceAgent: finding.sourceAgent,
      title: finding.title,
      severity: finding.severity,
      confidence:
        status === "reproduced" && reproducedCount === attempts.length && attempts.length > 0
          ? "high"
          : status === "inconclusive" || status === "blocked"
            ? "low"
            : finding.confidence,
      target: finding.target,
      status,
      reproducedCount,
      passedCount,
      environmentErrorCount,
      attemptsExecuted: attempts.length,
      summary,
      reasoning,
      expected: finding.expected,
      actualObserved: sanitizeText(actualObserved, 260),
      plan,
      attempts,
      duplicateCandidates: [],
      evidenceRefs: finding.evidenceRefs,
      fixOutcome,
      recommendedNextAction,
      blockingReason,
      verifiedAt,
    };
  };

  if (finding.skip) {
    return finish(
      "blocked",
      "Verification skipped by configuration.",
      finding.skipReason ?? "Explicit skip flag set on finding.",
      "Not executed.",
      "Re-enable verification when prerequisites are ready.",
      finding.skipReason ?? "Skipped by configuration."
    );
  }

  if (finding.requiresConsequentialAction) {
    return finish(
      "blocked",
      "Verification blocked because reproduction requires a consequential/destructive action.",
      "Agent 8 refuses automated state-changing actions (purchases, deletions, permission edits).",
      "Not executed.",
      "Perform manual verification in an isolated staging environment.",
      "Consequential action requires explicit human review."
    );
  }

  // Previously resolved history shortcut when no active spec is provided
  const lastHistory = finding.history[finding.history.length - 1];
  if (finding.mode === "evidence_only") {
    if (lastHistory?.status === "previously_resolved") {
      return finish(
        "previously_resolved",
        "No active repro spec supplied; history indicates previously resolved.",
        `Last recorded verification (${lastHistory.timestamp}) was previously_resolved.`,
        lastHistory.summary,
        "Monitor in future regression runs."
      );
    }
    return finish(
      "pending",
      "Insufficient executable reproduction spec; awaiting manual review or runnable spec.",
      "Finding was provided in evidence_only mode without HTTP/browser/code verification parameters.",
      finding.actual,
      "Attach an HTTP, browser, or static-code spec to verify automatically, or review manually."
    );
  }

  // 1. HTTP API reproduction via Agent 2
  if (finding.mode === "http_api") {
    if (!finding.httpSpec?.url || !Array.isArray(finding.httpSpec.expectedStatus) || finding.httpSpec.expectedStatus.length === 0) {
      return finish(
        "inconclusive",
        "Incomplete HTTP verification specification.",
        "httpSpec requires both url and non-empty expectedStatus array.",
        "Not executed.",
        "Provide url and expectedStatus to run automated API verification."
      );
    }
    const method = (finding.httpSpec.method ?? "GET").toUpperCase();
    if (!SAFE_READ_METHODS.has(method) && !allowStateChangingMethods) {
      return finish(
        "blocked",
        `HTTP method "${method}" blocked in safe QA verification mode.`,
        "Non-read-only methods require explicit options.allowStateChangingMethods = true.",
        "Not executed.",
        "Use a read-only GET/HEAD check or explicitly opt in on an isolated staging fixture.",
        `Method ${method} is blocked by default safety policy.`
      );
    }

    let primaryOrigin: string;
    try {
      primaryOrigin = new URL(finding.httpSpec.url).origin;
    } catch {
      return finish(
        "inconclusive",
        "Invalid HTTP target URL in finding.",
        "Could not parse httpSpec.url.",
        "Invalid URL.",
        "Correct the target URL and rerun verification."
      );
    }

    const apiLimits: ResolvedApiRunnerLimits = {
      requestTimeoutMs: limits.requestTimeoutMs,
      maxRequestTimeoutMs: 60_000,
      maxResponseBytes: limits.maxResponseBytes,
      maxRequestsPerRun: Math.max(10, limits.reproAttempts * (limits.maxRedirects + 1)),
      maxRedirects: limits.maxRedirects,
      maxTestCases: 10,
    };

    const counters = { requestsSent: 0, blockedRequests: 0 };
    let lastActual = "";

    for (let i = 1; i <= plan.maxAttempts; i++) {
      const t0 = Date.now();
      try {
        const envHeaders = resolveHeaderEnvRefs(finding.httpSpec.headerEnvRefs);
        const headers = { ...(finding.httpSpec.headers ?? {}), ...envHeaders };
        const res = await executeHttpRequestSafely({
          url: finding.httpSpec.url,
          method: method as "GET",
          headers,
          primaryOrigin,
          authorization,
          limits: apiLimits,
          timeoutMs: limits.requestTimeoutMs,
          maxResponseBytes: limits.maxResponseBytes,
          allowLoopbackForLocalTesting,
          skipDnsLookup,
          counters,
        });

        const statusOk = finding.httpSpec.expectedStatus.includes(res.status);
        const bodyOk =
          !finding.httpSpec.expectedBodyContains ||
          res.bodyText.includes(finding.httpSpec.expectedBodyContains);
        const signatureHit = Boolean(
          finding.httpSpec.bugSignatureInBody &&
            res.bodyText.includes(finding.httpSpec.bugSignatureInBody)
        );
        const bugObserved = signatureHit || !statusOk || !bodyOk;
        lastActual = `HTTP ${res.status} at ${sanitizeUrl(res.finalUrl)}`;

        attempts.push({
          attempt: i,
          timestamp: new Date().toISOString(),
          durationMs: Date.now() - t0,
          outcome: bugObserved ? "bug_observed" : "passed_expected",
          summary: bugObserved
            ? `Observed failure signature (HTTP ${res.status}, expected [${finding.httpSpec.expectedStatus.join(", ")}])`
            : `Matched expected behavior (HTTP ${res.status})`,
          httpStatus: res.status,
        });
      } catch (err) {
        const serialized = serializeApiError(err);
        const isSecurityBlock = serialized.category === "security";
        lastActual = sanitizeText(serialized.message, 200);
        attempts.push({
          attempt: i,
          timestamp: new Date().toISOString(),
          durationMs: Date.now() - t0,
          outcome: isSecurityBlock ? "blocked" : "environment_error",
          summary: sanitizeText(serialized.message, 200),
          error: serialized,
        });
        if (isSecurityBlock) {
          return finish(
            "blocked",
            "Verification blocked by target safety/SSRF guard.",
            serialized.message,
            lastActual,
            "Ensure target URL is authorized and permitted before retrying.",
            serialized.message
          );
        }
      }
    }

    const obs = attempts.filter((a) => a.outcome === "bug_observed").length;
    const pass = attempts.filter((a) => a.outcome === "passed_expected").length;
    const envErr = attempts.filter((a) => a.outcome === "environment_error").length;

    if (obs > 0 && pass === 0) {
      return finish(
        "reproduced",
        `Bug reproduced on ${obs}/${attempts.length} attempt(s).`,
        "Consistent mismatch between expected specification and observed HTTP response.",
        lastActual,
        "Prioritize remediation based on severity and add a permanent regression check."
      );
    }
    if (obs > 0 && pass > 0) {
      return finish(
        "inconclusive",
        `Intermittent behavior: bug observed on ${obs}/${attempts.length}, passed on ${pass}/${attempts.length}.`,
        "Inconsistent reproduction suggests flakiness, race condition, or changing target state.",
        lastActual,
        "Collect additional diagnostics and check for non-deterministic backend state."
      );
    }
    if (envErr > 0 && pass === 0) {
      return finish(
        "inconclusive",
        `Verification could not complete due to ${envErr} environment/network error(s).`,
        "Environment errors are NOT treated as proof that a bug is fixed or invalid.",
        lastActual,
        "Check endpoint availability, DNS, and timeout limits, then re-run verification."
      );
    }
    return finish(
      "not_reproduced",
      `Expected behavior matched on ${pass}/${attempts.length} attempt(s); bug not reproduced.`,
      "Target met configured expectations on every executed attempt (note: not reproduced ≠ proven impossible).",
      lastActual,
      "Keep monitoring or refine reproduction steps if issue still occurs intermittently."
    );
  }

  // 2. Browser UI reproduction via Agent 1
  if (finding.mode === "browser_ui") {
    if (!finding.browserSpec?.targetUrl || !finding.browserSpec.testCase) {
      return finish(
        "inconclusive",
        "Incomplete browser verification specification.",
        "browserSpec requires both targetUrl and testCase.",
        "Not executed.",
        "Provide a valid BrowserTestingAgent testCase definition."
      );
    }

    const browserAgent = new BrowserTestingAgent();
    let lastActual = "";
    for (let i = 1; i <= plan.maxAttempts; i++) {
      const t0 = Date.now();
      try {
        const res = await browserAgent.run({
          targetUrl: finding.browserSpec.targetUrl,
          authorization,
          testCases: [finding.browserSpec.testCase],
          limits: { testTimeoutMs: Math.max(2000, limits.requestTimeoutMs), navigationTimeoutMs: limits.requestTimeoutMs },
          browser: { headless: true, allowLoopbackForLocalTesting, skipDnsLookup },
        });
        const tc = res.tests[0];
        if (!tc || tc.status === "ERROR") {
          const msg = tc?.error?.message ?? "Browser verification encountered an execution error.";
          const isBlock = tc?.error?.code === "TARGET_BLOCKED" || tc?.error?.code === "REDIRECT_BLOCKED";
          lastActual = msg;
          attempts.push({
            attempt: i,
            timestamp: new Date().toISOString(),
            durationMs: Date.now() - t0,
            outcome: isBlock ? "blocked" : "environment_error",
            summary: sanitizeText(msg, 220),
          });
          if (isBlock) {
            return finish(
              "blocked",
              "Browser verification blocked by target safety policy.",
              msg,
              lastActual,
              "Verify target allowlist and authorization.",
              msg
            );
          }
        } else if (tc.status === "FAIL") {
          const failedAssertion = tc.assertions.find((a) => a.status !== "PASS");
          lastActual = failedAssertion?.errorSummary ?? failedAssertion?.actual ?? "Browser test assertion failed.";
          attempts.push({
            attempt: i,
            timestamp: new Date().toISOString(),
            durationMs: Date.now() - t0,
            outcome: "bug_observed",
            summary: sanitizeText(lastActual, 220),
          });
        } else {
          lastActual = `Browser assertion passed (${tc.status}).`;
          attempts.push({
            attempt: i,
            timestamp: new Date().toISOString(),
            durationMs: Date.now() - t0,
            outcome: "passed_expected",
            summary: lastActual,
          });
        }
      } catch (err) {
        const serialized = serializeApiError(err);
        lastActual = serialized.message;
        attempts.push({
          attempt: i,
          timestamp: new Date().toISOString(),
          durationMs: Date.now() - t0,
          outcome: "environment_error",
          summary: sanitizeText(serialized.message, 200),
          error: serialized,
        });
      }
    }

    const obs = attempts.filter((a) => a.outcome === "bug_observed").length;
    const pass = attempts.filter((a) => a.outcome === "passed_expected").length;
    if (obs > 0 && pass === 0) {
      return finish(
        "reproduced",
        `Browser bug reproduced on ${obs}/${attempts.length} attempt(s).`,
        "Agent 1 Playwright assertion consistently failed as reported.",
        lastActual,
        "Fix UI/behavioral defect and keep browser test as a regression check."
      );
    }
    if (obs > 0 && pass > 0) {
      return finish(
        "inconclusive",
        `Intermittent browser failure (${obs}/${attempts.length} failed, ${pass}/${attempts.length} passed).`,
        "Likely timing, animation, or flaky backend dependency.",
        lastActual,
        "Stabilize waits/data fixtures and re-verify."
      );
    }
    if (pass > 0) {
      return finish(
        "not_reproduced",
        `Browser assertion passed on ${pass}/${attempts.length} attempt(s).`,
        "Reported UI bug did not reproduce under current conditions.",
        lastActual,
        "Verify reproduction preconditions or close if confirmed resolved."
      );
    }
    return finish(
      "inconclusive",
      "Browser verification failed due to environment/setup error.",
      "Browser setup failure does not disprove the reported bug.",
      lastActual,
      "Inspect browser runtime availability and target connectivity."
    );
  }

  // 3. Read-only static code defect verification via Agent 7
  if (finding.mode === "code_static") {
    if (!finding.codeSpec?.rootDir || !finding.codeSpec.filePath || !finding.codeSpec.ruleId) {
      return finish(
        "inconclusive",
        "Incomplete static-code verification specification.",
        "codeSpec requires rootDir, filePath, and ruleId.",
        "Not executed.",
        "Supply valid rootDir, filePath, and ruleId."
      );
    }
    const t0 = Date.now();
    try {
      const codeAgent = new CodeAnalysisAgent();
      const res = await codeAgent.run({
        rootDir: finding.codeSpec.rootDir,
        authorization,
      });
      if (res.overallStatus === "ERROR") {
        const msg = res.runError?.message ?? "Agent 7 encountered an error.";
        attempts.push({
          attempt: 1,
          timestamp: new Date().toISOString(),
          durationMs: Date.now() - t0,
          outcome: "environment_error",
          summary: sanitizeText(msg, 220),
          error: res.runError,
        });
        return finish(
          "inconclusive",
          "Static code verification encountered an error.",
          msg,
          msg,
          "Verify authorized rootDir and re-run Agent 7."
        );
      }
      const hit = res.findings.find(
        (f) => f.ruleId === finding.codeSpec!.ruleId && f.filePath === finding.codeSpec!.filePath
      );
      if (hit) {
        attempts.push({
          attempt: 1,
          timestamp: new Date().toISOString(),
          durationMs: Date.now() - t0,
          outcome: "bug_observed",
          summary: `Rule "${hit.ruleId}" still triggered at ${hit.filePath}:${hit.line}:${hit.column}.`,
        });
        return finish(
          "reproduced",
          `Static code defect confirmed at ${hit.filePath}:${hit.line}:${hit.column}.`,
          "Agent 7 read-only AST/pattern scan still flags the reported rule.",
          hit.evidence,
          hit.fixSuggestion?.proposedChange ?? "Apply minimal manual fix after review."
        );
      }
      attempts.push({
        attempt: 1,
        timestamp: new Date().toISOString(),
        durationMs: Date.now() - t0,
        outcome: "passed_expected",
        summary: `Rule "${finding.codeSpec.ruleId}" did not trigger on ${finding.codeSpec.filePath}.`,
      });
      return finish(
        "not_reproduced",
        `Static rule "${finding.codeSpec.ruleId}" no longer triggers in ${finding.codeSpec.filePath}.`,
        "Rule absent in current read-only scan (absence of static match does not guarantee zero runtime bugs).",
        "0 matching rule findings.",
        "Run targeted unit tests to confirm runtime behavior."
      );
    } catch (err) {
      const serialized = serializeApiError(err);
      attempts.push({
        attempt: 1,
        timestamp: new Date().toISOString(),
        durationMs: Date.now() - t0,
        outcome: "environment_error",
        summary: sanitizeText(serialized.message, 200),
        error: serialized,
      });
      return finish(
        "inconclusive",
        "Static code verification failed unexpectedly.",
        serialized.message,
        serialized.message,
        "Check local filesystem access and retry."
      );
    }
  }

  return finish(
    "inconclusive",
    "Unsupported verification mode.",
    `Mode "${String(finding.mode)}" is not supported.`,
    "Not executed.",
    "Use http_api, browser_ui, code_static, or evidence_only."
  );
}

export function ensureLimits(input?: {
  maxFindings?: number;
  reproAttempts?: number;
  requestTimeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
}): ResolvedBugVerificationLimits {
  const clamp = (v: number | undefined, fb: number, min: number, max: number): number => {
    if (v === undefined) return fb;
    if (!Number.isFinite(v) || v < min || v > max) {
      throw new ApiAgentError("INVALID_LIMIT", "validation", `Limit value ${String(v)} must be between ${min} and ${max}.`);
    }
    return Math.floor(v);
  };
  return {
    maxFindings: clamp(input?.maxFindings, 50, 1, 200),
    reproAttempts: clamp(input?.reproAttempts, 2, 1, 5),
    requestTimeoutMs: clamp(input?.requestTimeoutMs, 10_000, 100, 60_000),
    maxRedirects: clamp(input?.maxRedirects, 5, 0, 10),
    maxResponseBytes: clamp(input?.maxResponseBytes, 512 * 1024, 1024, 5 * 1024 * 1024),
  };
}

/**
 * Phase 3 — Real-World Test Execution Engine.
 *
 * Delegates real testing exclusively to verified platform executors:
 * - browser     -> Agent 1 (BrowserTestingAgent / Playwright Chromium)
 * - api         -> Agent 2 (ApiTestingAgent / HTTP + schema + boundary assertions)
 * - performance -> Agent 5 (PerformanceTestingAgent / bounded p50/p95/p99 sampling)
 * - perf_intel  -> Agent 38 (WebsitePerformanceIntelligenceAgent / Web Vitals + LoAF)
 *
 * Safety & correctness guarantees:
 * - Rejects malformed definitions, arbitrary executable code fields, missing auth, and SSRF targets.
 * - Registers redacted structured execution evidence in EvidenceArtifactStore.
 * - Runs independent verifyExecutionEvidenceConsistency() before finalizing every run.
 * - Never marks blocked, cancelled, timed_out, unexecuted, or inconsistent runs as "passed".
 */

import { randomUUID } from "node:crypto";
import { BrowserTestingAgent, redactSecrets, sanitizeUrl } from "../../../agents/browser-testing/src/index.js";
import { ApiTestingAgent } from "../../../agents/api-testing/src/index.js";
import { PerformanceTestingAgent } from "../../../agents/performance-testing/src/index.js";
import { WebsitePerformanceIntelligenceAgent } from "../../../agents/website-performance-intel/src/index.js";
import { EvidenceArtifactStore } from "../../evidence/src/index.js";
import { verifyExecutionEvidenceConsistency } from "../../validator/src/index.js";
import type {
  ExecutionLifecycleState,
  ExecutionLifecycleTransition,
  SuiteExecutionInput,
  SuiteExecutionResult,
} from "./types.js";

const FORBIDDEN_CODE_KEYS = new Set(["eval", "script", "code", "exec", "shell", "command", "function"]);

const VALID_TRANSITIONS: Record<ExecutionLifecycleState, ReadonlySet<ExecutionLifecycleState>> = {
  queued: new Set(["running", "blocked", "cancelled", "failed"]),
  running: new Set(["passed", "failed", "blocked", "cancelled", "timed_out", "inconclusive"]),
  passed: new Set(["inconclusive"]), // Independent verifier can downgrade inconsistent pass
  failed: new Set([]),
  blocked: new Set([]),
  cancelled: new Set([]),
  timed_out: new Set([]),
  inconclusive: new Set([]),
};

function canTransition(from: ExecutionLifecycleState, to: ExecutionLifecycleState): boolean {
  return VALID_TRANSITIONS[from]?.has(to) ?? false;
}

function containsForbiddenCodeKey(value: unknown, depth = 0): string | undefined {
  if (depth > 8 || !value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = containsForbiddenCodeKey(item, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_CODE_KEYS.has(k.toLowerCase())) return k;
    const hit = containsForbiddenCodeKey(v, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

function sanitizeJsonString(obj: unknown): string {
  return redactSecrets(JSON.stringify(obj, null, 2));
}

export function validateSuiteDefinition(input: SuiteExecutionInput): { valid: boolean; reason?: string } {
  if (!input.tenantId?.trim() || !input.projectId?.trim()) {
    return { valid: false, reason: "tenantId and projectId are required." };
  }
  if (!input.suiteName?.trim()) {
    return { valid: false, reason: "suiteName is required." };
  }
  if (!input.authorization || input.authorization.confirmed !== true) {
    return { valid: false, reason: "Explicit target authorization (authorization.confirmed=true) is required." };
  }
  if (!["browser", "api", "performance", "perf_intel"].includes(input.suiteType)) {
    return { valid: false, reason: `Unsupported suiteType: ${String(input.suiteType)}` };
  }
  try {
    const parsed = new URL(input.targetUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { valid: false, reason: `Unsupported URL protocol: ${parsed.protocol}` };
    }
  } catch {
    return { valid: false, reason: "targetUrl must be a valid http(s) URL." };
  }

  const forbidden =
    containsForbiddenCodeKey(input.browserTestCases) ??
    containsForbiddenCodeKey(input.apiTestCases) ??
    containsForbiddenCodeKey(input.performanceTestCases);
  if (forbidden) {
    return { valid: false, reason: `Arbitrary executable field "${forbidden}" is strictly rejected in declarative suites.` };
  }
  if (input.suiteType === "api" && (!Array.isArray(input.apiTestCases) || input.apiTestCases.length === 0)) {
    return { valid: false, reason: "API suite requires at least one declarative apiTestCases entry." };
  }
  if (input.suiteType === "performance" && (!Array.isArray(input.performanceTestCases) || input.performanceTestCases.length === 0)) {
    return { valid: false, reason: "Performance suite requires at least one performanceTestCases entry." };
  }
  return { valid: true };
}

function withSuiteTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("SUITE_TIMED_OUT")), timeoutMs);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

function executorIdFor(suiteType: SuiteExecutionInput["suiteType"]): string {
  switch (suiteType) {
    case "browser":
      return "agent-01-browser-testing";
    case "api":
      return "agent-02-api-testing";
    case "performance":
      return "agent-05-performance-testing";
    case "perf_intel":
      return "agent-38-website-performance-intel";
  }
}

export class RealTestExecutionEngine {
  private readonly evidenceStore: EvidenceArtifactStore;

  constructor(evidenceStore?: EvidenceArtifactStore) {
    this.evidenceStore = evidenceStore ?? new EvidenceArtifactStore();
  }

  async executeSuite(input: SuiteExecutionInput): Promise<SuiteExecutionResult> {
    const runId = input.runId ?? randomUUID();
    const suiteId = input.suiteId ?? `suite-${runId.slice(0, 8)}`;
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const executorAgentId = executorIdFor(input.suiteType);
    const transitions: ExecutionLifecycleTransition[] = [];
    let state: ExecutionLifecycleState = "queued";

    const move = (to: ExecutionLifecycleState, reason: string): void => {
      if (canTransition(state, to)) {
        transitions.push({ from: state, to, at: new Date().toISOString(), reason });
        state = to;
      }
    };

    const finalize = (params: {
      executed: boolean;
      attempts: number;
      assertionsExecuted: number;
      assertionsPassed: number;
      assertionsFailed: number;
      rawSummary: Record<string, unknown>;
      errorSummary?: string;
    }): SuiteExecutionResult => {
      const completedAt = new Date().toISOString();
      const artifacts = this.evidenceStore.listForRun(runId, input.tenantId);
      const artifactIds = new Set(artifacts.map((a) => a.id));
      const verification = verifyExecutionEvidenceConsistency(
        {
          runId,
          source: "real_executor",
          claimedStatus: state,
          executed: params.executed,
          startedAt,
          completedAt,
          assertionsExecuted: params.assertionsExecuted,
          assertionsFailed: params.assertionsFailed,
          evidenceArtifactIds: artifacts.map((a) => a.id),
        },
        artifactIds
      );
      if (!verification.valid && verification.recommendedStatus !== state) {
        move(verification.recommendedStatus, `Independent verifier rejected claim: ${verification.reasons.join("; ")}`);
      }

      return {
        schemaVersion: "1.0.0",
        runId,
        tenantId: input.tenantId,
        projectId: input.projectId,
        suiteId,
        suiteName: input.suiteName,
        suiteType: input.suiteType,
        executorAgentId,
        sourcePlanId: input.sourcePlanId,
        source: "real_executor",
        state,
        executed: params.executed,
        attempts: params.attempts,
        targetUrl: sanitizeUrl(input.targetUrl),
        environment: `node-${process.version}`,
        startedAt,
        completedAt,
        durationMs: Date.now() - t0,
        assertionsExecuted: params.assertionsExecuted,
        assertionsPassed: params.assertionsPassed,
        assertionsFailed: params.assertionsFailed,
        evidenceArtifacts: artifacts,
        evidenceVerification: verification,
        transitions,
        errorSummary: params.errorSummary ? redactSecrets(params.errorSummary) : undefined,
        rawSummary: params.rawSummary,
      };
    };

    if (input.options?.signal?.aborted) {
      move("cancelled", "Aborted prior to execution.");
      return finalize({ executed: false, attempts: 0, assertionsExecuted: 0, assertionsPassed: 0, assertionsFailed: 0, rawSummary: {} });
    }

    const validation = validateSuiteDefinition(input);
    if (!validation.valid) {
      move("blocked", validation.reason ?? "Invalid suite definition.");
      return finalize({
        executed: false,
        attempts: 0,
        assertionsExecuted: 0,
        assertionsPassed: 0,
        assertionsFailed: 0,
        errorSummary: validation.reason,
        rawSummary: { validationFailed: true },
      });
    }

    const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 45_000, 100), 120_000);
    // Never retry non-idempotent API or performance load suites automatically
    const retryEligible = input.suiteType === "browser";
    const maxRetries = retryEligible ? Math.min(Math.max(input.maxRetries ?? 0, 0), 1) : 0;
    const allowLoopback = Boolean(input.options?.allowLoopbackForLocalTesting);
    const skipDnsLookup = Boolean(input.options?.skipDnsLookup);

    move("running", `Executing ${input.suiteType} suite via ${executorAgentId}`);

    let attempts = 0;
    let lastError: string | undefined;

    while (attempts <= maxRetries) {
      if (input.options?.signal?.aborted) {
        move("cancelled", "Aborted by caller signal.");
        return finalize({ executed: attempts > 0, attempts, assertionsExecuted: 0, assertionsPassed: 0, assertionsFailed: 0, rawSummary: {} });
      }

      attempts += 1;
      try {
        const execOutcome = await withSuiteTimeout(
          this.invokeRealExecutor(input, allowLoopback, skipDnsLookup),
          timeoutMs
        );

        // Register redacted structured execution evidence BEFORE independent verifier check
        this.evidenceStore.register({
          tenantId: input.tenantId,
          projectId: input.projectId,
          runId,
          agentId: executorAgentId,
          kind: "report_json",
          mimeType: "application/json",
          content: sanitizeJsonString({
            runId,
            suiteId,
            suiteType: input.suiteType,
            executorAgentId,
            targetUrl: sanitizeUrl(input.targetUrl),
            assertionsExecuted: execOutcome.assertionsExecuted,
            assertionsPassed: execOutcome.assertionsPassed,
            assertionsFailed: execOutcome.assertionsFailed,
            rawSummary: execOutcome.rawSummary,
          }),
          storageKey: `tenants/${input.tenantId}/runs/${runId}/execution-evidence.json`,
        });

        move(execOutcome.nextState, execOutcome.reason);
        return finalize({
          executed: execOutcome.executed,
          attempts,
          assertionsExecuted: execOutcome.assertionsExecuted,
          assertionsPassed: execOutcome.assertionsPassed,
          assertionsFailed: execOutcome.assertionsFailed,
          errorSummary: execOutcome.errorSummary,
          rawSummary: execOutcome.rawSummary,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = msg;
        if (msg === "SUITE_TIMED_OUT") {
          move("timed_out", `Suite exceeded ${timeoutMs}ms timeout.`);
          return finalize({
            executed: true,
            attempts,
            assertionsExecuted: 0,
            assertionsPassed: 0,
            assertionsFailed: 0,
            errorSummary: `Suite exceeded ${timeoutMs}ms timeout.`,
            rawSummary: { timedOut: true },
          });
        }
        if (attempts > maxRetries) break;
      }
    }

    move("failed", lastError ?? "Unexpected execution error.");
    return finalize({
      executed: true,
      attempts,
      assertionsExecuted: 0,
      assertionsPassed: 0,
      assertionsFailed: 0,
      errorSummary: lastError,
      rawSummary: { error: true },
    });
  }

  private async invokeRealExecutor(
    input: SuiteExecutionInput,
    allowLoopback: boolean,
    skipDnsLookup: boolean
  ): Promise<{
    nextState: ExecutionLifecycleState;
    reason: string;
    executed: boolean;
    assertionsExecuted: number;
    assertionsPassed: number;
    assertionsFailed: number;
    errorSummary?: string;
    rawSummary: Record<string, unknown>;
  }> {
    if (input.suiteType === "browser") {
      const res = await new BrowserTestingAgent().run({
        targetUrl: input.targetUrl,
        authorization: input.authorization,
        testCases: input.browserTestCases,
        browser: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
      });
      const assertionsExecuted = res.tests.reduce((n, t) => n + t.assertions.length, 0);
      const assertionsPassed = res.tests.reduce((n, t) => n + t.assertions.filter((a) => a.status === "PASS").length, 0);
      const assertionsFailed = res.tests.reduce((n, t) => n + t.assertions.filter((a) => a.status !== "PASS").length, 0);
      if (res.runError) {
        const isSecurityBlock = res.runError.code === "TARGET_BLOCKED" || res.runError.code === "AUTHORIZATION_REQUIRED" || res.runError.code === "INVALID_URL";
        return {
          nextState: isSecurityBlock ? "blocked" : "failed",
          reason: res.runError.message,
          executed: !isSecurityBlock,
          assertionsExecuted,
          assertionsPassed,
          assertionsFailed,
          errorSummary: res.runError.message,
          rawSummary: { overallStatus: res.overallStatus, totalTests: res.totalTests, passedTests: res.passedTests, failedTests: res.failedTests, errorTests: res.errorTests },
        };
      }
      return {
        nextState: res.overallStatus === "PASS" ? "passed" : "failed",
        reason: `Browser suite completed with ${res.overallStatus} (${res.passedTests}/${res.totalTests} passed).`,
        executed: true,
        assertionsExecuted,
        assertionsPassed,
        assertionsFailed,
        errorSummary: res.overallStatus === "PASS" ? undefined : `${res.failedTests} failed, ${res.errorTests} errored`,
        rawSummary: { overallStatus: res.overallStatus, totalTests: res.totalTests, passedTests: res.passedTests, failedTests: res.failedTests, errorTests: res.errorTests },
      };
    }

    if (input.suiteType === "api") {
      const res = await new ApiTestingAgent().run({
        targetUrl: input.targetUrl,
        authorization: input.authorization,
        testCases: input.apiTestCases ?? [],
        options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
      });
      const assertionsExecuted = res.tests.reduce((n, t) => n + t.assertions.length, 0);
      const assertionsPassed = res.tests.reduce((n, t) => n + t.assertions.filter((a) => a.status === "PASS").length, 0);
      const assertionsFailed = res.tests.reduce((n, t) => n + t.assertions.filter((a) => a.status !== "PASS").length, 0);
      if (res.runError) {
        const isSecurityBlock = res.runError.category === "security" || res.runError.category === "validation";
        return {
          nextState: isSecurityBlock ? "blocked" : "failed",
          reason: res.runError.message,
          executed: !isSecurityBlock,
          assertionsExecuted,
          assertionsPassed,
          assertionsFailed,
          errorSummary: res.runError.message,
          rawSummary: { overallStatus: res.overallStatus, totalTests: res.totalTests, passedTests: res.passedTests, failedTests: res.failedTests, errorTests: res.errorTests },
        };
      }
      return {
        nextState: res.overallStatus === "PASS" ? "passed" : res.overallStatus === "SKIPPED" ? "inconclusive" : "failed",
        reason: `API suite completed with ${res.overallStatus} (${res.passedTests}/${res.totalTests} passed).`,
        executed: true,
        assertionsExecuted,
        assertionsPassed,
        assertionsFailed,
        errorSummary: res.overallStatus === "PASS" ? undefined : `${res.failedTests} failed, ${res.errorTests} errored`,
        rawSummary: { overallStatus: res.overallStatus, totalTests: res.totalTests, passedTests: res.passedTests, failedTests: res.failedTests, errorTests: res.errorTests, requestsSent: res.requestsSent },
      };
    }

    if (input.suiteType === "performance") {
      const res = await new PerformanceTestingAgent().run({
        targetUrl: input.targetUrl,
        authorization: input.authorization,
        testCases: input.performanceTestCases ?? [],
        options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
      });
      const assertionsExecuted = res.tests.reduce((n, t) => n + Math.max(t.assertions.length, t.status === "SKIPPED" ? 0 : 1), 0);
      const assertionsPassed = res.tests.filter((t) => t.status === "PASS").length;
      const assertionsFailed = res.tests.filter((t) => t.status === "FAIL" || t.status === "ERROR").length;
      if (res.runError) {
        const isSecurityBlock = res.runError.category === "security" || res.runError.category === "validation";
        return {
          nextState: isSecurityBlock ? "blocked" : "failed",
          reason: res.runError.message,
          executed: !isSecurityBlock,
          assertionsExecuted,
          assertionsPassed,
          assertionsFailed,
          errorSummary: res.runError.message,
          rawSummary: { overallStatus: res.overallStatus, totalTests: res.totalTests, passedTests: res.passedTests },
        };
      }
      return {
        nextState: res.overallStatus === "PASS" ? "passed" : res.overallStatus === "SKIPPED" ? "inconclusive" : "failed",
        reason: `Performance suite completed with ${res.overallStatus}.`,
        executed: true,
        assertionsExecuted,
        assertionsPassed,
        assertionsFailed,
        rawSummary: { overallStatus: res.overallStatus, totalTests: res.totalTests, passedTests: res.passedTests, failedTests: res.failedTests, metrics: res.tests.map((t) => ({ id: t.id, latency: t.metrics.latency, errorRate: t.metrics.errorRate, throughputRps: t.metrics.throughputRps })) },
      };
    }

    // perf_intel -> Agent 38
    const res = await new WebsitePerformanceIntelligenceAgent().run({
      targetUrl: input.targetUrl,
      authorization: input.authorization,
      cacheMode: input.perfIntelConfig?.cacheMode ?? "cold",
      repetitions: input.perfIntelConfig?.repetitions ?? 1,
      options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
    });
    if (res.runError) {
      const isSecurityBlock = res.runError.category === "security" || res.runError.category === "validation";
      return {
        nextState: isSecurityBlock ? "blocked" : "failed",
        reason: res.runError.message,
        executed: !isSecurityBlock,
        assertionsExecuted: 0,
        assertionsPassed: 0,
        assertionsFailed: 0,
        errorSummary: res.runError.message,
        rawSummary: { overallStatus: res.overallStatus },
      };
    }
    const blockingFindings = res.findings.filter((f) => f.severity === "critical" || f.severity === "high").length;
    return {
      nextState: res.overallStatus === "PASS" ? "passed" : "failed",
      reason: `Perf Intel completed (${res.repetitionsExecuted} rep(s), ${res.findings.length} finding(s)).`,
      executed: true,
      assertionsExecuted: Math.max(res.repetitionsExecuted, 1),
      assertionsPassed: blockingFindings === 0 ? Math.max(res.repetitionsExecuted, 1) : 0,
      assertionsFailed: blockingFindings,
      rawSummary: { overallStatus: res.overallStatus, summaryMetrics: res.summaryMetrics, findingsCount: res.findings.length },
    };
  }
}

export type {
  ExecutionLifecycleState,
  ExecutionLifecycleTransition,
  ExecutionSuiteType,
  SuiteExecutionInput,
  SuiteExecutionResult,
} from "./types.js";

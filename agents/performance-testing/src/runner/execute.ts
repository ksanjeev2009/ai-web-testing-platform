/**
 * Fault-isolated runner for Agent 5 (AI Performance Testing Agent).
 */

import crypto from "node:crypto";
import { sanitizeText, sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  buildEndpointUrl,
  resolveHeaderEnvRefs,
  serializeApiError,
  validateApiTargetUrl,
  type AgentDescriptor,
  type ApiAssertionResult,
  type ApiOverallStatus,
  type ApiTestStatus,
} from "../../../api-testing/src/index.js";
import type {
  PerformanceMetricsSnapshot,
  PerformanceTestCaseResult,
  PerformanceTestRunInput,
  PerformanceTestRunResult,
} from "../types.js";
import { resolvePerformanceLimits, validatePerformanceTestCases } from "../test-cases/validation.js";
import { runBoundedHttpSampling } from "../http/sampler.js";
import { collectBrowserPerformanceMetrics } from "../browser/metrics.js";
import { evaluatePerformanceThresholds } from "../evaluation/thresholds.js";
import { compareAgainstBaseline } from "../comparison/baseline.js";

export const PERFORMANCE_AGENT_DESCRIPTOR: AgentDescriptor = Object.freeze({
  id: "agent-05-performance-testing",
  name: "AI Performance Testing Agent",
  version: "0.1.0",
  slot: 5,
  description:
    "Executes safe, bounded HTTP latency/throughput sampling (via Agent 2) and browser page-load timing (via Agent 1) with strict resource caps, SLO thresholds, bottleneck findings, and baseline comparison.",
  capabilities: Object.freeze([
    "bounded-http-latency-sampling",
    "p50-p95-p99-percentiles",
    "browser-navigation-and-resource-timing",
    "slo-threshold-assertions",
    "noise-aware-baseline-comparison",
    "evidence-based-bottleneck-findings",
    "strict-safety-budget-caps",
  ]),
});

function emptyMetrics(): PerformanceMetricsSnapshot {
  return {
    attemptedRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    timeoutCount: 0,
    errorRate: 0,
    timeoutRate: 0,
    totalBytesTransferred: 0,
    maxSingleResponseBytes: 0,
    throughputRps: null,
    latency: {
      sampleCount: 0,
      minMs: null,
      maxMs: null,
      avgMs: null,
      p50Ms: null,
      p95Ms: null,
      p99Ms: null,
      percentileNote: "No samples collected.",
    },
    budgetExhausted: false,
  };
}

function determineCaseStatus(assertions: ApiAssertionResult[], hadFatalError: boolean): ApiTestStatus {
  if (hadFatalError) return "ERROR";
  if (assertions.length === 0) return "ERROR";
  if (assertions.some((a) => a.status === "ERROR")) return "ERROR";
  if (assertions.some((a) => a.status === "FAIL")) return "FAIL";
  return "PASS";
}

function determineOverallStatus(results: PerformanceTestCaseResult[], hasRunError: boolean): ApiOverallStatus {
  if (hasRunError) return "ERROR";
  if (results.length === 0) return "ERROR";
  if (results.some((t) => t.status === "ERROR")) return "ERROR";
  if (results.some((t) => t.status === "FAIL")) return "FAIL";
  if (results.every((t) => t.status === "SKIPPED")) return "SKIPPED";
  return "PASS";
}

export async function runPerformanceTests(
  input: PerformanceTestRunInput
): Promise<PerformanceTestRunResult> {
  const runId = input.runId?.trim() || crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const options = input.options ?? {};
  const allowLoopback =
    options.allowLoopbackForLocalTesting ??
    process.env.ALLOW_LOOPBACK_FOR_LOCAL_TESTING === "true";
  const skipDnsLookup = options.skipDnsLookup === true;
  const counters = { requestsSent: 0, blockedRequests: 0 };
  const sanitizedBase = sanitizeUrl(input.targetUrl ?? "");

  const buildEarlyError = (err: unknown): PerformanceTestRunResult => ({
    runId,
    agent: PERFORMANCE_AGENT_DESCRIPTOR,
    targetService: sanitizeText(input.serviceName?.trim() || "performance-target", 120),
    sanitizedTarget: sanitizedBase,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startMs),
    overallStatus: "ERROR",
    totalTests: 0,
    passedTests: 0,
    failedTests: 0,
    skippedTests: 0,
    errorTests: 0,
    totalRequestsAttempted: 0,
    blockedRequests: counters.blockedRequests,
    tests: [],
    runError: serializeApiError(err),
  });

  // 1. Resolve hard-capped limits (rejects excessive sampleCount/concurrency/budget).
  let limits;
  try {
    limits = resolvePerformanceLimits(input.limits);
  } catch (err) {
    return buildEarlyError(err);
  }

  // 2. Validate base URL & explicit authorization before sending any traffic.
  let validatedTarget;
  try {
    validatedTarget = await validateApiTargetUrl(input.targetUrl, {
      authorization: input.authorization,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup,
      contextLabel: "performance target base URL",
    });
  } catch (err) {
    return buildEarlyError(err);
  }

  // 3. Validate test cases.
  try {
    validatePerformanceTestCases(input.testCases, limits);
  } catch (err) {
    return buildEarlyError(err);
  }

  const testResults: PerformanceTestCaseResult[] = [];
  let totalAttempted = 0;

  for (const testCase of input.testCases) {
    const caseStartedAt = new Date().toISOString();
    const caseStartMs = Date.now();
    input.hooks?.onTestStarted?.(testCase.id);

    let endpoint = sanitizeUrl(testCase.pathOrUrl);
    if (testCase.skip === true) {
      const skipped: PerformanceTestCaseResult = {
        id: testCase.id,
        name: testCase.name,
        description: testCase.description,
        profile: testCase.profile,
        endpoint,
        method: testCase.profile === "browser-page-load" ? "BROWSER_NAV" : (testCase.method ?? "GET"),
        status: "SKIPPED",
        startedAt: caseStartedAt,
        completedAt: new Date().toISOString(),
        durationMs: 0,
        metrics: emptyMetrics(),
        assertions: [],
        findings: [],
        recommendation: testCase.skipReason
          ? sanitizeText(testCase.skipReason, 200)
          : "Marked as skipped in configuration.",
      };
      testResults.push(skipped);
      input.hooks?.onTestCompleted?.(skipped);
      continue;
    }

    let metrics = emptyMetrics();
    let assertions: ApiAssertionResult[] = [];
    let findings: PerformanceTestCaseResult["findings"] = [];
    let baselineComparison = undefined;
    let fatalError: unknown = null;

    try {
      const rawUrl = buildEndpointUrl(
        validatedTarget.url.toString(),
        testCase.pathOrUrl,
        testCase.query
      );
      const validatedEndpoint = await validateApiTargetUrl(rawUrl, {
        authorization: input.authorization,
        primaryOrigin: validatedTarget.origin,
        enforceOriginScope: true,
        allowLoopbackForLocalTesting: allowLoopback,
        skipDnsLookup,
        contextLabel: `performance test "${testCase.id}" endpoint`,
      });
      endpoint = validatedEndpoint.sanitized;

      if (testCase.profile === "browser-page-load") {
        const timeoutMs = Math.min(testCase.timeoutMs ?? limits.requestTimeoutMs, limits.requestTimeoutMs);
        const browserMetrics = await collectBrowserPerformanceMetrics({
          url: validatedEndpoint.url.toString(),
          primaryOrigin: validatedTarget.origin,
          authorization: input.authorization,
          timeoutMs,
          maxResponseBytes: limits.maxResponseBytes,
          allowLoopbackForLocalTesting: allowLoopback,
          skipDnsLookup,
          headless: options.browserHeadless ?? true,
          thresholds: testCase.thresholds,
        });

        metrics = {
          attemptedRequests: 1,
          successfulRequests: 1,
          failedRequests: browserMetrics.failedResourceCount > 0 ? 1 : 0,
          timeoutCount: 0,
          errorRate: browserMetrics.failedResourceCount > 0 ? 1 : 0,
          timeoutRate: 0,
          totalBytesTransferred: browserMetrics.totalTransferBytes,
          maxSingleResponseBytes: browserMetrics.largeResources[0]?.transferBytes ?? 0,
          throughputRps: null,
          latency: {
            sampleCount: browserMetrics.navigationDurationMs !== null ? 1 : 0,
            minMs: browserMetrics.navigationDurationMs,
            maxMs: browserMetrics.navigationDurationMs,
            avgMs: browserMetrics.navigationDurationMs,
            p50Ms: browserMetrics.navigationDurationMs,
            p95Ms: null,
            p99Ms: null,
            percentileNote: "Single browser navigation; p95/p99 require >= 5 / >= 20 samples.",
          },
          browser: browserMetrics,
          budgetExhausted: false,
        };
        totalAttempted += 1;
      } else {
        const envHeaders = resolveHeaderEnvRefs(testCase.headerEnvRefs);
        const mergedHeaders = {
          ...(input.defaultHeaders ?? {}),
          ...(testCase.headers ?? {}),
          ...envHeaders,
        };

        const sampled = await runBoundedHttpSampling({
          url: validatedEndpoint.url.toString(),
          testCase,
          headers: mergedHeaders,
          primaryOrigin: validatedTarget.origin,
          authorization: input.authorization,
          limits,
          allowLoopbackForLocalTesting: allowLoopback,
          skipDnsLookup,
          userAgent: options.userAgent,
          counters,
        });

        metrics = sampled.metrics;
        totalAttempted += metrics.attemptedRequests;

        // Treat SSRF/redirect/network-level zero-success runs as fatal ERRORs.
        if (metrics.successfulRequests === 0 && sampled.firstError) {
          const code = (sampled.firstError as { code?: string })?.code ?? "";
          if (
            code === "TARGET_BLOCKED" ||
            code === "REDIRECT_BLOCKED" ||
            code === "AUTHORIZATION_REQUIRED" ||
            code === "REQUEST_TIMEOUT" ||
            code === "NETWORK_ERROR"
          ) {
            fatalError = sampled.firstError;
          }
        }
      }

      if (fatalError === null) {
        const evaluated = evaluatePerformanceThresholds({
          endpoint,
          metrics,
          thresholds: testCase.thresholds,
        });
        assertions = evaluated.assertions;
        findings = evaluated.findings;

        if (testCase.baseline) {
          baselineComparison = compareAgainstBaseline({
            baseline: testCase.baseline,
            current: metrics,
            tolerancePercent: testCase.regressionTolerancePercent ?? 15,
          });
        }
      }
    } catch (err) {
      fatalError = err;
    }

    const status = determineCaseStatus(assertions, fatalError !== null);
    const serializedError = fatalError ? serializeApiError(fatalError) : undefined;
    const topFinding = findings.find((f) => f.confidence === "confirmed") ?? findings[0];

    const result: PerformanceTestCaseResult = {
      id: testCase.id,
      name: testCase.name,
      description: testCase.description,
      profile: testCase.profile,
      endpoint,
      method: testCase.profile === "browser-page-load" ? "BROWSER_NAV" : (testCase.method ?? "GET"),
      status,
      startedAt: caseStartedAt,
      completedAt: new Date().toISOString(),
      durationMs: Math.max(0, Date.now() - caseStartMs),
      metrics,
      assertions,
      findings,
      baselineComparison,
      recommendation: topFinding?.recommendation,
      error: serializedError,
    };

    testResults.push(result);
    input.hooks?.onTestCompleted?.(result);
  }

  return {
    runId,
    agent: PERFORMANCE_AGENT_DESCRIPTOR,
    targetService: sanitizeText(input.serviceName?.trim() || validatedTarget.hostname, 120),
    sanitizedTarget: validatedTarget.sanitized,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startMs),
    overallStatus: determineOverallStatus(testResults, false),
    totalTests: testResults.length,
    passedTests: testResults.filter((t) => t.status === "PASS").length,
    failedTests: testResults.filter((t) => t.status === "FAIL").length,
    skippedTests: testResults.filter((t) => t.status === "SKIPPED").length,
    errorTests: testResults.filter((t) => t.status === "ERROR").length,
    totalRequestsAttempted: totalAttempted,
    blockedRequests: counters.blockedRequests,
    tests: testResults,
  };
}

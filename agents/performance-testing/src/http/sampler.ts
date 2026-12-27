/**
 * Bounded HTTP performance sampler reusing Agent 2's SSRF-safe `executeHttpRequestSafely`.
 * Enforces warmup, sampleCount, concurrency, maxDurationMs, and run-wide request budgets.
 */

import {
  executeHttpRequestSafely,
  type TargetAuthorization,
} from "../../../api-testing/src/index.js";
import type {
  PerformanceMetricsSnapshot,
  PerformanceTestCaseDefinition,
  ResolvedPerformanceLimits,
} from "../types.js";
import {
  computeRate,
  computeThroughputRps,
  summarizeLatencies,
} from "../metrics/calculator.js";

export async function runBoundedHttpSampling(params: {
  url: string;
  testCase: PerformanceTestCaseDefinition;
  headers: Record<string, string>;
  primaryOrigin: string;
  authorization: TargetAuthorization;
  limits: ResolvedPerformanceLimits;
  allowLoopbackForLocalTesting: boolean;
  skipDnsLookup: boolean;
  userAgent?: string;
  counters: { requestsSent: number; blockedRequests: number };
}): Promise<{
  metrics: PerformanceMetricsSnapshot;
  firstError?: unknown;
}> {
  const {
    url,
    testCase,
    headers,
    primaryOrigin,
    authorization,
    limits,
    allowLoopbackForLocalTesting,
    skipDnsLookup,
    userAgent,
    counters,
  } = params;

  const sampleCount =
    testCase.profile === "single-baseline"
      ? 1
      : Math.min(testCase.sampleCount ?? 5, limits.maxSamplesPerTest);
  const concurrency =
    testCase.profile === "bounded-concurrency"
      ? Math.min(testCase.concurrency ?? 3, limits.maxConcurrency)
      : 1;
  const warmupCount = Math.min(testCase.warmupCount ?? 0, 3);
  const timeoutMs = Math.min(testCase.timeoutMs ?? limits.requestTimeoutMs, limits.requestTimeoutMs);
  const maxDurationMs = Math.min(testCase.maxDurationMs ?? limits.maxDurationMs, limits.maxDurationMs);
  const deadline = Date.now() + maxDurationMs;

  const sendOne = async () =>
    executeHttpRequestSafely({
      url,
      method: testCase.method ?? "GET",
      headers,
      body: testCase.body,
      primaryOrigin,
      authorization,
      limits: {
        requestTimeoutMs: timeoutMs,
        maxRequestTimeoutMs: limits.requestTimeoutMs,
        maxResponseBytes: limits.maxResponseBytes,
        maxRequestsPerRun: limits.maxTotalRequestsPerRun,
        maxRedirects: limits.maxRedirects,
        maxTestCases: limits.maxTestCases,
      },
      timeoutMs,
      maxResponseBytes: limits.maxResponseBytes,
      allowLoopbackForLocalTesting,
      skipDnsLookup,
      userAgent,
      counters,
    });

  // Warmup requests (not recorded in latency distribution)
  for (let w = 0; w < warmupCount; w++) {
    if (Date.now() >= deadline || counters.requestsSent >= limits.maxTotalRequestsPerRun) {
      break;
    }
    try {
      await sendOne();
    } catch {
      // Warmup failures are ignored so actual sampling reports real behavior.
    }
  }

  const successLatencies: number[] = [];
  let attempted = 0;
  let succeeded = 0;
  let failed = 0;
  let timeoutCount = 0;
  let totalBytes = 0;
  let maxSingleBytes = 0;
  let budgetExhausted = false;
  let firstError: unknown = undefined;

  const samplingStartMs = Date.now();
  let nextIndex = 0;

  const worker = async (): Promise<void> => {
    while (true) {
      const idx = nextIndex;
      if (idx >= sampleCount) return;
      if (Date.now() >= deadline || counters.requestsSent >= limits.maxTotalRequestsPerRun) {
        budgetExhausted = true;
        return;
      }
      nextIndex += 1;
      attempted += 1;

      const reqStart = Date.now();
      try {
        const res = await sendOne();
        const elapsed = Math.max(0, Date.now() - reqStart);
        totalBytes += res.bytesRead;
        maxSingleBytes = Math.max(maxSingleBytes, res.bytesRead);

        if (res.status >= 200 && res.status < 400) {
          succeeded += 1;
          successLatencies.push(elapsed);
        } else {
          failed += 1;
        }
      } catch (err) {
        failed += 1;
        if (!firstError) firstError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const code = (err as { code?: string })?.code ?? "";
        if (code === "REQUEST_TIMEOUT" || /timeout|abort/i.test(msg)) {
          timeoutCount += 1;
        } else if (code === "TARGET_BLOCKED" || code === "REDIRECT_BLOCKED" || code === "REQUEST_LIMIT_EXCEEDED") {
          budgetExhausted = code === "REQUEST_LIMIT_EXCEEDED";
          // Stop launching more requests on SSRF/security block!
          nextIndex = sampleCount;
          return;
        }
      }
    }
  };

  const workerCount = Math.min(concurrency, sampleCount);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const totalDurationMs = Math.max(1, Date.now() - samplingStartMs);

  return {
    metrics: {
      attemptedRequests: attempted,
      successfulRequests: succeeded,
      failedRequests: failed,
      timeoutCount,
      errorRate: computeRate(failed, attempted),
      timeoutRate: computeRate(timeoutCount, attempted),
      totalBytesTransferred: totalBytes,
      maxSingleResponseBytes: maxSingleBytes,
      throughputRps: computeThroughputRps(succeeded, totalDurationMs),
      latency: summarizeLatencies(successLatencies),
      budgetExhausted,
    },
    firstError,
  };
}

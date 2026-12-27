/**
 * Deterministic threshold/SLO evaluator and evidence-based bottleneck finder.
 */

import type { ApiAssertionResult } from "../../../api-testing/src/index.js";
import type {
  PerformanceFinding,
  PerformanceMetricsSnapshot,
  PerformanceThresholds,
} from "../types.js";

export function evaluatePerformanceThresholds(params: {
  endpoint: string;
  metrics: PerformanceMetricsSnapshot;
  thresholds?: PerformanceThresholds;
}): { assertions: ApiAssertionResult[]; findings: PerformanceFinding[] } {
  const { endpoint, metrics, thresholds } = params;
  const assertions: ApiAssertionResult[] = [];
  const findings: PerformanceFinding[] = [];
  let findingSeq = 1;

  const pushCheck = (
    name: string,
    metric: string,
    measured: number | null | undefined,
    threshold: number,
    unit: PerformanceFinding["unit"],
    direction: "max" | "min",
    recommendation: string,
    severity: PerformanceFinding["severity"] = "medium"
  ): void => {
    if (measured === null || measured === undefined) {
      // Do NOT fake unavailable metrics as PASS or 0.
      assertions.push({
        name,
        status: "ERROR",
        expected: `${direction === "max" ? "<=" : ">="} ${threshold}${unit}`,
        actual: "Metric unavailable",
        explanation: `Cannot evaluate "${metric}" because no reliable measurement was available.`,
      });
      return;
    }

    const ok = direction === "max" ? measured <= threshold : measured >= threshold;
    assertions.push({
      name,
      status: ok ? "PASS" : "FAIL",
      expected: `${direction === "max" ? "<=" : ">="} ${threshold} ${unit}`,
      actual: `${measured} ${unit}`,
      explanation: ok
        ? undefined
        : `Measured ${metric} (${measured} ${unit}) breached threshold (${direction === "max" ? "<=" : ">="} ${threshold} ${unit}).`,
    });

    if (!ok) {
      findings.push({
        id: `perf-${findingSeq++}`,
        severity,
        confidence: "confirmed",
        metric,
        target: endpoint,
        measuredValue: measured,
        unit,
        threshold,
        description: `${metric} of ${measured} ${unit} violated threshold ${threshold} ${unit}.`,
        recommendation,
      });
    }
  };

  if (thresholds) {
    if (thresholds.maxAvgLatencyMs !== undefined) {
      pushCheck(
        "Average latency threshold",
        "avgLatencyMs",
        metrics.latency.avgMs,
        thresholds.maxAvgLatencyMs,
        "ms",
        "max",
        "Profile server handler latency, database queries, and caching headers.",
        "medium"
      );
    }
    if (thresholds.maxP50LatencyMs !== undefined) {
      pushCheck(
        "p50 latency threshold",
        "p50LatencyMs",
        metrics.latency.p50Ms,
        thresholds.maxP50LatencyMs,
        "ms",
        "max",
        "Inspect median execution path latency on this endpoint.",
        "medium"
      );
    }
    if (thresholds.maxP95LatencyMs !== undefined) {
      pushCheck(
        "p95 latency threshold",
        "p95LatencyMs",
        metrics.latency.p95Ms,
        thresholds.maxP95LatencyMs,
        "ms",
        "max",
        "Investigate tail-latency spikes (cold starts, lock contention, or upstream timeouts).",
        "high"
      );
    }
    if (thresholds.maxP99LatencyMs !== undefined) {
      pushCheck(
        "p99 latency threshold",
        "p99LatencyMs",
        metrics.latency.p99Ms,
        thresholds.maxP99LatencyMs,
        "ms",
        "max",
        "Check GC pauses, queue buildup, and outlier upstream dependencies.",
        "high"
      );
    }
    if (thresholds.maxErrorRate !== undefined) {
      pushCheck(
        "Error rate threshold",
        "errorRate",
        metrics.errorRate,
        thresholds.maxErrorRate,
        "ratio",
        "max",
        "Inspect 5xx logs, timeouts, and upstream error handling.",
        "high"
      );
    }
    if (thresholds.minSuccessCount !== undefined) {
      pushCheck(
        "Minimum successful requests",
        "successfulRequests",
        metrics.successfulRequests,
        thresholds.minSuccessCount,
        "count",
        "min",
        "Ensure the target stays healthy and within timeout budgets.",
        "high"
      );
    }
    if (thresholds.maxResponseBytes !== undefined) {
      pushCheck(
        "Max response payload size",
        "maxSingleResponseBytes",
        metrics.maxSingleResponseBytes,
        thresholds.maxResponseBytes,
        "bytes",
        "max",
        "Paginate payloads, enable gzip/brotli compression, or trim unused fields.",
        "medium"
      );
    }

    if (metrics.browser) {
      if (thresholds.maxDomContentLoadedMs !== undefined) {
        pushCheck(
          "DOMContentLoaded threshold",
          "domContentLoadedMs",
          metrics.browser.domContentLoadedMs,
          thresholds.maxDomContentLoadedMs,
          "ms",
          "max",
          "Defer render-blocking scripts and reduce HTML/CSS payload.",
          "medium"
        );
      }
      if (thresholds.maxLoadEventMs !== undefined) {
        pushCheck(
          "Load event threshold",
          "loadEventMs",
          metrics.browser.loadEventMs,
          thresholds.maxLoadEventMs,
          "ms",
          "max",
          "Optimize slow images, fonts, and third-party scripts.",
          "medium"
        );
      }
      if (thresholds.maxFcpMs !== undefined) {
        pushCheck(
          "FCP threshold",
          "fcpMs",
          metrics.browser.fcpMs,
          thresholds.maxFcpMs,
          "ms",
          "max",
          "Reduce TTFB and inline critical CSS.",
          "medium"
        );
      }
      if (thresholds.maxLcpMs !== undefined) {
        pushCheck(
          "LCP threshold",
          "lcpMs",
          metrics.browser.lcpMs,
          thresholds.maxLcpMs,
          "ms",
          "max",
          "Preload hero image/font and optimize largest above-the-fold element.",
          "high"
        );
      }
      if (thresholds.maxCls !== undefined) {
        pushCheck(
          "CLS threshold",
          "cls",
          metrics.browser.cls,
          thresholds.maxCls,
          "score",
          "max",
          "Set explicit width/height dimensions on images and reserve layout space.",
          "medium"
        );
      }
      if (thresholds.maxResourceCount !== undefined) {
        pushCheck(
          "Resource count threshold",
          "resourceCount",
          metrics.browser.resourceCount,
          thresholds.maxResourceCount,
          "count",
          "max",
          "Bundle or lazy-load non-critical scripts and assets.",
          "low"
        );
      }
      if (thresholds.maxFailedResources !== undefined) {
        pushCheck(
          "Failed resource threshold",
          "failedResourceCount",
          metrics.browser.failedResourceCount,
          thresholds.maxFailedResources,
          "count",
          "max",
          "Fix broken 4xx/5xx asset URLs or blocked network requests.",
          "high"
        );
      }
    }
  }

  // Informational / possible bottleneck observations from browser diagnostics
  if (metrics.browser) {
    if (metrics.browser.slowResources.length > 0) {
      const slowest = [...metrics.browser.slowResources].sort((a, b) => b.durationMs - a.durationMs)[0]!;
      findings.push({
        id: `perf-${findingSeq++}`,
        severity: "low",
        confidence: "possible",
        metric: "slowResource",
        target: slowest.url,
        measuredValue: slowest.durationMs,
        unit: "ms",
        threshold: thresholds?.slowResourceThresholdMs ?? 500,
        description: `Slow resource (${slowest.initiatorType}) took ${slowest.durationMs} ms.`,
        recommendation: "Investigate caching, compression, or CDN placement for this asset.",
      });
    }
    if (metrics.browser.duplicateResourceUrls.length > 0) {
      findings.push({
        id: `perf-${findingSeq++}`,
        severity: "low",
        confidence: "possible",
        metric: "duplicateResources",
        target: endpoint,
        measuredValue: metrics.browser.duplicateResourceUrls.length,
        unit: "count",
        threshold: 0,
        description: `Detected ${metrics.browser.duplicateResourceUrls.length} repeated resource URL(s).`,
        recommendation: "Deduplicate repeated script/stylesheet/API requests during page load.",
      });
    }
  }

  // Default baseline sanity assertion when no explicit thresholds were supplied
  if (assertions.length === 0) {
    if (metrics.browser) {
      const ok = metrics.browser.navigationDurationMs !== null && metrics.browser.failedResourceCount === 0;
      assertions.push({
        name: "Browser navigation baseline succeeded",
        status: ok ? "PASS" : "FAIL",
        expected: "Navigation completed with 0 failed resources",
        actual: `duration=${metrics.browser.navigationDurationMs ?? "n/a"}ms, failedResources=${metrics.browser.failedResourceCount}`,
        explanation: ok ? undefined : "One or more resources failed to load during page measurement.",
      });
    } else {
      const ok = metrics.attemptedRequests > 0 && metrics.failedRequests === 0;
      assertions.push({
        name: "HTTP sampling baseline succeeded",
        status: ok ? "PASS" : "FAIL",
        expected: "All attempted requests succeeded",
        actual: `${metrics.successfulRequests}/${metrics.attemptedRequests} succeeded`,
        explanation: ok ? undefined : `${metrics.failedRequests} request(s) failed during sampling.`,
      });
    }
  }

  return { assertions, findings };
}

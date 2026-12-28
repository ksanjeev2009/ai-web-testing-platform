/**
 * Deterministic, evidence-based bottleneck diagnosis engine for Agent 38.
 * Never fabricates measurements or claims private backend visibility without authorized telemetry.
 */

import type {
  AuthorizedBackendTelemetry,
  BottleneckFinding,
  PerfIntelBudget,
  PerfIntelRepetitionSample,
  PerfIntelRunResult,
} from "./types.js";

export const DEFAULT_PERF_BUDGET: Required<PerfIntelBudget> = {
  maxTtfbMs: 800,
  maxFcpMs: 1800,
  maxLcpMs: 2500,
  maxCls: 0.1,
  maxTotalLoadMs: 3500,
  maxLongTaskBlockingMs: 200,
  maxTransferBytes: 2 * 1024 * 1024,
  maxRequestCount: 80,
};

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2) : sorted[mid]!;
}

export function percentile95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[Math.max(0, idx)]!;
}

export function diagnoseBottlenecks(params: {
  targetUrl: string;
  samples: PerfIntelRepetitionSample[];
  budgets?: PerfIntelBudget;
  backendTelemetry?: AuthorizedBackendTelemetry;
}): {
  summaryMetrics: PerfIntelRunResult["summaryMetrics"];
  findings: BottleneckFinding[];
} {
  const { targetUrl, samples, backendTelemetry } = params;
  const b = { ...DEFAULT_PERF_BUDGET, ...(params.budgets ?? {}) };

  const ttfbs = samples.map((s) => s.latency.ttfbMs).filter((v): v is number => v !== null);
  const loads = samples.map((s) => s.latency.loadEventMs).filter((v): v is number => v !== null);
  const fcps = samples.map((s) => s.vitals.fcpMs).filter((v): v is number => v !== null);
  const lcps = samples.map((s) => s.vitals.lcpMs).filter((v): v is number => v !== null);
  const clss = samples.map((s) => s.vitals.cls).filter((v): v is number => v !== null);

  const summaryMetrics: PerfIntelRunResult["summaryMetrics"] = {
    medianTtfbMs: median(ttfbs),
    p95TtfbMs: percentile95(ttfbs),
    medianLoadMs: median(loads),
    p95LoadMs: percentile95(loads),
    medianFcpMs: median(fcps),
    medianLcpMs: median(lcps),
    medianCls: clss.length > 0 ? Math.round((median(clss) ?? 0) * 1000) / 1000 : null,
    maxLongTaskBlockingMs: Math.max(0, ...samples.map((s) => s.vitals.longTaskBlockingMs)),
    maxTransferBytes: Math.max(0, ...samples.map((s) => s.totalTransferBytes)),
    maxRequestCount: Math.max(0, ...samples.map((s) => s.requestCount)),
  };

  const findings: BottleneckFinding[] = [];
  const add = (f: Omit<BottleneckFinding, "id">): void => {
    findings.push({ id: `perf-intel-${findings.length + 1}`, ...f });
  };

  if (summaryMetrics.medianTtfbMs !== null && summaryMetrics.medianTtfbMs > b.maxTtfbMs) {
    add({
      category: "ttfb",
      label: backendTelemetry ? "strongly_supported_diagnosis" : "suspected_cause",
      severity: summaryMetrics.medianTtfbMs > b.maxTtfbMs * 2 ? "critical" : "high",
      confidence: backendTelemetry ? "high" : "medium",
      affectedTarget: targetUrl,
      measuredValue: summaryMetrics.medianTtfbMs,
      unit: "ms",
      budgetOrBaseline: b.maxTtfbMs,
      summary: `Median TTFB (${summaryMetrics.medianTtfbMs}ms) exceeded budget (${b.maxTtfbMs}ms).`,
      correlatedStages: ["requestToResponseMs", "ttfbMs"],
      recommendations: [
        "Profile server-side handler latency, database queries, and upstream API calls.",
        "Enable CDN/edge caching or HTTP Cache-Control for cacheable responses.",
      ],
      reproductionSteps: `Load ${targetUrl} in headless Chromium (${samples.length} rep(s)) and inspect NavigationTiming TTFB.`,
      evidenceToConfirm: backendTelemetry
        ? undefined
        : "Provide authorized server-side traces or DB query timings to pinpoint exact backend root cause.",
    });
  }

  if (summaryMetrics.medianFcpMs !== null && summaryMetrics.medianFcpMs > b.maxFcpMs) {
    add({
      category: "web_vitals",
      label: "confirmed_measurement",
      severity: "high",
      confidence: "high",
      affectedTarget: targetUrl,
      measuredValue: summaryMetrics.medianFcpMs,
      unit: "ms",
      budgetOrBaseline: b.maxFcpMs,
      summary: `Median FCP (${summaryMetrics.medianFcpMs}ms) exceeded budget (${b.maxFcpMs}ms).`,
      correlatedStages: ["ttfbMs", "renderBlocking"],
      recommendations: [
        "Defer non-critical scripts and inline critical CSS.",
        "Reduce TTFB and preload hero assets.",
      ],
      reproductionSteps: `Open ${targetUrl} and read performance.getEntriesByName("first-contentful-paint").`,
    });
  }

  if (summaryMetrics.medianLcpMs !== null && summaryMetrics.medianLcpMs > b.maxLcpMs) {
    add({
      category: "web_vitals",
      label: "confirmed_measurement",
      severity: summaryMetrics.medianLcpMs > 4000 ? "critical" : "high",
      confidence: "high",
      affectedTarget: targetUrl,
      measuredValue: summaryMetrics.medianLcpMs,
      unit: "ms",
      budgetOrBaseline: b.maxLcpMs,
      summary: `Median LCP (${summaryMetrics.medianLcpMs}ms) exceeded budget (${b.maxLcpMs}ms).`,
      correlatedStages: ["downloadMs", "rendering"],
      recommendations: [
        "Optimize largest hero image (WebP/AVIF, explicit dimensions, fetchpriority=high).",
        "Eliminate render-blocking CSS/JS ahead of LCP element.",
      ],
      reproductionSteps: `Observe Largest Contentful Paint entry on ${targetUrl}.`,
    });
  }

  if (summaryMetrics.medianCls !== null && summaryMetrics.medianCls > b.maxCls) {
    add({
      category: "web_vitals",
      label: "confirmed_measurement",
      severity: "medium",
      confidence: "high",
      affectedTarget: targetUrl,
      measuredValue: summaryMetrics.medianCls,
      unit: "score",
      budgetOrBaseline: b.maxCls,
      summary: `Median CLS (${summaryMetrics.medianCls}) exceeded budget (${b.maxCls}).`,
      correlatedStages: ["layout"],
      recommendations: [
        "Reserve explicit width/height on images, iframes, and dynamic banners.",
        "Avoid inserting content above existing elements after load.",
      ],
      reproductionSteps: `Observe layout-shift entries during page load of ${targetUrl}.`,
    });
  }

  if (summaryMetrics.maxLongTaskBlockingMs > b.maxLongTaskBlockingMs) {
    add({
      category: "main_thread",
      label: "confirmed_measurement",
      severity: summaryMetrics.maxLongTaskBlockingMs > 500 ? "high" : "medium",
      confidence: "high",
      affectedTarget: targetUrl,
      measuredValue: summaryMetrics.maxLongTaskBlockingMs,
      unit: "ms",
      budgetOrBaseline: b.maxLongTaskBlockingMs,
      summary: `Main-thread long-task blocking reached ${summaryMetrics.maxLongTaskBlockingMs}ms (budget ${b.maxLongTaskBlockingMs}ms).`,
      correlatedStages: ["jsExecution", "rendering"],
      recommendations: [
        "Code-split heavy JS bundles and break long synchronous tasks with requestIdleCallback / chunking.",
        "Audit third-party scripts executing on the main thread.",
      ],
      reproductionSteps: `Load ${targetUrl} with PerformanceObserver({ type: "longtask" }).`,
    });
  }

  const first = samples[0];
  if (first) {
    if (first.repeatedResourceUrls.length > 0) {
      add({
        category: "resources",
        label: "confirmed_measurement",
        severity: "low",
        confidence: "high",
        affectedTarget: first.repeatedResourceUrls[0]!,
        measuredValue: first.repeatedResourceUrls.length,
        unit: "count",
        summary: `Detected ${first.repeatedResourceUrls.length} repeated resource URL(s) requested multiple times on a single load.`,
        correlatedStages: ["network"],
        recommendations: ["Deduplicate identical fetches/requests or cache responses client-side."],
        reproductionSteps: `Inspect ResourceTiming entries on ${targetUrl} for duplicate URLs.`,
      });
    }
    if (first.failedResourceCount > 0) {
      add({
        category: "reliability",
        label: "confirmed_measurement",
        severity: "medium",
        confidence: "high",
        affectedTarget: targetUrl,
        measuredValue: first.failedResourceCount,
        unit: "count",
        summary: `${first.failedResourceCount} sub-resource request(s) failed during page load.`,
        correlatedStages: ["network"],
        recommendations: ["Fix broken resource URLs (404/5xx/blocked) to prevent delays and degraded UX."],
        reproductionSteps: `Check Playwright requestfailed/HTTP>=400 events on ${targetUrl}.`,
      });
    }
    if (summaryMetrics.maxTransferBytes > b.maxTransferBytes) {
      add({
        category: "resources",
        label: "confirmed_measurement",
        severity: "medium",
        confidence: "high",
        affectedTarget: targetUrl,
        measuredValue: summaryMetrics.maxTransferBytes,
        unit: "bytes",
        budgetOrBaseline: b.maxTransferBytes,
        summary: `Total transfer size (${summaryMetrics.maxTransferBytes} bytes) exceeded budget (${b.maxTransferBytes} bytes).`,
        correlatedStages: ["downloadMs"],
        recommendations: ["Enable Brotli/Gzip compression, tree-shake bundles, and lazy-load below-the-fold media."],
        reproductionSteps: `Sum transferSize across ResourceTiming entries on ${targetUrl}.`,
      });
    }
  }

  // Optional memory growth check across repeated runs
  const heaps = samples.map((s) => s.vitals.usedJsHeapBytes).filter((v): v is number => v !== null);
  if (heaps.length >= 2) {
    const growth = heaps[heaps.length - 1]! - heaps[0]!;
    if (growth > 10 * 1024 * 1024) {
      add({
        category: "memory",
        label: "suspected_cause",
        severity: "medium",
        confidence: "low",
        affectedTarget: targetUrl,
        measuredValue: growth,
        unit: "bytes",
        summary: `JS heap grew by ~${Math.round(growth / (1024 * 1024))} MB across repeated loads.`,
        correlatedStages: ["jsExecution"],
        recommendations: ["Check for unremoved event listeners, timers, or unbounded caches across navigations."],
        reproductionSteps: `Compare performance.memory.usedJSHeapSize across ${heaps.length} repetitions.`,
        evidenceToConfirm: "Capture heap snapshots before and after garbage collection to confirm a true leak.",
      });
    }
  }

  // Optional authorized backend telemetry analysis
  if (backendTelemetry) {
    if (typeof backendTelemetry.dbQueryMs === "number" && backendTelemetry.dbQueryMs > 300) {
      add({
        category: "backend_telemetry",
        label: "strongly_supported_diagnosis",
        severity: "high",
        confidence: "high",
        affectedTarget: "backend:database",
        measuredValue: backendTelemetry.dbQueryMs,
        unit: "ms",
        budgetOrBaseline: 300,
        summary: `Authorized telemetry reports ${backendTelemetry.dbQueryMs}ms spent in database queries.`,
        correlatedStages: ["ttfbMs", "dbQueryMs"],
        recommendations: ["Inspect EXPLAIN plans, add missing indexes, and batch N+1 queries."],
        reproductionSteps: "Re-check backend telemetry trace for this endpoint.",
      });
    }
    if (typeof backendTelemetry.dbQueryCount === "number" && backendTelemetry.dbQueryCount > 15) {
      add({
        category: "backend_telemetry",
        label: "strongly_supported_diagnosis",
        severity: "medium",
        confidence: "high",
        affectedTarget: "backend:database",
        measuredValue: backendTelemetry.dbQueryCount,
        unit: "count",
        budgetOrBaseline: 15,
        summary: `High DB query count (${backendTelemetry.dbQueryCount} queries) suggests possible N+1 pattern.`,
        correlatedStages: ["ttfbMs"],
        recommendations: ["Use JOINs or DataLoader batching to reduce round-trips."],
        reproductionSteps: "Inspect SQL query count in authorized telemetry.",
      });
    }
  }

  return { summaryMetrics, findings };
}

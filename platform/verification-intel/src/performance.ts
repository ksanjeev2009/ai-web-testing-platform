/**
 * Phase 4 — Performance Measurement, Approved Baselines, Regression Detection & Bottleneck Analysis.
 * Never invents unavailable server metrics or computes noisy p95/p99 from insufficient samples.
 */

import { randomUUID } from "node:crypto";
import type {
  ApprovedBaseline,
  BaselineComparisonResult,
  PerformanceSampleRecord,
  PerformanceStats,
  RegressionThresholds,
  StructuredBottleneck,
  VerificationOutcome,
} from "./types.js";

const MIN_SAMPLES_P90 = 10;
const MIN_SAMPLES_P95 = 20;
const MIN_SAMPLES_P99 = 100;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pct(sorted: number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round2(sorted[idx]!);
}

export function calculatePerformanceStats(params: {
  samples: readonly PerformanceSampleRecord[];
  totalDurationMs: number;
  workloadLabel: string;
  environment: string;
}): PerformanceStats {
  const { samples, totalDurationMs, workloadLabel, environment } = params;
  const n = samples.length;
  const percentileNotes: string[] = [];
  const unavailableMetrics: string[] = ["serverCpuPercent", "serverMemoryMb"];

  if (n === 0) {
    return {
      source: "client_observed",
      workloadLabel,
      environment,
      sampleCount: 0,
      durationMs: Math.max(0, totalDurationMs),
      successCount: 0,
      errorCount: 0,
      timeoutCount: 0,
      errorRate: 0,
      timeoutRate: 0,
      throughputRps: null,
      meanMs: null,
      medianMs: null,
      p90Ms: null,
      p95Ms: null,
      p99Ms: null,
      varianceMs2: null,
      avgPayloadBytes: null,
      serverCpuPercent: null,
      serverMemoryMb: null,
      avgServerProcessingMs: null,
      avgDbQueryMs: null,
      percentileNotes: ["No samples recorded; latency metrics unavailable."],
      unavailableMetrics: [...unavailableMetrics, "avgServerProcessingMs", "avgDbQueryMs"],
    };
  }

  const durations = samples.map((s) => s.durationMs).filter((d) => Number.isFinite(d) && d >= 0).sort((a, b) => a - b);
  const timeoutCount = samples.filter((s) => s.timedOut === true).length;
  const errorCount = samples.filter((s) => s.timedOut === true || s.statusCode >= 400 || s.statusCode === 0).length;
  const successCount = n - errorCount;

  const meanMs = durations.length > 0 ? round2(durations.reduce((a, b) => a + b, 0) / durations.length) : null;
  const medianMs = durations.length > 0 ? pct(durations, 50) : null;
  const p90Ms = durations.length >= MIN_SAMPLES_P90 ? pct(durations, 90) : null;
  const p95Ms = durations.length >= MIN_SAMPLES_P95 ? pct(durations, 95) : null;
  const p99Ms = durations.length >= MIN_SAMPLES_P99 ? pct(durations, 99) : null;

  if (durations.length < MIN_SAMPLES_P90) percentileNotes.push(`p90 requires >=${MIN_SAMPLES_P90} samples (got ${durations.length}).`);
  if (durations.length < MIN_SAMPLES_P95) percentileNotes.push(`p95 requires >=${MIN_SAMPLES_P95} samples (got ${durations.length}).`);
  if (durations.length < MIN_SAMPLES_P99) percentileNotes.push(`p99 requires >=${MIN_SAMPLES_P99} samples (got ${durations.length}).`);

  const varianceMs2 =
    meanMs !== null && durations.length > 1
      ? round2(durations.reduce((sum, d) => sum + (d - meanMs) ** 2, 0) / (durations.length - 1))
      : null;

  const payloads = samples.map((s) => s.payloadBytes).filter((b): b is number => typeof b === "number" && b >= 0);
  const avgPayloadBytes = payloads.length > 0 ? Math.round(payloads.reduce((a, b) => a + b, 0) / payloads.length) : null;

  const srvMs = samples.map((s) => s.serverProcessingMs).filter((v): v is number => typeof v === "number" && v >= 0);
  const dbMs = samples.map((s) => s.dbQueryMs).filter((v): v is number => typeof v === "number" && v >= 0);
  if (srvMs.length === 0) unavailableMetrics.push("avgServerProcessingMs");
  if (dbMs.length === 0) unavailableMetrics.push("avgDbQueryMs");

  return {
    source: srvMs.length > 0 || dbMs.length > 0 ? "hybrid_client_and_authorized_server" : "client_observed",
    workloadLabel,
    environment,
    sampleCount: n,
    durationMs: Math.max(0, totalDurationMs),
    successCount,
    errorCount,
    timeoutCount,
    errorRate: round2(errorCount / n),
    timeoutRate: round2(timeoutCount / n),
    throughputRps: totalDurationMs > 0 ? round2((n / totalDurationMs) * 1000) : null,
    meanMs,
    medianMs,
    p90Ms,
    p95Ms,
    p99Ms,
    varianceMs2,
    avgPayloadBytes,
    serverCpuPercent: null,
    serverMemoryMb: null,
    avgServerProcessingMs: srvMs.length > 0 ? round2(srvMs.reduce((a, b) => a + b, 0) / srvMs.length) : null,
    avgDbQueryMs: dbMs.length > 0 ? round2(dbMs.reduce((a, b) => a + b, 0) / dbMs.length) : null,
    percentileNotes,
    unavailableMetrics,
  };
}

/**
 * Controlled Baseline Registry — ONLY accepts explicitly approved "verified_pass" runs.
 * Never silently replaces trusted baselines with failed or unverified runs.
 */
export class BaselineRegistry {
  private readonly baselines = new Map<string, ApprovedBaseline>();

  approve(params: {
    tenantId: string;
    projectId: string;
    appVersion: string;
    approvedBy: string;
    sourceRunId: string;
    verificationOutcome: VerificationOutcome;
    stats: PerformanceStats;
  }): ApprovedBaseline {
    if (params.verificationOutcome !== "verified_pass") {
      throw new Error(`BASELINE_REJECTED: Only "verified_pass" runs can become approved baselines (got "${params.verificationOutcome}").`);
    }
    if (params.stats.sampleCount < 1) {
      throw new Error("BASELINE_REJECTED: Baseline requires sampleCount >= 1.");
    }
    const key = `${params.tenantId}::${params.projectId}::${params.stats.workloadLabel}`;
    const baseline: ApprovedBaseline = {
      id: randomUUID(),
      tenantId: params.tenantId,
      projectId: params.projectId,
      appVersion: params.appVersion,
      workloadLabel: params.stats.workloadLabel,
      environment: params.stats.environment,
      approvedBy: params.approvedBy,
      approvedAt: new Date().toISOString(),
      sourceRunId: params.sourceRunId,
      stats: params.stats,
    };
    this.baselines.set(key, baseline);
    return baseline;
  }

  listForTenant(tenantId: string): ApprovedBaseline[] {
    return Array.from(this.baselines.values()).filter((b) => b.tenantId === tenantId);
  }

  getForProjectWorkload(tenantId: string, projectId: string, workloadLabel: string): ApprovedBaseline | undefined {
    return this.baselines.get(`${tenantId}::${projectId}::${workloadLabel}`);
  }
}

export function compareAgainstApprovedBaseline(
  baseline: ApprovedBaseline,
  currentStats: PerformanceStats,
  currentAppVersion: string,
  thresholds?: RegressionThresholds
): BaselineComparisonResult {
  const maxLatRatio = thresholds?.maxLatencyRegressionRatio ?? 0.15;
  const minLatDelta = thresholds?.minLatencyDeltaMs ?? 20;
  const maxErrInc = thresholds?.maxErrorRateIncrease ?? 0.02;
  const maxTputDrop = thresholds?.maxThroughputDropRatio ?? 0.15;

  const incompatibilityReasons: string[] = [];
  if (baseline.stats.workloadLabel !== currentStats.workloadLabel) {
    incompatibilityReasons.push(`Workload mismatch: baseline="${baseline.stats.workloadLabel}" vs current="${currentStats.workloadLabel}".`);
  }
  if (baseline.stats.environment !== currentStats.environment) {
    incompatibilityReasons.push(`Environment mismatch: baseline="${baseline.stats.environment}" vs current="${currentStats.environment}".`);
  }
  if (baseline.stats.source !== currentStats.source) {
    incompatibilityReasons.push(`Measurement source mismatch: baseline="${baseline.stats.source}" vs current="${currentStats.source}".`);
  }

  const compatible = incompatibilityReasons.length === 0;
  const latencyDeltaMs =
    baseline.stats.medianMs !== null && currentStats.medianMs !== null
      ? round2(currentStats.medianMs - baseline.stats.medianMs)
      : null;
  const latencyChangeRatio =
    baseline.stats.medianMs && latencyDeltaMs !== null ? round2(latencyDeltaMs / baseline.stats.medianMs) : null;
  const p95DeltaMs =
    baseline.stats.p95Ms !== null && currentStats.p95Ms !== null
      ? round2(currentStats.p95Ms - baseline.stats.p95Ms)
      : null;
  const errorRateDelta = round2(currentStats.errorRate - baseline.stats.errorRate);
  const throughputChangeRatio =
    baseline.stats.throughputRps && currentStats.throughputRps !== null
      ? round2((currentStats.throughputRps - baseline.stats.throughputRps) / baseline.stats.throughputRps)
      : null;

  const findings: string[] = [];
  let regressed = false;
  let improved = false;

  if (compatible) {
    if (latencyDeltaMs !== null && latencyChangeRatio !== null && latencyDeltaMs >= minLatDelta && latencyChangeRatio >= maxLatRatio) {
      regressed = true;
      findings.push(`Median latency regressed by +${latencyDeltaMs}ms (+${Math.round(latencyChangeRatio * 100)}%).`);
    } else if (latencyDeltaMs !== null && latencyChangeRatio !== null && latencyDeltaMs <= -minLatDelta && latencyChangeRatio <= -maxLatRatio) {
      improved = true;
      findings.push(`Median latency improved by ${latencyDeltaMs}ms (${Math.round(latencyChangeRatio * 100)}%).`);
    }
    if (errorRateDelta >= maxErrInc) {
      regressed = true;
      findings.push(`Error rate regressed by +${Math.round(errorRateDelta * 100)} percentage points.`);
    }
    if (throughputChangeRatio !== null && throughputChangeRatio <= -maxTputDrop) {
      regressed = true;
      findings.push(`Throughput dropped by ${Math.round(throughputChangeRatio * 100)}%.`);
    }
  } else {
    findings.push("Comparison flagged incompatible; regression verdict withheld.");
  }

  return {
    baselineId: baseline.id,
    baselineAppVersion: baseline.appVersion,
    currentAppVersion,
    compatible,
    incompatibilityReasons,
    method: "sample_matched_percentile_and_rate_diff",
    baselineSampleCount: baseline.stats.sampleCount,
    currentSampleCount: currentStats.sampleCount,
    latencyDeltaMs,
    latencyChangeRatio,
    p95DeltaMs,
    errorRateDelta,
    throughputChangeRatio,
    regressed,
    improved: !regressed && improved,
    findings,
  };
}

export function detectStructuredBottlenecks(params: {
  samples: readonly PerformanceSampleRecord[];
  stats: PerformanceStats;
  comparison?: BaselineComparisonResult;
}): StructuredBottleneck[] {
  const { samples, stats, comparison } = params;
  const out: StructuredBottleneck[] = [];
  const push = (b: Omit<StructuredBottleneck, "id">): void => {
    out.push({ id: `bn-${out.length + 1}`, ...b });
  };

  if (stats.medianMs !== null && stats.medianMs > 500) {
    const hasServer = stats.avgServerProcessingMs !== null;
    push({
      category: "slow_endpoint",
      certainty: hasServer ? "confirmed" : "suspected",
      severity: stats.medianMs > 1500 ? "critical" : "high",
      symptom: `Median response time (${stats.medianMs}ms) exceeds 500ms target.`,
      supportingMeasurements: { medianMs: stats.medianMs, p95Ms: stats.p95Ms, sampleCount: stats.sampleCount, avgServerProcessingMs: stats.avgServerProcessingMs },
      logsOrTraces: hasServer ? ["Authorized server processing telemetry present."] : ["Client-observed timings only; no backend trace attached."],
      confidenceAndLimitations: hasServer ? "High confidence (client + server telemetry)." : "Medium confidence: client latency includes network transit; backend cause is NOT proven.",
      likelyComponent: hasServer ? "Backend handler / upstream dependency" : "Endpoint or network path (unconfirmed)",
      recommendedDiagnostic: "Collect server-side request traces and inspect DB query timings.",
      suggestedRemediation: "Add response caching, optimize slow handler logic, or reduce upstream round-trips.",
      verificationMethod: "Re-run the same workload after fix and compare median/p95 against approved baseline.",
    });
  }

  if (stats.avgDbQueryMs !== null && stats.avgDbQueryMs > 250) {
    push({
      category: "db_query_latency",
      certainty: "confirmed",
      severity: "high",
      symptom: `Authorized DB telemetry averages ${stats.avgDbQueryMs}ms per request.`,
      supportingMeasurements: { avgDbQueryMs: stats.avgDbQueryMs, sampleCount: stats.sampleCount },
      logsOrTraces: ["Authorized backend telemetry dbQueryMs field."],
      confidenceAndLimitations: "High confidence based on explicit server-reported DB timings.",
      likelyComponent: "Database query / missing index",
      recommendedDiagnostic: "Run EXPLAIN (ANALYZE, BUFFERS) on top slow queries.",
      suggestedRemediation: "Add targeted indexes, eliminate N+1 queries, or cache hot reads.",
      verificationMethod: "Confirm avgDbQueryMs drops below 150ms on identical workload.",
    });
  }

  if (stats.timeoutRate > 0.02 || samples.some((s) => (s.retryCount ?? 0) > 1)) {
    push({
      category: "timeouts_and_retries",
      certainty: "confirmed",
      severity: stats.timeoutRate > 0.1 ? "critical" : "high",
      symptom: `Timeout rate reached ${Math.round(stats.timeoutRate * 100)}% with possible retry amplification.`,
      supportingMeasurements: { timeoutCount: stats.timeoutCount, timeoutRate: stats.timeoutRate, sampleCount: stats.sampleCount },
      logsOrTraces: ["Timeout/retry flags recorded in sample records."],
      confidenceAndLimitations: "High confidence for timeout rate; root cause behind timeouts requires backend/network logs.",
      likelyComponent: "Upstream service saturation or overly tight client timeout",
      recommendedDiagnostic: "Correlate timeout timestamps with server saturation/queue metrics.",
      suggestedRemediation: "Add exponential backoff with jitter, circuit breaker, and idempotency keys.",
      verificationMethod: "Re-run workload and confirm timeoutRate === 0.",
    });
  }

  if (stats.varianceMs2 !== null && stats.meanMs !== null && stats.meanMs > 0 && Math.sqrt(stats.varianceMs2) / stats.meanMs > 0.6) {
    push({
      category: "high_variance",
      certainty: "suspected",
      severity: "medium",
      symptom: `High response-time variance (stddev ~${Math.round(Math.sqrt(stats.varianceMs2))}ms vs mean ${stats.meanMs}ms).`,
      supportingMeasurements: { meanMs: stats.meanMs, stddevMs: round2(Math.sqrt(stats.varianceMs2)), sampleCount: stats.sampleCount },
      logsOrTraces: ["Derived from sample duration distribution."],
      confidenceAndLimitations: "Suspected instability (cold starts, GC pauses, or contention); needs server traces to confirm.",
      likelyComponent: "Runtime GC / connection pool / shared infra contention",
      recommendedDiagnostic: "Capture CPU/GC profiles and correlate slow outliers.",
      suggestedRemediation: "Warm connection pools, stabilize memory allocations, and isolate noisy background jobs.",
      verificationMethod: "Confirm stddev/mean ratio drops below 0.4 across >=20 samples.",
    });
  }

  if (stats.avgPayloadBytes !== null && stats.avgPayloadBytes > 512 * 1024) {
    push({
      category: "payload_size",
      certainty: "confirmed",
      severity: "medium",
      symptom: `Average payload (${Math.round(stats.avgPayloadBytes / 1024)} KB) exceeds 512 KB budget.`,
      supportingMeasurements: { avgPayloadBytes: stats.avgPayloadBytes },
      logsOrTraces: ["Measured response transfer size."],
      confidenceAndLimitations: "High confidence on measured byte count.",
      likelyComponent: "Unpaginated JSON response or uncompressed assets",
      recommendedDiagnostic: "Inspect top largest responses and Content-Encoding headers.",
      suggestedRemediation: "Enable Brotli/Gzip compression and paginate large list responses.",
      verificationMethod: "Re-run and verify avgPayloadBytes <= 512 KB.",
    });
  }

  if (comparison?.compatible && comparison.regressed) {
    push({
      category: "regression",
      certainty: "confirmed",
      severity: "high",
      symptom: `Performance regression detected vs approved baseline (${comparison.baselineAppVersion} -> ${comparison.currentAppVersion}).`,
      supportingMeasurements: { latencyDeltaMs: comparison.latencyDeltaMs, errorRateDelta: comparison.errorRateDelta, throughputChangeRatio: comparison.throughputChangeRatio },
      logsOrTraces: comparison.findings,
      confidenceAndLimitations: "High confidence under matched workload & environment.",
      likelyComponent: "Changes introduced between baseline and current version",
      recommendedDiagnostic: "Bisect commits between baselineAppVersion and currentAppVersion.",
      suggestedRemediation: "Revert or optimize the regressing change before promoting release.",
      verificationMethod: "Re-run matched workload and confirm regressed === false.",
    });
  }

  return out;
}

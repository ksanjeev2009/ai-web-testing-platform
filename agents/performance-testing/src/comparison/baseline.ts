/**
 * Deterministic baseline-vs-current performance comparison engine.
 * Accounts for measurement noise tolerance and minimum reliable sample size.
 */

import type {
  BaselineComparisonReport,
  BaselineMetricDelta,
  PerformanceBaselineSnapshot,
  PerformanceMetricsSnapshot,
} from "../types.js";
import { round2 } from "../metrics/calculator.js";

export function compareAgainstBaseline(params: {
  baseline: PerformanceBaselineSnapshot;
  current: PerformanceMetricsSnapshot;
  tolerancePercent?: number;
  minReliableSamples?: number;
}): BaselineComparisonReport {
  const tolerancePercent = params.tolerancePercent ?? 15;
  const minReliableSamples = params.minReliableSamples ?? 5;
  const deltas: BaselineMetricDelta[] = [];

  const reliableSamples =
    params.current.latency.sampleCount >= minReliableSamples &&
    (params.baseline.sampleCount === undefined || params.baseline.sampleCount >= minReliableSamples);

  const pushMetric = (
    metric: string,
    unit: "ms" | "ratio",
    baseVal: number | null | undefined,
    currVal: number | null | undefined,
    forceReliable = reliableSamples
  ): void => {
    if (baseVal === undefined || baseVal === null || currVal === undefined || currVal === null) {
      return;
    }
    const delta = round2(currVal - baseVal);
    const percentChange = baseVal > 0 ? round2(((currVal - baseVal) / baseVal) * 100) : null;

    let verdict: BaselineMetricDelta["verdict"];
    if (!forceReliable) {
      verdict = "insufficient-samples";
    } else if (unit === "ratio") {
      // Error/timeout rate regression threshold: >= +0.05 absolute increase
      if (delta >= 0.05) verdict = "regression";
      else if (delta <= -0.05) verdict = "improvement";
      else verdict = "within-noise";
    } else {
      if (percentChange !== null) {
        if (percentChange > tolerancePercent && delta >= 5) verdict = "regression";
        else if (percentChange < -tolerancePercent && Math.abs(delta) >= 5) verdict = "improvement";
        else verdict = "within-noise";
      } else {
        verdict = delta > 20 ? "regression" : "within-noise";
      }
    }

    deltas.push({
      metric,
      unit,
      baseline: round2(baseVal),
      current: round2(currVal),
      delta,
      percentChange,
      verdict,
    });
  };

  pushMetric("avgLatencyMs", "ms", params.baseline.avgLatencyMs, params.current.latency.avgMs);
  pushMetric("p95LatencyMs", "ms", params.baseline.p95LatencyMs, params.current.latency.p95Ms);
  pushMetric("errorRate", "ratio", params.baseline.errorRate, params.current.errorRate);
  pushMetric("timeoutRate", "ratio", params.baseline.timeoutRate, params.current.timeoutRate);
  // Browser single-run timings compare directly if explicitly present.
  pushMetric(
    "loadEventMs",
    "ms",
    params.baseline.loadEventMs,
    params.current.browser?.loadEventMs,
    true
  );
  pushMetric("lcpMs", "ms", params.baseline.lcpMs, params.current.browser?.lcpMs, true);

  const regressions = deltas.filter((d) => d.verdict === "regression");
  const insufficient = deltas.filter((d) => d.verdict === "insufficient-samples");

  let summary: string;
  if (deltas.length === 0) {
    summary = "No overlapping baseline metrics available for comparison.";
  } else if (regressions.length > 0) {
    summary = `Detected ${regressions.length} performance regression(s): ${regressions
      .map(
        (r) =>
          `${r.metric} (${r.baseline}${r.unit} -> ${r.current}${r.unit}${
            r.percentChange !== null ? `, ${r.percentChange > 0 ? "+" : ""}${r.percentChange}%` : ""
          })`
      )
      .join(", ")}.`;
  } else if (insufficient.length === deltas.length) {
    summary = `Sample size is below reliability threshold (${minReliableSamples}); cannot conclude regression or improvement.`;
  } else {
    summary = `No significant regressions beyond ${tolerancePercent}% noise tolerance across ${deltas.length} compared metric(s).`;
  }

  return {
    tolerancePercent,
    minReliableSamples,
    hasRegression: regressions.length > 0,
    summary,
    deltas,
  };
}

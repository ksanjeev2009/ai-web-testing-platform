/**
 * Baseline comparison & regression detection for Agent 38.
 * Warns on incompatible viewport/cache settings and ignores insignificant noise.
 */

import type { BaselineComparisonSummary, PerfIntelRunResult } from "./types.js";

function significantDelta(curr: number | null, base: number | null): { delta: number | null; regressed: boolean; improved: boolean } {
  if (curr === null || base === null) return { delta: null, regressed: false, improved: false };
  const delta = Math.round(curr - base);
  const absOk = Math.abs(delta) >= 25;
  const pctOk = base > 0 ? Math.abs(delta) / base >= 0.05 : absOk;
  return {
    delta,
    regressed: delta > 0 && absOk && pctOk,
    improved: delta < 0 && absOk && pctOk,
  };
}

export function comparePerfIntelRuns(
  current: Pick<PerfIntelRunResult, "environment" | "summaryMetrics">,
  baseline: PerfIntelRunResult
): BaselineComparisonSummary {
  const warnings: string[] = [];
  if (current.environment.cacheMode !== baseline.environment.cacheMode) {
    warnings.push(`Cache mode mismatch: baseline=${baseline.environment.cacheMode} vs current=${current.environment.cacheMode}.`);
  }
  if (
    current.environment.viewport.width !== baseline.environment.viewport.width ||
    current.environment.viewport.height !== baseline.environment.viewport.height
  ) {
    warnings.push(
      `Viewport mismatch: baseline=${baseline.environment.viewport.width}x${baseline.environment.viewport.height} vs current=${current.environment.viewport.width}x${current.environment.viewport.height}.`
    );
  }

  if (warnings.length > 0) {
    return {
      baselineRunId: baseline.runId,
      compatibleSettings: false,
      incompatibilityWarnings: warnings,
      ttfbDeltaMs: null,
      loadDeltaMs: null,
      lcpDeltaMs: null,
      verdict: "incompatible",
      note: "Runs were captured under different settings; comparison skipped to avoid misleading regression claims.",
    };
  }

  const ttfb = significantDelta(current.summaryMetrics.medianTtfbMs, baseline.summaryMetrics.medianTtfbMs);
  const load = significantDelta(current.summaryMetrics.medianLoadMs, baseline.summaryMetrics.medianLoadMs);
  const lcp = significantDelta(current.summaryMetrics.medianLcpMs, baseline.summaryMetrics.medianLcpMs);

  const anyRegressed = ttfb.regressed || load.regressed || lcp.regressed;
  const anyImproved = ttfb.improved || load.improved || lcp.improved;
  const verdict = anyRegressed ? "regressed" : anyImproved ? "improved" : "no_significant_change";

  return {
    baselineRunId: baseline.runId,
    compatibleSettings: true,
    incompatibilityWarnings: [],
    ttfbDeltaMs: ttfb.delta,
    loadDeltaMs: load.delta,
    lcpDeltaMs: lcp.delta,
    verdict,
    note:
      verdict === "no_significant_change"
        ? "All deltas fell within noise tolerance (<25ms or <5%)."
        : `Significant ${verdict} detected against baseline ${baseline.runId}.`,
  };
}

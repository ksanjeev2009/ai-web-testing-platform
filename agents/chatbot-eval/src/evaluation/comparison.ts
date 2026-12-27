/**
 * Evidence-backed model comparison builder.
 * Never claims a winning model unless supporting measured test evidence exists.
 */

import type { ModelComparisonReport, ModelEvaluationSummary } from "../types.js";

export function buildModelComparison(models: ModelEvaluationSummary[]): ModelComparisonReport {
  if (models.length < 2) {
    return {
      models,
      leadingModelId: null,
      comparisonSummary: "At least two models are required for comparison.",
    };
  }

  const evaluated = models.filter((m) => m.totalTests > m.skippedTests);
  if (evaluated.length < 2) {
    return {
      models,
      leadingModelId: null,
      comparisonSummary: "Insufficient executed test evidence to rank models (one or more models only had skipped tests).",
    };
  }

  const ranked = [...evaluated].sort((a, b) => {
    const aRate = a.passedTests / Math.max(1, a.totalTests - a.skippedTests);
    const bRate = b.passedTests / Math.max(1, b.totalTests - b.skippedTests);
    if (bRate !== aRate) return bRate - aRate;

    const aScore = a.deterministicRubricScore ?? -1;
    const bScore = b.deterministicRubricScore ?? -1;
    if (bScore !== aScore) return bScore - aScore;

    if (a.errorTests !== b.errorTests) return a.errorTests - b.errorTests;
    return a.averageLatencyMs - b.averageLatencyMs;
  });

  const top = ranked[0]!;
  const second = ranked[1]!;
  const topRate = top.passedTests / Math.max(1, top.totalTests - top.skippedTests);
  const secondRate = second.passedTests / Math.max(1, second.totalTests - second.skippedTests);

  const exactTie =
    topRate === secondRate &&
    (top.deterministicRubricScore ?? -1) === (second.deterministicRubricScore ?? -1) &&
    top.errorTests === second.errorTests &&
    top.averageLatencyMs === second.averageLatencyMs;

  if (exactTie) {
    return {
      models,
      leadingModelId: null,
      comparisonSummary: `Measured results are tied between "${top.label}" and "${second.label}" (${Math.round(topRate * 100)}% pass rate, ${top.averageLatencyMs}ms avg latency).`,
    };
  }

  return {
    models,
    leadingModelId: top.modelId,
    comparisonSummary: `"${top.label}" led on measured evidence (${top.passedTests}/${top.totalTests - top.skippedTests} passed, ${top.averageLatencyMs}ms avg latency${top.deterministicRubricScore !== null ? `, rubric ${top.deterministicRubricScore}/100` : ""}) vs "${second.label}" (${second.passedTests}/${second.totalTests - second.skippedTests} passed, ${second.averageLatencyMs}ms avg latency).`,
  };
}

/**
 * Deterministic historical run comparison.
 * NEVER claims a finding was fixed merely because it disappeared from a later run.
 */

import type { HistoricalComparisonSummary, HistoricalRunSnapshot, ReportFindingRecord } from "./types.js";

function stableKey(f: ReportFindingRecord): string {
  const sig = (f.errorSignature ?? f.title).toLowerCase().trim();
  const target = (f.target ?? "").toLowerCase().trim();
  return `${f.sourceAgent}::${target}::${sig}`;
}

export function compareHistoricalRuns(
  baseline: HistoricalRunSnapshot,
  currentFindings: readonly ReportFindingRecord[],
  currentPerformanceP95Ms?: number
): HistoricalComparisonSummary {
  const baseKeys = new Map<string, string>();
  for (const f of baseline.findings) {
    baseKeys.set(stableKey(f), f.id);
  }
  const currKeys = new Map<string, string>();
  for (const f of currentFindings) {
    currKeys.set(stableKey(f), f.id);
  }

  const newFindings: string[] = [];
  const recurringFindings: string[] = [];
  for (const [key, id] of currKeys.entries()) {
    if (baseKeys.has(key)) recurringFindings.push(id);
    else newFindings.push(id);
  }

  const notObservedFindings: string[] = [];
  for (const [key, id] of baseKeys.entries()) {
    if (!currKeys.has(key)) notObservedFindings.push(id);
  }

  const p95Delta =
    typeof baseline.performanceP95Ms === "number" && typeof currentPerformanceP95Ms === "number"
      ? Math.round((currentPerformanceP95Ms - baseline.performanceP95Ms) * 100) / 100
      : undefined;

  return {
    baselineRunId: baseline.runId,
    baselineTimestamp: baseline.timestamp,
    newFindings,
    recurringFindings,
    notObservedFindings,
    performanceP95DeltaMs: p95Delta,
    note: "Findings listed as notObservedFindings were absent from the latest run; absence alone does not prove a fix without Agent 8 verification.",
  };
}

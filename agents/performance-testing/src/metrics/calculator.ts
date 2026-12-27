/**
 * Pure deterministic latency, percentile, throughput, and rate calculations.
 * Refuses to report misleading p95/p99 values when sample sizes are too small.
 */

import type { LatencySummary } from "../types.js";

export const MIN_SAMPLES_FOR_P95 = 5;
export const MIN_SAMPLES_FOR_P99 = 20;

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computePercentile(sortedAscending: number[], percentile: number): number {
  if (sortedAscending.length === 0) return 0;
  const rank = Math.ceil((percentile / 100) * sortedAscending.length);
  const index = Math.min(sortedAscending.length - 1, Math.max(0, rank - 1));
  return round2(sortedAscending[index]!);
}

export function summarizeLatencies(samplesMs: number[]): LatencySummary {
  const valid = samplesMs.filter((n) => Number.isFinite(n) && n >= 0);
  if (valid.length === 0) {
    return {
      sampleCount: 0,
      minMs: null,
      maxMs: null,
      avgMs: null,
      p50Ms: null,
      p95Ms: null,
      p99Ms: null,
      percentileNote: "No successful latency samples collected.",
    };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, n) => acc + n, 0);
  const hasP95 = sorted.length >= MIN_SAMPLES_FOR_P95;
  const hasP99 = sorted.length >= MIN_SAMPLES_FOR_P99;

  const notes: string[] = [];
  if (!hasP95) {
    notes.push(`p95 omitted (requires >= ${MIN_SAMPLES_FOR_P95} samples, got ${sorted.length}).`);
  }
  if (!hasP99) {
    notes.push(`p99 omitted (requires >= ${MIN_SAMPLES_FOR_P99} samples, got ${sorted.length}).`);
  }

  return {
    sampleCount: sorted.length,
    minMs: round2(sorted[0]!),
    maxMs: round2(sorted[sorted.length - 1]!),
    avgMs: round2(sum / sorted.length),
    p50Ms: computePercentile(sorted, 50),
    p95Ms: hasP95 ? computePercentile(sorted, 95) : null,
    p99Ms: hasP99 ? computePercentile(sorted, 99) : null,
    percentileNote: notes.length > 0 ? notes.join(" ") : undefined,
  };
}

export function computeThroughputRps(successfulCount: number, totalDurationMs: number): number | null {
  if (successfulCount < 2 || !Number.isFinite(totalDurationMs) || totalDurationMs <= 0) {
    return null;
  }
  return round2(successfulCount / (totalDurationMs / 1000));
}

export function computeRate(part: number, total: number): number {
  if (total <= 0) return 0;
  return round2(part / total);
}

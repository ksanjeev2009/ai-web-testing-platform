/**
 * Automated verification of Phase 6 Controlled Benchmark Suite & zero-denominator formulas.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeBenchmarkMetrics, runControlledBenchmarkSuite } from "../benchmarks/src/index.js";

describe("Phase 6 — Controlled Benchmark Suite", () => {
  it("handles zero-denominator metrics cleanly without NaN or Infinity", () => {
    const empty = computeBenchmarkMetrics([], 0);
    assert.equal(empty.precision, null);
    assert.equal(empty.recall, null);
    assert.equal(empty.specificity, null);
    assert.equal(empty.accuracy, null);
    assert.equal(empty.evidenceCompleteness, null);
  });

  it("executes real controlled fixtures and achieves accurate TP/TN/inconclusive classifications", async () => {
    const report = await runControlledBenchmarkSuite();
    assert.equal(report.cases.length, 7);
    assert.equal(report.metrics.truePositives, 4, JSON.stringify(report.cases));
    assert.equal(report.metrics.trueNegatives, 2, JSON.stringify(report.cases));
    assert.equal(report.metrics.falsePositives, 0);
    assert.equal(report.metrics.falseNegatives, 0);
    assert.equal(report.metrics.inconclusiveExpectedCount, 1);
    assert.equal(report.metrics.precision, 1);
    assert.equal(report.metrics.recall, 1);
    assert.equal(report.metrics.specificity, 1);
    assert.equal(report.metrics.accuracy, 1);
    assert.equal(report.metrics.evidenceCompleteness, 1);
  });
});

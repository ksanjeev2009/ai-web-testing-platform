/**
 * Observability, Reliability and Regression Intelligence Agent.
 * Analyzes real historical test runs for flaky tests, failure recurrence, duration trends,
 * and timeout rates — honestly reports `insufficient_data` when sample count is too low.
 * Does NOT replace Agent 10 (Master Orchestrator).
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface HistoricalTestRunPoint {
  runId: string;
  commitSha?: string;
  timestamp: string;
  durationMs: number;
  status: "PASS" | "FAIL" | "ERROR";
  timedOut?: boolean;
  retries?: number;
  failedTestIds?: string[];
}

export interface ObservabilityInput {
  authorization: TargetAuthorization;
  runs: HistoricalTestRunPoint[];
}

export interface ObservabilityResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  insufficientData: boolean;
  totalRuns: number;
  failureRatePct: number;
  timeoutRatePct: number;
  avgDurationMs: number;
  flakyTestIds: string[];
  recurringTestIds: string[];
  durationRegressionDetected: boolean;
  hypothesisNote: string;
  runError?: ApiSerializedError;
}

export const OBSERVABILITY_INTELLIGENCE_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-observability-intelligence",
  name: "Observability, Reliability and Regression Intelligence Agent",
  version: "0.1.0",
  slot: 37,
  description: "Computes flaky-test candidates, failure/timeout rates, recurring failures, and duration trend regressions from run history.",
  capabilities: ["flaky-test-detection", "duration-regression-check", "insufficient-data-guard"],
};

export class ObservabilityIntelligenceAgent implements SpecialistAgent<ObservabilityInput, ObservabilityResult> {
  readonly descriptor = OBSERVABILITY_INTELLIGENCE_DESCRIPTOR;

  async run(input: ObservabilityInput): Promise<ObservabilityResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        insufficientData: true,
        totalRuns: 0,
        failureRatePct: 0,
        timeoutRatePct: 0,
        avgDurationMs: 0,
        flakyTestIds: [],
        recurringTestIds: [],
        durationRegressionDetected: false,
        hypothesisNote: "Authorization required.",
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const runs = input.runs ?? [];
    if (runs.length < 3) {
      return {
        agent: this.descriptor,
        overallStatus: "SKIPPED",
        insufficientData: true,
        totalRuns: runs.length,
        failureRatePct: 0,
        timeoutRatePct: 0,
        avgDurationMs: 0,
        flakyTestIds: [],
        recurringTestIds: [],
        durationRegressionDetected: false,
        hypothesisNote: "Insufficient historical runs (<3) to compute reliable trends or flakiness.",
      };
    }

    const fails = runs.filter((r) => r.status === "FAIL" || r.status === "ERROR").length;
    const timeouts = runs.filter((r) => r.timedOut).length;
    const avgDurationMs = Math.round(runs.reduce((s, r) => s + r.durationMs, 0) / runs.length);

    const failCounts = new Map<string, number>();
    for (const r of runs) {
      for (const id of new Set(r.failedTestIds ?? [])) {
        failCounts.set(id, (failCounts.get(id) ?? 0) + 1);
      }
    }

    const flakyTestIds: string[] = [];
    const recurringTestIds: string[] = [];
    for (const [id, count] of failCounts.entries()) {
      if (count >= runs.length) recurringTestIds.push(id);
      else if (count >= 1) flakyTestIds.push(id);
    }

    // Simple deterministic trend check: latest run > 1.5x earlier average
    const earlierAvg = runs.slice(0, -1).reduce((s, r) => s + r.durationMs, 0) / (runs.length - 1);
    const latest = runs[runs.length - 1]!;
    const durationRegressionDetected = earlierAvg > 0 && latest.durationMs > earlierAvg * 1.5;

    return {
      agent: this.descriptor,
      overallStatus: recurringTestIds.length > 0 || durationRegressionDetected ? "FAIL" : "PASS",
      insufficientData: false,
      totalRuns: runs.length,
      failureRatePct: Math.round((fails / runs.length) * 10000) / 100,
      timeoutRatePct: Math.round((timeouts / runs.length) * 10000) / 100,
      avgDurationMs,
      flakyTestIds,
      recurringTestIds,
      durationRegressionDetected,
      hypothesisNote: durationRegressionDetected
        ? `Hypothesis: latest run (${latest.commitSha ?? latest.runId}) took ${latest.durationMs}ms vs earlier avg ${Math.round(earlierAvg)}ms; correlation does not prove causality.`
        : "No strong duration regression hypothesis detected.",
    };
  }
}

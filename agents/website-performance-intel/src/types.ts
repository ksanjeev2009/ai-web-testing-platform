/**
 * Typed versioned contracts for Agent 38 — Website Bottleneck, Performance & Latency Intelligence Agent.
 * Strictly for analyzing a user's authorized TARGET website (never platform self-monitoring).
 */

import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export type DiagnosisLabel =
  | "confirmed_measurement"
  | "strongly_supported_diagnosis"
  | "suspected_cause"
  | "insufficient_evidence";

export type CacheMode = "cold" | "warm";

export interface PerfIntelBudget {
  maxTtfbMs?: number;
  maxFcpMs?: number;
  maxLcpMs?: number;
  maxCls?: number;
  maxTotalLoadMs?: number;
  maxLongTaskBlockingMs?: number;
  maxTransferBytes?: number;
  maxRequestCount?: number;
}

export interface AuthorizedBackendTelemetry {
  serverRequestMs?: number;
  dbQueryMs?: number;
  dbQueryCount?: number;
  externalApiMs?: number;
  queueDelayMs?: number;
  backendErrorCount?: number;
}

export interface PerfIntelInput {
  targetUrl: string;
  authorization: TargetAuthorization;
  viewport?: { width: number; height: number };
  cacheMode?: CacheMode;
  /** Number of repetitions (capped 1..5, default: 1). */
  repetitions?: number;
  budgets?: PerfIntelBudget;
  /** Optional explicitly authorized backend telemetry (never inferred from public URL alone). */
  backendTelemetry?: AuthorizedBackendTelemetry;
  /** Optional baseline run to detect regressions under matching conditions. */
  baselineRun?: PerfIntelRunResult;
  options?: {
    allowLoopbackForLocalTesting?: boolean;
    skipDnsLookup?: boolean;
    timeoutMs?: number;
  };
  runId?: string;
}

export interface LatencyBreakdown {
  dnsLookupMs: number | null;
  tcpConnectMs: number | null;
  tlsHandshakeMs: number | null;
  requestToResponseMs: number | null;
  ttfbMs: number | null;
  downloadMs: number | null;
  domContentLoadedMs: number | null;
  loadEventMs: number | null;
  source: "synthetic_lab_browser";
}

export interface WebVitalsSnapshot {
  fcpMs: number | null;
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
  longTaskCount: number;
  longTaskBlockingMs: number;
  usedJsHeapBytes: number | null;
}

export interface ResourceTimingEntry {
  url: string;
  initiatorType: string;
  durationMs: number;
  transferBytes: number;
  renderBlocking: boolean;
  status?: number;
}

export interface BottleneckFinding {
  id: string;
  category:
    | "ttfb"
    | "network"
    | "web_vitals"
    | "main_thread"
    | "resources"
    | "memory"
    | "backend_telemetry"
    | "reliability";
  label: DiagnosisLabel;
  severity: "critical" | "high" | "medium" | "low" | "info";
  confidence: "high" | "medium" | "low";
  affectedTarget: string;
  measuredValue: number;
  unit: "ms" | "bytes" | "count" | "score";
  budgetOrBaseline?: number;
  summary: string;
  correlatedStages: string[];
  recommendations: string[];
  reproductionSteps: string;
  evidenceToConfirm?: string;
}

export interface BaselineComparisonSummary {
  baselineRunId: string;
  compatibleSettings: boolean;
  incompatibilityWarnings: string[];
  ttfbDeltaMs: number | null;
  loadDeltaMs: number | null;
  lcpDeltaMs: number | null;
  verdict: "regressed" | "improved" | "no_significant_change" | "incompatible";
  note: string;
}

export interface PerfIntelRepetitionSample {
  repetition: number;
  latency: LatencyBreakdown;
  vitals: WebVitalsSnapshot;
  requestCount: number;
  totalTransferBytes: number;
  failedResourceCount: number;
  repeatedResourceUrls: string[];
  consoleErrorCount: number;
  slowestResources: ResourceTimingEntry[];
}

export interface PerfIntelRunResult {
  schemaVersion: "1.0.0";
  runId: string;
  agent: AgentDescriptor;
  targetUrl: string;
  finalUrl: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: ApiOverallStatus;
  environment: {
    browser: string;
    viewport: { width: number; height: number };
    cacheMode: CacheMode;
    measurementType: "synthetic_lab";
  };
  repetitionsExecuted: number;
  samples: PerfIntelRepetitionSample[];
  summaryMetrics: {
    medianTtfbMs: number | null;
    p95TtfbMs: number | null;
    medianLoadMs: number | null;
    p95LoadMs: number | null;
    medianFcpMs: number | null;
    medianLcpMs: number | null;
    medianCls: number | null;
    maxLongTaskBlockingMs: number;
    maxTransferBytes: number;
    maxRequestCount: number;
  };
  findings: BottleneckFinding[];
  baselineComparison?: BaselineComparisonSummary;
  limitations: string[];
  runError?: ApiSerializedError;
}

export type { AgentDescriptor, ApiOverallStatus, ApiSerializedError, SpecialistAgent, TargetAuthorization };

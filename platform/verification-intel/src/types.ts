/**
 * Phase 4 — Independent Verification & Performance Intelligence Layer contracts.
 * Strictly separated from test-generating and test-executing agents.
 */

export type VerificationOutcome =
  | "verified_pass"
  | "verified_failure"
  | "blocked"
  | "inconclusive"
  | "invalid_evidence"
  | "not_executed";

export interface VerificationEvidenceCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ExecutionAuditRecord {
  projectId: string;
  runId: string;
  testId: string;
  tenantId: string;
  agentId: string;
  executed: boolean;
  claimedStatus: "passed" | "failed" | "blocked" | "cancelled" | "timed_out" | "inconclusive" | "not_executed";
  startedAt?: string;
  completedAt?: string;
  reportedDurationMs?: number;
  assertions: Array<{
    id?: string;
    status: "PASS" | "FAIL" | "ERROR";
    expected?: string;
    actual?: string;
  }>;
  artifactIds: string[];
  correlationId?: string;
}

export interface ExecutionAuditResult {
  auditId: string;
  projectId: string;
  runId: string;
  testId: string;
  correlationId: string;
  outcome: VerificationOutcome;
  checks: VerificationEvidenceCheck[];
  reasons: string[];
  auditedAt: string;
}

export interface PerformanceSampleRecord {
  endpoint: string;
  durationMs: number;
  statusCode: number;
  timedOut?: boolean;
  payloadBytes?: number;
  /** True only when sourced from authorized backend telemetry (never invented). */
  serverProcessingMs?: number;
  dbQueryMs?: number;
  retryCount?: number;
}

export interface PerformanceStats {
  source: "client_observed" | "hybrid_client_and_authorized_server";
  workloadLabel: string;
  environment: string;
  sampleCount: number;
  durationMs: number;
  successCount: number;
  errorCount: number;
  timeoutCount: number;
  errorRate: number;
  timeoutRate: number;
  throughputRps: number | null;
  meanMs: number | null;
  medianMs: number | null;
  p90Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  varianceMs2: number | null;
  avgPayloadBytes: number | null;
  /** Explicitly null when authorized backend telemetry is unavailable. */
  serverCpuPercent: number | null;
  serverMemoryMb: number | null;
  avgServerProcessingMs: number | null;
  avgDbQueryMs: number | null;
  percentileNotes: string[];
  unavailableMetrics: string[];
}

export interface ApprovedBaseline {
  id: string;
  tenantId: string;
  projectId: string;
  appVersion: string;
  workloadLabel: string;
  environment: string;
  approvedBy: string;
  approvedAt: string;
  sourceRunId: string;
  stats: PerformanceStats;
}

export interface RegressionThresholds {
  /** Minimum relative latency regression to trigger alert (default: 0.15 = +15%). */
  maxLatencyRegressionRatio?: number;
  /** Minimum absolute latency increase in ms to ignore tiny noise (default: 20ms). */
  minLatencyDeltaMs?: number;
  /** Minimum error rate increase to flag regression (default: 0.02 = +2%). */
  maxErrorRateIncrease?: number;
  /** Maximum throughput drop ratio (default: 0.15 = -15%). */
  maxThroughputDropRatio?: number;
}

export interface BaselineComparisonResult {
  baselineId: string;
  baselineAppVersion: string;
  currentAppVersion: string;
  compatible: boolean;
  incompatibilityReasons: string[];
  method: "sample_matched_percentile_and_rate_diff";
  baselineSampleCount: number;
  currentSampleCount: number;
  latencyDeltaMs: number | null;
  latencyChangeRatio: number | null;
  p95DeltaMs: number | null;
  errorRateDelta: number;
  throughputChangeRatio: number | null;
  regressed: boolean;
  improved: boolean;
  findings: string[];
}

export interface StructuredBottleneck {
  id: string;
  category:
    | "slow_endpoint"
    | "high_variance"
    | "db_query_latency"
    | "repeated_requests"
    | "payload_size"
    | "timeouts_and_retries"
    | "regression"
    | "slow_server_processing";
  certainty: "confirmed" | "suspected";
  severity: "critical" | "high" | "medium" | "low";
  symptom: string;
  supportingMeasurements: Record<string, number | string | null>;
  logsOrTraces: string[];
  confidenceAndLimitations: string;
  likelyComponent: string;
  recommendedDiagnostic: string;
  suggestedRemediation: string;
  verificationMethod: string;
}

export interface AiFindingClaim {
  claimId: string;
  statement: string;
  referencedEvidenceIds: string[];
  referencedMetrics?: Record<string, number>;
  inferredCause?: string;
}

export interface AiClaimAuditResult {
  claimId: string;
  status: "verified" | "inconclusive" | "unsupported";
  observedFacts: string[];
  inferredCauses: string[];
  missingEvidence: string[];
  mismatchedMetrics: string[];
  explanation: string;
}

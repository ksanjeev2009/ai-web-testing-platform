/**
 * Typed contracts for Agent 5 — AI Performance Testing Agent.
 * Reuses shared platform contracts from Agents 1 & 2 without modifying them.
 */

import type {
  AgentDescriptor,
  ApiAssertionResult,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export type {
  AgentDescriptor,
  ApiAssertionResult,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  SpecialistAgent,
  TargetAuthorization,
};

export type PerformanceProfile =
  | "single-baseline"
  | "sequential-repeat"
  | "bounded-concurrency"
  | "browser-page-load";

export type PerformanceMethod = "GET" | "POST";

export interface PerformanceThresholds {
  maxAvgLatencyMs?: number;
  maxP50LatencyMs?: number;
  maxP95LatencyMs?: number;
  maxP99LatencyMs?: number;
  /** Ratio from 0 to 1 (e.g., 0.1 = max 10% failed requests). */
  maxErrorRate?: number;
  minSuccessCount?: number;
  maxResponseBytes?: number;
  maxDomContentLoadedMs?: number;
  maxLoadEventMs?: number;
  maxFcpMs?: number;
  maxLcpMs?: number;
  maxCls?: number;
  maxResourceCount?: number;
  maxFailedResources?: number;
  /** Threshold for flagging slow individual resources in browser mode (default: 500ms). */
  slowResourceThresholdMs?: number;
  /** Threshold for flagging large individual resources in browser mode (default: 256 KB). */
  largeResourceThresholdBytes?: number;
}

export interface LatencySummary {
  sampleCount: number;
  minMs: number | null;
  maxMs: number | null;
  avgMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  /** Explains when sampleCount is too small for reliable p95/p99 reporting. */
  percentileNote?: string;
}

export interface ResourceObservation {
  url: string;
  initiatorType: string;
  durationMs: number;
  transferBytes: number;
}

export interface BrowserPerformanceMetrics {
  navigationDurationMs: number | null;
  domContentLoadedMs: number | null;
  loadEventMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  cls: number | null;
  /** INP requires live user-interaction sequences; explicitly null when not measured. */
  inpMs: number | null;
  resourceCount: number;
  totalTransferBytes: number;
  failedResourceCount: number;
  duplicateResourceUrls: string[];
  slowResources: ResourceObservation[];
  largeResources: ResourceObservation[];
  consoleErrorCount: number;
  /** Metrics explicitly unavailable in the current browser/navigation context (never reported as 0). */
  unavailableMetrics: string[];
  cleanup: {
    browserLaunched: boolean;
    browserClosed: boolean;
    contextsOpened: number;
    contextsClosed: number;
  };
}

export interface PerformanceMetricsSnapshot {
  attemptedRequests: number;
  successfulRequests: number;
  failedRequests: number;
  timeoutCount: number;
  errorRate: number;
  timeoutRate: number;
  totalBytesTransferred: number;
  maxSingleResponseBytes: number;
  /** Requests per second (null when sample size or duration is insufficient). */
  throughputRps: number | null;
  latency: LatencySummary;
  browser?: BrowserPerformanceMetrics;
  budgetExhausted: boolean;
}

export interface PerformanceBaselineSnapshot {
  avgLatencyMs?: number | null;
  p95LatencyMs?: number | null;
  errorRate?: number;
  timeoutRate?: number;
  loadEventMs?: number | null;
  lcpMs?: number | null;
  sampleCount?: number;
}

export interface BaselineMetricDelta {
  metric: string;
  unit: "ms" | "ratio";
  baseline: number;
  current: number;
  delta: number;
  percentChange: number | null;
  verdict: "regression" | "improvement" | "within-noise" | "insufficient-samples";
}

export interface BaselineComparisonReport {
  tolerancePercent: number;
  minReliableSamples: number;
  hasRegression: boolean;
  summary: string;
  deltas: BaselineMetricDelta[];
}

export interface PerformanceFinding {
  id: string;
  severity: "high" | "medium" | "low" | "info";
  confidence: "confirmed" | "possible";
  metric: string;
  target: string;
  measuredValue: number;
  unit: "ms" | "bytes" | "ratio" | "count" | "score";
  threshold: number;
  description: string;
  recommendation: string;
}

export interface PerformanceTestCaseDefinition {
  id: string;
  name: string;
  description: string;
  profile: PerformanceProfile;
  pathOrUrl: string;
  method?: PerformanceMethod;
  query?: Record<string, string | number | boolean>;
  headers?: Record<string, string>;
  headerEnvRefs?: Record<string, string>;
  body?: unknown;
  sampleCount?: number;
  concurrency?: number;
  warmupCount?: number;
  timeoutMs?: number;
  maxDurationMs?: number;
  thresholds?: PerformanceThresholds;
  baseline?: PerformanceBaselineSnapshot;
  regressionTolerancePercent?: number;
  skip?: boolean;
  skipReason?: string;
}

export interface PerformanceRunnerLimits {
  requestTimeoutMs?: number;
  maxDurationMs?: number;
  maxTotalRequestsPerRun?: number;
  maxSamplesPerTest?: number;
  maxConcurrency?: number;
  maxResponseBytes?: number;
  maxRedirects?: number;
  maxTestCases?: number;
}

export interface ResolvedPerformanceLimits {
  requestTimeoutMs: number;
  maxDurationMs: number;
  maxTotalRequestsPerRun: number;
  maxSamplesPerTest: number;
  maxConcurrency: number;
  maxResponseBytes: number;
  maxRedirects: number;
  maxTestCases: number;
}

export interface PerformanceRunnerOptions {
  allowLoopbackForLocalTesting?: boolean;
  skipDnsLookup?: boolean;
  browserHeadless?: boolean;
  userAgent?: string;
}

export interface PerformanceRunHooks {
  onTestStarted?: (testId: string) => void;
  onTestCompleted?: (result: PerformanceTestCaseResult) => void;
}

export interface PerformanceTestRunInput {
  targetUrl: string;
  serviceName?: string;
  authorization: TargetAuthorization;
  defaultHeaders?: Record<string, string>;
  testCases: PerformanceTestCaseDefinition[];
  limits?: PerformanceRunnerLimits;
  options?: PerformanceRunnerOptions;
  runId?: string;
  hooks?: PerformanceRunHooks;
}

export interface PerformanceTestCaseResult {
  id: string;
  name: string;
  description: string;
  profile: PerformanceProfile;
  endpoint: string;
  method: PerformanceMethod | "BROWSER_NAV";
  status: ApiTestStatus;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  metrics: PerformanceMetricsSnapshot;
  assertions: ApiAssertionResult[];
  findings: PerformanceFinding[];
  baselineComparison?: BaselineComparisonReport;
  recommendation?: string;
  error?: ApiSerializedError;
}

export interface PerformanceTestRunResult {
  runId: string;
  agent: AgentDescriptor;
  targetService: string;
  sanitizedTarget: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: ApiOverallStatus;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  errorTests: number;
  totalRequestsAttempted: number;
  blockedRequests: number;
  tests: PerformanceTestCaseResult[];
  runError?: ApiSerializedError;
}

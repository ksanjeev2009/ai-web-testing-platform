/**
 * Phase 3 — Real-World Test Execution Engine contracts.
 * Strictly separates AI planning, tool execution, evidence storage, and independent verification.
 */

import type { TargetAuthorization } from "../../../agents/browser-testing/src/types.js";
import type { ApiTestCaseDefinition } from "../../../agents/api-testing/src/types.js";
import type { PerformanceTestCaseDefinition } from "../../../agents/performance-testing/src/types.js";
import type { TestCaseDefinition } from "../../../agents/browser-testing/src/types.js";
import type { EvidenceArtifact } from "../../contracts/src/index.js";
import type { EvidenceVerificationResult } from "../../validator/src/index.js";

export type ExecutionLifecycleState =
  | "queued"
  | "running"
  | "passed"
  | "failed"
  | "blocked"
  | "cancelled"
  | "timed_out"
  | "inconclusive";

export type ExecutionSuiteType = "browser" | "api" | "performance" | "perf_intel";

export interface SuiteExecutionInput {
  runId?: string;
  tenantId: string;
  projectId: string;
  suiteId?: string;
  suiteName: string;
  suiteType: ExecutionSuiteType;
  targetUrl: string;
  authorization: TargetAuthorization;
  /** Traceability link to an optional AI-generated test plan ID (plan != executed test!). */
  sourcePlanId?: string;
  /** Declarative validated definitions only (arbitrary JS/shell code is rejected). */
  browserTestCases?: TestCaseDefinition[];
  apiTestCases?: ApiTestCaseDefinition[];
  performanceTestCases?: PerformanceTestCaseDefinition[];
  perfIntelConfig?: {
    cacheMode?: "cold" | "warm";
    repetitions?: number;
  };
  timeoutMs?: number;
  maxRetries?: number;
  options?: {
    allowLoopbackForLocalTesting?: boolean;
    skipDnsLookup?: boolean;
    signal?: AbortSignal;
  };
}

export interface ExecutionLifecycleTransition {
  from: ExecutionLifecycleState;
  to: ExecutionLifecycleState;
  at: string;
  reason: string;
}

export interface SuiteExecutionResult {
  schemaVersion: "1.0.0";
  runId: string;
  tenantId: string;
  projectId: string;
  suiteId: string;
  suiteName: string;
  suiteType: ExecutionSuiteType;
  executorAgentId: string;
  sourcePlanId?: string;
  source: "real_executor";
  state: ExecutionLifecycleState;
  executed: boolean;
  attempts: number;
  targetUrl: string;
  environment: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  assertionsExecuted: number;
  assertionsPassed: number;
  assertionsFailed: number;
  evidenceArtifacts: EvidenceArtifact[];
  evidenceVerification: EvidenceVerificationResult;
  transitions: ExecutionLifecycleTransition[];
  errorSummary?: string;
  rawSummary: Record<string, unknown>;
}

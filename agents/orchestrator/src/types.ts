/**
 * Typed contracts for Agent 10 — Master Orchestrator Agent.
 * Coordinates Agents 1–9 through the shared SpecialistAgent interface.
 */

import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";
import type { BugFindingInput, BugVerificationResult } from "../../bug-verification/src/types.js";
import type { AgentRunInputSummary, ReportFindingRecord, ReportResult } from "../../reporting/src/types.js";

export type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
};

export type WorkflowState =
  | "queued"
  | "validating"
  | "running"
  | "partially_completed"
  | "verifying_findings"
  | "generating_report"
  | "completed"
  | "completed_with_warnings"
  | "failed"
  | "cancelled";

export interface StateTransitionEntry {
  from: WorkflowState;
  to: WorkflowState;
  timestamp: string;
  reason?: string;
}

export interface RegistryAgentEntry {
  descriptor: AgentDescriptor;
  dependencies: string[];
  available: boolean;
  /** Safe default retry policy for transient failures (never retries destructive actions). */
  retrySafe: boolean;
  invoke: (input: unknown) => Promise<unknown>;
}

export interface AgentTaskRequest {
  agentId: string;
  input: unknown;
  /** Optional explicit findings extracted by caller if custom input/output shape used. */
  timeoutMs?: number;
  maxRetries?: number;
}

export interface AgentExecutionRecord {
  agentId: string;
  agentName: string;
  slot: number;
  status: AgentRunInputSummary["status"];
  attempts: number;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  summary: string;
  output?: unknown;
  error?: ApiSerializedError;
}

export interface OrchestratorLimits {
  agentTimeoutMs?: number;
  maxRetriesPerAgent?: number;
  maxConcurrency?: number;
}

export interface OrchestratorOptions {
  /** Run Agent 8 automatically after testing agents if findings exist (default: true). */
  runVerification?: boolean;
  /** Run Agent 9 automatically to produce the final report (default: true). */
  runReporting?: boolean;
  /** Allow loopback targets ONLY for local test fixtures. */
  allowLoopbackForLocalTesting?: boolean;
  /** Skip DNS lookup ONLY for offline unit tests. */
  skipDnsLookup?: boolean;
  /** Optional idempotency key to prevent duplicate execution. */
  idempotencyKey?: string;
  /** Optional AbortSignal for graceful cancellation. */
  signal?: AbortSignal;
  /** Optional observer callback for progress updates. */
  onProgress?: (state: WorkflowState, message: string) => void;
}

export interface OrchestratorInput {
  projectId: string;
  runId?: string;
  authorization: TargetAuthorization;
  /** Selected testing agent tasks (Agents 1–7). */
  tasks: AgentTaskRequest[];
  /** Optional additional findings to verify/report directly. */
  extraFindings?: BugFindingInput[];
  limits?: OrchestratorLimits;
  options?: OrchestratorOptions;
}

export interface OrchestratorResult {
  runId: string;
  projectId: string;
  agent: AgentDescriptor;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  workflowState: WorkflowState;
  overallStatus: ApiOverallStatus;
  transitions: StateTransitionEntry[];
  registeredAgentIds: string[];
  agentExecutions: AgentExecutionRecord[];
  collectedFindings: ReportFindingRecord[];
  verificationResult?: BugVerificationResult;
  reportResult?: ReportResult;
  deduplicatedFromRunId?: string;
  warnings: string[];
  explicitLimitations: string[];
  runError?: ApiSerializedError;
}

/**
 * Pluggable persistence adapter boundary.
 * Default implementation is `InMemoryRunStore` for local/test usage;
 * Supabase / Postgres persistence is intentionally not fabricated here.
 */
export interface RunPersistenceStore {
  getByIdempotencyKey(key: string): Promise<OrchestratorResult | undefined>;
  saveRun(result: OrchestratorResult, idempotencyKey?: string): Promise<void>;
  getRun(runId: string): Promise<OrchestratorResult | undefined>;
}

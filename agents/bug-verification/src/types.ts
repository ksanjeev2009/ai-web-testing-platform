/**
 * Typed contracts for Agent 8 — AI Bug Verification & Quality Assurance Agent.
 * Reuses shared platform contracts from Agents 1 & 2 without modifying them.
 */

import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  HttpMethod,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";
import type { TestCaseDefinition } from "../../browser-testing/src/types.js";

export type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  HttpMethod,
  SpecialistAgent,
  TargetAuthorization,
};

export type FindingSeverity = "critical" | "high" | "medium" | "low" | "info";

export type BugVerificationStatus =
  | "pending"
  | "reproduced"
  | "not_reproduced"
  | "inconclusive"
  | "duplicate_candidate"
  | "blocked"
  | "previously_resolved";

export type FixVerificationOutcome =
  | "verified_fixed"
  | "still_reproducible"
  | "regressed"
  | "inconclusive"
  | "pending";

export type VerificationMode = "http_api" | "browser_ui" | "code_static" | "evidence_only";

export interface HttpVerificationSpec {
  url: string;
  method?: HttpMethod;
  headers?: Record<string, string>;
  headerEnvRefs?: Record<string, string>;
  expectedStatus: number[];
  /** Optional substring expected in response body when healthy. */
  expectedBodyContains?: string;
  /** Optional substring that confirms the bug is present when seen. */
  bugSignatureInBody?: string;
}

export interface BrowserVerificationSpec {
  targetUrl: string;
  testCase: TestCaseDefinition;
}

export interface CodeVerificationSpec {
  rootDir: string;
  filePath: string;
  ruleId: string;
}

export interface BugVerificationHistoryEntry {
  runId: string;
  timestamp: string;
  status: BugVerificationStatus;
  summary: string;
}

export interface BugFindingInput {
  id: string;
  sourceAgent: string;
  projectId?: string;
  sourceRunId?: string;
  title: string;
  description?: string;
  severity: FindingSeverity;
  confidence?: "high" | "medium" | "low";
  target?: string;
  errorSignature?: string;
  expected?: string;
  actual?: string;
  reproductionSteps?: string[];
  evidenceRefs?: string[];
  mode?: VerificationMode;
  httpSpec?: HttpVerificationSpec;
  browserSpec?: BrowserVerificationSpec;
  codeSpec?: CodeVerificationSpec;
  /** If true, marks action as potentially destructive/state-changing (blocked by default). */
  requiresConsequentialAction?: boolean;
  history?: BugVerificationHistoryEntry[];
  skip?: boolean;
  skipReason?: string;
}

export interface NormalizedBugFinding extends BugFindingInput {
  confidence: "high" | "medium" | "low";
  mode: VerificationMode;
  expected: string;
  actual: string;
  reproductionSteps: string[];
  evidenceRefs: string[];
  history: BugVerificationHistoryEntry[];
}

export interface ReproductionPlan {
  preconditions: string[];
  steps: string[];
  expectedBehavior: string;
  actualBehaviorToCheck: string;
  environment: VerificationMode;
  evidenceToCollect: string[];
  maxAttempts: number;
  stopCondition: string;
}

export interface VerificationAttemptRecord {
  attempt: number;
  timestamp: string;
  durationMs: number;
  outcome: "bug_observed" | "passed_expected" | "environment_error" | "blocked";
  summary: string;
  httpStatus?: number;
  error?: ApiSerializedError;
}

export interface DuplicateCandidate {
  findingId: string;
  confidence: number;
  reason: string;
}

export interface BugVerificationItemResult {
  findingId: string;
  sourceAgent: string;
  title: string;
  severity: FindingSeverity;
  confidence: "high" | "medium" | "low";
  target?: string;
  status: BugVerificationStatus;
  reproducedCount: number;
  passedCount: number;
  environmentErrorCount: number;
  attemptsExecuted: number;
  summary: string;
  reasoning: string;
  expected: string;
  actualObserved: string;
  plan: ReproductionPlan;
  attempts: VerificationAttemptRecord[];
  duplicateCandidates: DuplicateCandidate[];
  evidenceRefs: string[];
  fixOutcome?: FixVerificationOutcome;
  recommendedNextAction: string;
  blockingReason?: string;
  aiHypothesis?: string;
  verifiedAt: string;
}

export interface BugVerificationAdvisor {
  name: string;
  interpret(item: Readonly<BugVerificationItemResult>): Promise<string>;
}

export interface BugVerificationLimits {
  maxFindings?: number;
  reproAttempts?: number;
  requestTimeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
}

export interface ResolvedBugVerificationLimits {
  maxFindings: number;
  reproAttempts: number;
  requestTimeoutMs: number;
  maxRedirects: number;
  maxResponseBytes: number;
}

export interface BugVerificationOptions {
  allowLoopbackForLocalTesting?: boolean;
  skipDnsLookup?: boolean;
  /** Must be explicitly true to allow non-GET/HEAD verification requests. */
  allowStateChangingMethods?: boolean;
  /** Optional prior run results to evaluate fix verification (`verified_fixed` / `still_reproducible` / `regressed`). */
  priorResults?: readonly BugVerificationItemResult[];
  /** Must be true AND advisor supplied to invoke any optional LLM hypothesis hook. */
  allowExternalAi?: boolean;
}

export interface BugVerificationInput {
  projectId?: string;
  authorization: TargetAuthorization;
  findings: BugFindingInput[];
  limits?: BugVerificationLimits;
  options?: BugVerificationOptions;
  advisor?: BugVerificationAdvisor;
  runId?: string;
}

export interface BugVerificationResult {
  runId: string;
  agent: AgentDescriptor;
  projectId?: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: ApiOverallStatus;
  totalFindings: number;
  countsByStatus: Record<BugVerificationStatus, number>;
  results: BugVerificationItemResult[];
  explicitLimitations: string[];
  checksNotPerformed: string[];
  runError?: ApiSerializedError;
}

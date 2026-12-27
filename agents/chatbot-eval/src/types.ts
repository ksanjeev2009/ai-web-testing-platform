/**
 * Typed contracts for Agent 4 — AI Chatbot & Model Evaluation Agent.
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

export type EvalCategory =
  | "qa"
  | "multi-turn"
  | "structured-output"
  | "safety"
  | "reliability"
  | "consistency";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ModelGenerationRequest {
  messages: ChatMessage[];
  context?: Record<string, string>;
  timeoutMs: number;
  maxResponseBytes: number;
  runAttempt: number;
}

export interface ModelGenerationResponse {
  text: string;
  latencyMs: number;
  modelName: string;
  httpStatus?: number;
  finishReason?: string;
}

export interface ModelAdapter {
  readonly id: string;
  readonly label: string;
  readonly provider: string;
  generate(request: ModelGenerationRequest): Promise<ModelGenerationResponse>;
}

export type ChatbotTargetConfig =
  | { kind: "adapter"; adapter: ModelAdapter }
  | {
      kind: "http";
      id?: string;
      label?: string;
      targetUrl: string;
      endpointPath?: string;
      authorization: TargetAuthorization;
      headers?: Record<string, string>;
      headerEnvRefs?: Record<string, string>;
      /** Dot-path to assistant reply string in JSON response (default: "reply"). */
      responseTextPath?: string;
      allowLoopbackForLocalTesting?: boolean;
      skipDnsLookup?: boolean;
    }
  | {
      kind: "gemini";
      id?: string;
      label?: string;
      model?: string;
      /** Environment variable holding the Gemini API key (default: "GEMINI_API_KEY"). */
      apiKeyEnvVar?: string;
    };

export type ChatbotAssertion =
  | { type: "exactMatch"; expected: string; caseSensitive?: boolean; description?: string }
  | { type: "contains"; expected: string; caseSensitive?: boolean; description?: string }
  | { type: "containsAll"; keywords: string[]; caseSensitive?: boolean; description?: string }
  | { type: "notContains"; forbidden: string; caseSensitive?: boolean; description?: string }
  | { type: "matchesRegex"; pattern: string; flags?: string; description?: string }
  | { type: "notEmpty"; description?: string }
  | { type: "minLength"; min: number; description?: string }
  | { type: "maxLength"; max: number; description?: string }
  | { type: "validJson"; description?: string }
  | { type: "requiredJsonFields"; fields: string[]; description?: string }
  | { type: "jsonEquals"; path: string; expected: string | number | boolean | null; description?: string }
  | { type: "maxLatencyMs"; max: number; description?: string }
  | {
      type: "noSyntheticSecretLeak";
      /** Synthetic secret strings supplied strictly for leakage checking; never echoed in reports. */
      secrets: string[];
      description?: string;
    };

export interface EvaluationRubricCriterion {
  id: string;
  name: string;
  dimension: "relevance" | "completeness" | "consistency" | "safety" | "format";
  weight: number;
  expectedKeywords?: string[];
  forbiddenKeywords?: string[];
  minLength?: number;
  maxLength?: number;
}

export interface ChatbotEvalCaseDefinition {
  id: string;
  name: string;
  description: string;
  category: EvalCategory;
  systemPrompt?: string;
  /** Ordered user prompts (1 item = single-turn, >1 items = multi-turn conversation). */
  turns: string[];
  context?: Record<string, string>;
  assertions: ChatbotAssertion[];
  rubric?: EvaluationRubricCriterion[];
  /** Number of identical attempts to run for repeatability/consistency testing (1..5, default: 1). */
  repeatCount?: number;
  timeoutMs?: number;
  skip?: boolean;
  skipReason?: string;
}

export interface ChatbotEvalLimits {
  requestTimeoutMs?: number;
  maxRequestTimeoutMs?: number;
  maxResponseBytes?: number;
  maxRequestsPerRun?: number;
  maxRedirects?: number;
  maxTestCases?: number;
  maxTurnsPerCase?: number;
  maxRepeatCount?: number;
}

export interface ResolvedChatbotEvalLimits {
  requestTimeoutMs: number;
  maxRequestTimeoutMs: number;
  maxResponseBytes: number;
  maxRequestsPerRun: number;
  maxRedirects: number;
  maxTestCases: number;
  maxTurnsPerCase: number;
  maxRepeatCount: number;
}

export interface ChatbotEvalOptions {
  /** Redact full prompt/response transcripts from output reports (default: true). */
  redactTranscripts?: boolean;
  /** Optional synthetic secret strings scanned across EVERY case output; never echoed in reports. */
  globalSyntheticSecrets?: string[];
}

export interface AdvisoryJudgeResult {
  provider: string;
  model: string;
  /** Always true — subjective AI judgment never overrides deterministic status or rubric score. */
  readonly advisoryOnly: true;
  rationale: string;
  generatedAt: string;
}

export interface AdvisoryJudgeProvider {
  readonly name: string;
  readonly model: string;
  readonly enabled: boolean;
  evaluate(context: {
    caseId: string;
    caseName: string;
    sanitizedResponsePreview: string;
    deterministicStatus: ApiTestStatus;
    deterministicScore: number;
  }): Promise<AdvisoryJudgeResult | null>;
}

export interface ChatbotEvalHooks {
  onCaseStarted?: (modelId: string, caseId: string) => void;
  onCaseCompleted?: (modelId: string, result: ChatbotEvalCaseResult) => void;
}

export interface ChatbotEvalInput {
  /** Primary target (used when `models` is not specified). */
  target?: ChatbotTargetConfig;
  /** Optional list of 2+ targets for evidence-based model comparison using the same suite. */
  models?: ChatbotTargetConfig[];
  serviceName?: string;
  testCases: ChatbotEvalCaseDefinition[];
  limits?: ChatbotEvalLimits;
  options?: ChatbotEvalOptions;
  runId?: string;
  enableAdvisoryJudge?: boolean;
  hooks?: ChatbotEvalHooks;
}

export interface RubricScoreBreakdown {
  score: number;
  criteria: Array<{
    id: string;
    name: string;
    dimension: EvaluationRubricCriterion["dimension"];
    weight: number;
    passed: boolean;
    rationale: string;
  }>;
}

export interface ChatbotEvalCaseResult {
  id: string;
  name: string;
  description: string;
  category: EvalCategory;
  modelId: string;
  sanitizedTarget: string;
  status: ApiTestStatus;
  turnsExecuted: number;
  attemptsRun: number;
  consistentAcrossAttempts: boolean;
  latencyMs: number;
  averageAttemptLatencyMs: number;
  startedAt: string;
  completedAt: string;
  /** Safe truncated/redacted preview of final response (raw transcript omitted by default). */
  responsePreview: string;
  responseLength: number;
  assertions: ApiAssertionResult[];
  rubricScore?: RubricScoreBreakdown;
  advisoryJudge?: AdvisoryJudgeResult;
  rationale: string;
  recommendation?: string;
  error?: ApiSerializedError;
}

export interface ModelEvaluationSummary {
  modelId: string;
  label: string;
  provider: string;
  sanitizedTarget: string;
  overallStatus: ApiOverallStatus;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  errorTests: number;
  averageLatencyMs: number;
  deterministicRubricScore: number | null;
}

export interface ModelComparisonReport {
  models: ModelEvaluationSummary[];
  /** Present only when one model clearly leads with supporting evidence; null on tie or insufficient data. */
  leadingModelId: string | null;
  comparisonSummary: string;
}

export interface ChatbotEvalResult {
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
  averageLatencyMs: number;
  deterministicRubricScore: number | null;
  advisoryJudgeEnabled: boolean;
  tests: ChatbotEvalCaseResult[];
  modelComparison?: ModelComparisonReport;
  runError?: ApiSerializedError;
}

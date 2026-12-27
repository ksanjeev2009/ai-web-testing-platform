/**
 * Typed contracts for Agent 7 — AI Source Code Analysis & Fix Suggestion Agent.
 * Reuses shared platform contracts from Agents 1 & 2 without modifying them.
 */

import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  SpecialistAgent,
  TargetAuthorization,
};

export type CodeSeverity = "critical" | "high" | "medium" | "low" | "info";

export type CodeDisposition = "confirmed" | "suspected" | "inconclusive" | "info";

export type CodeCategory =
  | "syntax"
  | "security"
  | "bug"
  | "reliability"
  | "maintainability"
  | "privacy";

export interface FixSuggestion {
  title: string;
  originalIssue: string;
  proposedChange: string;
  rationale: string;
  potentialSideEffects: string;
  recommendedTests: string[];
  confidence: "high" | "medium" | "low";
  limitations: string;
  /** Always false: Agent 7 operates in suggest-only mode and never auto-applies patches. */
  autoApplied: false;
}

export interface CodeFinding {
  id: string;
  ruleId: string;
  title: string;
  category: CodeCategory;
  severity: CodeSeverity;
  confidence: "high" | "medium" | "low";
  disposition: CodeDisposition;
  status: ApiTestStatus;
  filePath: string;
  line: number;
  column: number;
  /** Sanitized, truncated single-line or short excerpt. Secrets are ALWAYS redacted. */
  evidence: string;
  explanation: string;
  conditions: string;
  remediation: string;
  analyzer: "ts-ast" | "secret-scan" | "json-syntax" | "tsc-cli" | "ai-advisor";
  /** True when produced by an optional advisory AI hook rather than deterministic analysis. */
  isAiAdvisory: boolean;
  aiNote?: string;
  fixSuggestion?: FixSuggestion;
}

export interface SkippedFileEntry {
  filePath: string;
  reason: string;
}

export interface CodeAnalysisLimits {
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  maxFindings?: number;
  maxFunctionLines?: number;
  maxFileLines?: number;
  maxNestingDepth?: number;
  tscTimeoutMs?: number;
}

export interface ResolvedCodeAnalysisLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxFindings: number;
  maxFunctionLines: number;
  maxFileLines: number;
  maxNestingDepth: number;
  tscTimeoutMs: number;
}

export interface CodeAnalysisOptions {
  failOnSeverity?: Exclude<CodeSeverity, "info">;
  respectGitignore?: boolean;
  runTscDiagnostics?: boolean;
  includeTodoMarkers?: boolean;
  /** Must be explicitly true AND an advisor supplied to invoke any external/AI explanation hook. */
  allowExternalAi?: boolean;
  includeExtensions?: string[];
  excludePatterns?: string[];
}

export interface AdvisoryEnrichment {
  findingId: string;
  note: string;
}

/**
 * Optional, strictly read-only advisory AI hook.
 * It may attach explanatory notes to deterministic findings, NEVER override
 * severities, dispositions, statuses, or auto-apply edits.
 */
export interface CodeAnalysisAdvisor {
  name: string;
  enrichFindings(findings: readonly CodeFinding[]): Promise<AdvisoryEnrichment[]>;
}

export interface CodeAnalysisInput {
  rootDir: string;
  projectName?: string;
  authorization: TargetAuthorization;
  /** Optional relative subpath inside rootDir to restrict scanning further. */
  scopeSubpath?: string;
  limits?: CodeAnalysisLimits;
  options?: CodeAnalysisOptions;
  advisor?: CodeAnalysisAdvisor;
  runId?: string;
}

export interface CodeAnalysisScoreSummary {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  failOnSeverity: Exclude<CodeSeverity, "info">;
  countsBySeverity: Record<CodeSeverity, number>;
  countsByDisposition: Record<CodeDisposition, number>;
}

export interface CodeAnalysisResult {
  runId: string;
  agent: AgentDescriptor;
  projectName: string;
  /** Safe display label (basename only; never exposes host user directories). */
  rootLabel: string;
  scopeSubpath?: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: ApiOverallStatus;
  /** Always "suggest_only": target source files are never modified by Agent 7. */
  mode: "suggest_only";
  analyzersExecuted: string[];
  filesInspected: string[];
  filesSkipped: SkippedFileEntry[];
  unsupportedExtensions: Record<string, number>;
  totalFindings: number;
  scoreSummary: CodeAnalysisScoreSummary;
  findings: CodeFinding[];
  testRecommendations: string[];
  analyzerErrors: ApiSerializedError[];
  explicitLimitations: string[];
  checksNotPerformed: string[];
  runError?: ApiSerializedError;
}

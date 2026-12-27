/**
 * Typed contracts for Agent 9 — AI Reporting & Recommendations Agent.
 * Generates grounded, machine-readable and human-readable reports solely from supplied/real results.
 */

import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";
import type { BugVerificationItemResult, BugVerificationResult, FindingSeverity } from "../../bug-verification/src/types.js";

export type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  FindingSeverity,
  SpecialistAgent,
  TargetAuthorization,
};

export type ReportOverallStatus =
  | "pass"
  | "pass_with_warnings"
  | "partial"
  | "fail"
  | "blocked"
  | "empty";

export interface AgentRunInputSummary {
  agentId: string;
  agentName: string;
  slot: number;
  status: "PASS" | "FAIL" | "ERROR" | "SKIPPED" | "BLOCKED" | "NOT_EXECUTED";
  durationMs?: number;
  totalChecks?: number;
  passedChecks?: number;
  failedChecks?: number;
  skippedChecks?: number;
  errorChecks?: number;
  summary?: string;
  errorSummary?: string;
}

export interface ReportFindingRecord {
  id: string;
  sourceAgent: string;
  title: string;
  severity: FindingSeverity;
  confidence: "high" | "medium" | "low";
  target?: string;
  errorSignature?: string;
  expected?: string;
  actual?: string;
  evidence?: string;
  remediation?: string;
  reproductionSteps?: string[];
  evidenceRefs?: string[];
  verificationStatus?: BugVerificationItemResult["status"];
}

export interface HistoricalRunSnapshot {
  runId: string;
  timestamp: string;
  status: ReportOverallStatus;
  findings: ReportFindingRecord[];
  performanceP95Ms?: number;
}

export interface ReportRecommendation {
  id: string;
  priority: "P0" | "P1" | "P2" | "P3";
  title: string;
  relatedFindingIds: string[];
  reason: string;
  evidence: string;
  confidence: "high" | "medium" | "low";
  suggestedNextStep: string;
  regressionCheck: string;
}

export interface HistoricalComparisonSummary {
  baselineRunId: string;
  baselineTimestamp: string;
  newFindings: string[];
  recurringFindings: string[];
  notObservedFindings: string[];
  note: string;
  performanceP95DeltaMs?: number;
}

export interface ExecutiveSummaryReport {
  projectId?: string;
  testRunId?: string;
  overallStatus: ReportOverallStatus;
  totalAgentsConfigured: number;
  agentsExecuted: number;
  agentsFailed: number;
  agentsSkippedOrBlocked: number;
  totalChecks: number;
  passedChecks: number;
  failedChecks: number;
  skippedChecks: number;
  errorChecks: number;
  verifiedFindingsCount: number;
  unverifiedFindingsCount: number;
  criticalCount: number;
  highCount: number;
  headline: string;
}

export interface TechnicalFindingEntry extends ReportFindingRecord {
  verificationLabel: string;
  possibleCauseNote: string;
}

export interface SeverityGroupSummary {
  severity: FindingSeverity;
  total: number;
  verified: number;
  unverified: number;
  findingIds: string[];
}

export interface ReportNarrativeAdvisor {
  name: string;
  summarize(report: Readonly<Pick<ReportResult, "executiveSummary" | "severityGroups" | "recommendations">>): Promise<string>;
}

export interface ReportOptions {
  /** Must be explicitly true AND advisor provided to run optional AI narrative summary. */
  allowExternalAi?: boolean;
  /** Maximum findings included per report (bounded query/output safety). Default: 250. */
  maxFindings?: number;
}

export interface ReportInput {
  projectId?: string;
  testRunId?: string;
  authorization?: TargetAuthorization;
  agentRuns: AgentRunInputSummary[];
  findings: ReportFindingRecord[];
  verificationResult?: BugVerificationResult;
  historicalBaseline?: HistoricalRunSnapshot;
  currentPerformanceP95Ms?: number;
  options?: ReportOptions;
  advisor?: ReportNarrativeAdvisor;
  reportId?: string;
}

export interface ReportResult {
  schemaVersion: "1.0.0";
  reportId: string;
  agent: AgentDescriptor;
  projectId?: string;
  testRunId?: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: ApiOverallStatus;
  executiveSummary: ExecutiveSummaryReport;
  agentSections: AgentRunInputSummary[];
  severityGroups: SeverityGroupSummary[];
  technicalFindings: TechnicalFindingEntry[];
  recommendations: ReportRecommendation[];
  historicalComparison?: HistoricalComparisonSummary;
  evidenceRefs: string[];
  aiExecutiveNarrative?: string;
  explicitLimitations: string[];
  checksNotPerformed: string[];
  runError?: ApiSerializedError;
}

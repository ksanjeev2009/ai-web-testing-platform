/**
 * Typed versioned contracts for Agent 39 — AI Testing Assistant & Report Intelligence Chatbot Agent.
 * Strictly evidence-grounded, tenant-isolated, citation-backed, with deterministic fallback.
 */

import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface AssistantFindingSnapshot {
  id: string;
  sourceAgent: string;
  title: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  verificationStatus?: string;
  evidence?: string;
  remediation?: string;
  target?: string;
}

export interface AssistantRunSnapshot {
  runId: string;
  tenantId: string;
  targetUrl: string;
  status: string;
  createdAt: string;
  durationMs?: number;
  summary?: string;
  releaseDecision?: "GO" | "CONDITIONAL_GO" | "NO_GO";
  findings: AssistantFindingSnapshot[];
  ttfbMs?: number | null;
  lcpMs?: number | null;
  loadMs?: number | null;
}

export interface AssistantCitation {
  type: "run" | "finding" | "agent" | "doc";
  id: string;
  label: string;
}

export interface ProposedTestPlan {
  objective: string;
  target: string;
  preconditions: string[];
  scenarios: string[];
  expectedOutcomes: string[];
  proposedAgentIds: string[];
  unavailableRequests: string[];
  executionLimits: string[];
  successCriteria: string[];
}

export interface AssistantToolAction {
  tool: "list_agents" | "get_run_report" | "compare_runs" | "start_scan" | "cancel_run" | "export_report";
  args: Record<string, string | boolean>;
  requiresConfirmation: boolean;
  reason: string;
}

export interface AssistantModelProvider {
  name: string;
  generate(params: { systemPrompt: string; userMessage: string; contextText: string; maxTokens: number; timeoutMs: number }): Promise<string>;
}

export interface AssistantConversationTurn {
  role: "user" | "assistant";
  content: string;
  at?: string;
}

export interface AssistantInput {
  conversationId?: string;
  tenantId: string;
  userId?: string;
  message: string;
  selectedRunId?: string;
  targetUrl?: string;
  authorization?: TargetAuthorization;
  /** Optional bounded prior conversation turns (redacted before model calls; never leaked across tenants). */
  conversationHistory?: AssistantConversationTurn[];
  /** Authorized tenant runs supplied by backend persistence (filtered again by tenantId!). */
  availableRuns?: AssistantRunSnapshot[];
  /** Optional read-only capability override; defaults to real platform registry. */
  registeredAgents?: AgentDescriptor[];
  /** Optional LLM provider (disabled unless explicitly configured & allowExternalAi=true). */
  modelProvider?: AssistantModelProvider;
  options?: {
    allowExternalAi?: boolean;
    maxTokens?: number;
    timeoutMs?: number;
    userRole?: "owner" | "admin" | "member" | "viewer";
  };
}

export interface AssistantResult {
  schemaVersion: "1.0.0";
  agent: AgentDescriptor;
  conversationId: string;
  tenantId: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  overallStatus: ApiOverallStatus;
  answer: string;
  verifiedFacts: string[];
  hypotheses: string[];
  recommendedNextSteps: string[];
  citations: AssistantCitation[];
  missingInformation: string[];
  proposedTestPlan?: ProposedTestPlan;
  proposedAction?: AssistantToolAction;
  promptInjectionDetected: boolean;
  usedExternalModel: boolean;
  suggestedQuestions: string[];
  runError?: ApiSerializedError;
}

export type { AgentDescriptor, ApiOverallStatus, ApiSerializedError, SpecialistAgent, TargetAuthorization };

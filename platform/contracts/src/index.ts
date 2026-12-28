/**
 * Shared SaaS Platform Contracts (schema v1.0.0).
 * Keeps Agents 1–37, Dataset Service, Evidence Store, Multimodal Eval,
 * Persistence Adapters, and the Web Control Plane cleanly aligned.
 */

export const PLATFORM_SCHEMA_VERSION = "1.0.0" as const;

export interface TenantContext {
  tenantId: string;
  userId: string;
  role: "owner" | "admin" | "member" | "viewer";
}

export interface ProjectRecord {
  id: string;
  tenantId: string;
  name: string;
  authorizedTargets: string[];
  createdAt: string;
}

export type DatasetStatus =
  | "DISCOVERED"
  | "REGISTERED"
  | "ACCESSIBLE"
  | "READY_FOR_EVALUATION"
  | "PARTIALLY_AVAILABLE"
  | "UNAVAILABLE"
  | "REQUIRES_AUTHENTICATION"
  | "BLOCKED_BY_LICENCE_OR_POLICY";

export interface DatasetReference {
  providerId: string;
  datasetId: string;
  datasetVersion: string;
  sourceUri: string;
  licence: string;
  licenceApproved: boolean;
  accessRequirements: "public" | "token_required" | "restricted";
  supportedModalities: Array<"text" | "image" | "audio" | "video" | "document" | "tabular">;
  streamingSupported: boolean;
  status: DatasetStatus;
  sampleLimit: number;
  metadata?: Record<string, string | number | boolean>;
  registeredAt: string;
  tenantId: string;
}

export interface EvidenceArtifact {
  id: string;
  tenantId: string;
  projectId: string;
  runId: string;
  agentId: string;
  kind: "screenshot" | "diff_image" | "report_md" | "report_json" | "log" | "trace" | "dataset_sample";
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  expiresAt: string;
  createdAt: string;
}

export interface CostRecord {
  id: string;
  tenantId: string;
  runId: string;
  agentId: string;
  provider: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedUsd: number;
  recordedAt: string;
}

export interface AuditEvent {
  id: string;
  tenantId: string;
  actorId: string;
  action: string;
  resourceType: "project" | "run" | "dataset" | "evidence" | "agent" | "auth";
  resourceId: string;
  correlationId: string;
  outcome: "allowed" | "denied" | "error";
  detail: string;
  timestamp: string;
}

export interface AgentHealthStatus {
  agentId: string;
  name: string;
  slot: number;
  version?: string;
  capabilities?: string[];
  available: boolean;
  requiresExternalService: boolean;
  checkedAt: string;
  note: string;
}

export interface RunComparisonSummary {
  baselineRunId: string;
  currentRunId: string;
  compatibleTargets: boolean;
  baselineFindingsCount: number;
  currentFindingsCount: number;
  newFindingsCount: number;
  resolvedFindingsCount: number;
  persistentFindingsCount: number;
  durationDeltaMs: number | null;
  verdict: "improved" | "regressed" | "unchanged" | "incompatible";
}

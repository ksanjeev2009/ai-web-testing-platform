/**
 * Agent 25 — Unified 25-Agent Coordinator Agent.
 *
 * Composes Agent 10's unmodified `createDefaultPlatformRegistry()` (Slots 1–9)
 * with new specialist Agents 11–24, plus exposes Slot 10 & Slot 25 metadata,
 * so ALL 25 agents work together under one single SpecialistAgent entrypoint
 * WITHOUT altering a single line of existing Agents 1–10.
 */

import {
  AgentRegistry,
  ORCHESTRATOR_AGENT_DESCRIPTOR,
  createDefaultPlatformRegistry,
  runMasterOrchestration,
  type OrchestratorInput,
  type OrchestratorResult,
  type RunPersistenceStore,
} from "../../orchestrator/src/index.js";
import { AccessibilityTestingAgent } from "../../accessibility/src/index.js";
import { SeoMetadataAgent } from "../../seo-metadata/src/index.js";
import { BrokenLinkCheckerAgent } from "../../link-checker/src/index.js";
import { SchemaContractAgent } from "../../schema-contract/src/index.js";
import { I18nLocalizationAgent } from "../../i18n-localization/src/index.js";
import { DependencyAuditAgent } from "../../dependency-audit/src/index.js";
import { CssLayoutAuditAgent } from "../../css-layout-audit/src/index.js";
import { ErrorLogAnalyzerAgent } from "../../error-log-analyzer/src/index.js";
import { DnsTlsAuditAgent } from "../../dns-tls-audit/src/index.js";
import { EnvConfigAuditAgent } from "../../env-config-audit/src/index.js";
import { RateLimitCacheAgent } from "../../rate-limit-check/src/index.js";
import { WebhookVerifierAgent } from "../../webhook-verifier/src/index.js";
import { DbMigrationLinterAgent } from "../../db-migration-linter/src/index.js";
import {
  ReleaseReadinessAgent,
  type ReleaseReadinessResult,
} from "../../release-readiness/src/index.js";
import type {
  AgentDescriptor,
  SpecialistAgent,
} from "../../api-testing/src/types.js";

export const UNIFIED_COORDINATOR_DESCRIPTOR: AgentDescriptor = {
  id: "agent-25-unified-coordinator",
  name: "Unified 25-Agent Platform Coordinator",
  version: "0.1.0",
  slot: 25,
  description:
    "Single unified coordinator agent unifying Agents 1–24 (existing Agents 1–10 untouched + new Agents 11–24) with optional Release Readiness Gate.",
  capabilities: [
    "unified-25-agent-registry",
    "zero-alteration-agent-1-10-composition",
    "end-to-end-orchestration",
    "release-readiness-gate",
  ],
};

export interface UnifiedCoordinatorInput extends OrchestratorInput {
  /** Optional version label to evaluate via Agent 24 Release Readiness Gate after orchestration. */
  releaseGate?: {
    enabled: boolean;
    versionLabel: string;
    requiredAgentIds?: string[];
    maxAllowedHighFindings?: number;
  };
}

export interface UnifiedCoordinatorResult extends OrchestratorResult {
  coordinator: AgentDescriptor;
  totalPlatformAgents: number;
  allAgentDescriptors: AgentDescriptor[];
  releaseGateResult?: ReleaseReadinessResult;
}

/**
 * Creates a unified registry containing ALL 24 executable agents (Slots 1–9 + 10 + 11–24).
 * Leaves Agents 1–10 completely unmodified.
 */
export function createUnified25AgentRegistry(): AgentRegistry {
  const registry = createDefaultPlatformRegistry();

  // Register Slot 10 metadata reference without overwriting or duplicating its logic
  registry.register({
    descriptor: ORCHESTRATOR_AGENT_DESCRIPTOR,
    dependencies: [],
    available: true,
    retrySafe: false,
    invoke: (input) => runMasterOrchestration(input as OrchestratorInput),
  });

  const a11 = new AccessibilityTestingAgent();
  const a12 = new SeoMetadataAgent();
  const a13 = new BrokenLinkCheckerAgent();
  const a14 = new SchemaContractAgent();
  const a15 = new I18nLocalizationAgent();
  const a16 = new DependencyAuditAgent();
  const a17 = new CssLayoutAuditAgent();
  const a18 = new ErrorLogAnalyzerAgent();
  const a19 = new DnsTlsAuditAgent();
  const a20 = new EnvConfigAuditAgent();
  const a21 = new RateLimitCacheAgent();
  const a22 = new WebhookVerifierAgent();
  const a23 = new DbMigrationLinterAgent();
  const a24 = new ReleaseReadinessAgent();

  const extended: Array<{ agent: SpecialistAgent<unknown, unknown>; retrySafe: boolean }> = [
    { agent: a11 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a12 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a13 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a14 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a15 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a16 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a17 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a18 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a19 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a20 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a21 as SpecialistAgent<unknown, unknown>, retrySafe: false },
    { agent: a22 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a23 as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: a24 as SpecialistAgent<unknown, unknown>, retrySafe: true },
  ];

  for (const { agent, retrySafe } of extended) {
    registry.register({
      descriptor: agent.descriptor,
      dependencies: [],
      available: true,
      retrySafe,
      invoke: (input) => agent.run(input),
    });
  }

  return registry;
}

export class UnifiedPlatformCoordinatorAgent
  implements SpecialistAgent<UnifiedCoordinatorInput, UnifiedCoordinatorResult>
{
  readonly descriptor = UNIFIED_COORDINATOR_DESCRIPTOR;

  constructor(private readonly deps?: { registry?: AgentRegistry; store?: RunPersistenceStore }) {}

  listAllAgents(): AgentDescriptor[] {
    const reg = this.deps?.registry ?? createUnified25AgentRegistry();
    return [...reg.list().map((e) => e.descriptor), this.descriptor].sort((a, b) => a.slot - b.slot);
  }

  async run(input: UnifiedCoordinatorInput): Promise<UnifiedCoordinatorResult> {
    const registry = this.deps?.registry ?? createUnified25AgentRegistry();
    const baseResult = await runMasterOrchestration(input, {
      registry,
      store: this.deps?.store,
    });

    let releaseGateResult: ReleaseReadinessResult | undefined;
    if (input.releaseGate?.enabled && baseResult.workflowState !== "failed" && baseResult.workflowState !== "cancelled") {
      const gateAgent = new ReleaseReadinessAgent();
      const critCount = baseResult.collectedFindings.filter((f) => f.severity === "critical").length;
      const highCount = baseResult.collectedFindings.filter((f) => f.severity === "high").length;
      releaseGateResult = await gateAgent.run({
        authorization: input.authorization,
        versionLabel: input.releaseGate.versionLabel,
        requiredAgentIds: input.releaseGate.requiredAgentIds,
        maxAllowedHighFindings: input.releaseGate.maxAllowedHighFindings,
        criticalFindings: critCount,
        highFindings: highCount,
        agentStatuses: baseResult.agentExecutions.map((e) => ({
          agentId: e.agentId,
          status: e.status === "BLOCKED" || e.status === "NOT_EXECUTED" ? "SKIPPED" : e.status,
        })),
      });
    }

    const allDescriptors = [...registry.list().map((e) => e.descriptor), this.descriptor].sort(
      (a, b) => a.slot - b.slot
    );

    return {
      ...baseResult,
      coordinator: this.descriptor,
      totalPlatformAgents: allDescriptors.length,
      allAgentDescriptors: allDescriptors,
      releaseGateResult,
    };
  }
}

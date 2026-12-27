/**
 * Agent 24 — AI Release Readiness & Policy Gate Agent.
 * Evaluates deterministic GO / CONDITIONAL_GO / NO_GO decisions across agent execution summaries.
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface ReleaseGateAgentStatus {
  agentId: string;
  status: "PASS" | "FAIL" | "ERROR" | "SKIPPED";
}

export interface ReleaseReadinessInput {
  authorization: TargetAuthorization;
  versionLabel: string;
  agentStatuses: ReleaseGateAgentStatus[];
  requiredAgentIds?: string[];
  criticalFindings: number;
  highFindings: number;
  maxAllowedHighFindings?: number;
  allowConditionalWithErrors?: boolean;
}

export interface ReleaseReadinessResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  versionLabel: string;
  decision: "GO" | "CONDITIONAL_GO" | "NO_GO";
  blockers: string[];
  warnings: string[];
  runError?: ApiSerializedError;
}

export const RELEASE_READINESS_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-24-release-readiness",
  name: "AI Release Readiness & Policy Gate Agent",
  version: "0.1.0",
  slot: 24,
  description: "Evaluates deterministic GO / CONDITIONAL_GO / NO_GO release gates across agent results and severity counts.",
  capabilities: ["release-policy-gate", "required-agent-check", "severity-threshold-gate"],
};

export class ReleaseReadinessAgent implements SpecialistAgent<ReleaseReadinessInput, ReleaseReadinessResult> {
  readonly descriptor = RELEASE_READINESS_AGENT_DESCRIPTOR;

  async run(input: ReleaseReadinessInput): Promise<ReleaseReadinessResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        versionLabel: input.versionLabel ?? "unknown",
        decision: "NO_GO",
        blockers: [],
        warnings: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const blockers: string[] = [];
    const warnings: string[] = [];
    const byId = new Map(input.agentStatuses.map((a) => [a.agentId, a.status]));

    if (input.criticalFindings > 0) {
      blockers.push(`${input.criticalFindings} unresolved critical finding(s).`);
    }
    const maxHigh = input.maxAllowedHighFindings ?? 0;
    if (input.highFindings > maxHigh) {
      blockers.push(`${input.highFindings} high finding(s) exceed threshold ${maxHigh}.`);
    }

    for (const reqId of input.requiredAgentIds ?? []) {
      const st = byId.get(reqId);
      if (!st || st === "SKIPPED") blockers.push(`Required agent "${reqId}" did not execute.`);
      else if (st === "FAIL") blockers.push(`Required agent "${reqId}" failed.`);
      else if (st === "ERROR") {
        if (input.allowConditionalWithErrors) warnings.push(`Required agent "${reqId}" errored (conditional).`);
        else blockers.push(`Required agent "${reqId}" errored.`);
      }
    }

    for (const a of input.agentStatuses) {
      if (a.status === "ERROR" && !(input.requiredAgentIds ?? []).includes(a.agentId)) {
        warnings.push(`Optional agent "${a.agentId}" errored.`);
      }
      if (a.status === "FAIL" && !(input.requiredAgentIds ?? []).includes(a.agentId)) {
        warnings.push(`Optional agent "${a.agentId}" reported failures.`);
      }
    }

    const decision: ReleaseReadinessResult["decision"] =
      blockers.length > 0 ? "NO_GO" : warnings.length > 0 ? "CONDITIONAL_GO" : "GO";

    return {
      agent: this.descriptor,
      overallStatus: decision === "NO_GO" ? "FAIL" : "PASS",
      versionLabel: input.versionLabel,
      decision,
      blockers,
      warnings,
    };
  }
}

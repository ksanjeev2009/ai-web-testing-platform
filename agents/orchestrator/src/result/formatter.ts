import type { OrchestratorResult } from "../types.js";

export function formatOrchestratorJson(result: OrchestratorResult): string {
  return JSON.stringify(result, null, 2);
}

export function formatOrchestratorSummary(result: OrchestratorResult): string {
  const lines: string[] = [];
  lines.push(`=== ${result.agent.name} (${result.agent.id} v${result.agent.version}) ===`);
  lines.push(`Run ID:   ${result.runId} (project: ${result.projectId})`);
  lines.push(`State:    ${result.workflowState} | Status: ${result.overallStatus} | ${result.durationMs}ms`);
  lines.push(`Registry: ${result.registeredAgentIds.length} agents registered`);
  for (const e of result.agentExecutions) {
    lines.push(`  - [${e.status}] ${e.agentId} (attempts=${e.attempts}, ${e.durationMs}ms): ${e.summary}`);
  }
  if (result.warnings.length > 0) {
    lines.push("", "Warnings:");
    for (const w of result.warnings) lines.push(`  - ${w}`);
  }
  return lines.join("\n");
}

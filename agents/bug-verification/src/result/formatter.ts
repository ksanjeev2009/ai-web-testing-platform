/**
 * Result formatters for Agent 8 — AI Bug Verification & Quality Assurance Agent.
 */

import type { BugVerificationResult } from "../types.js";

export function formatBugVerificationJson(result: BugVerificationResult): string {
  return JSON.stringify(result, null, 2);
}

export function formatBugVerificationSummary(result: BugVerificationResult): string {
  const lines: string[] = [];
  lines.push(`=== ${result.agent.name} (${result.agent.id} v${result.agent.version}) ===`);
  lines.push(`Run ID:   ${result.runId}`);
  lines.push(`Status:   ${result.overallStatus}`);
  lines.push(`Total:    ${result.totalFindings} findings (${result.durationMs}ms)`);
  lines.push(
    `Verdicts: reproduced=${result.countsByStatus.reproduced} | not_reproduced=${result.countsByStatus.not_reproduced} | inconclusive=${result.countsByStatus.inconclusive} | duplicate_candidate=${result.countsByStatus.duplicate_candidate} | blocked=${result.countsByStatus.blocked} | pending=${result.countsByStatus.pending}`
  );
  if (result.runError) {
    lines.push(`RunError: [${result.runError.code}] ${result.runError.message}`);
  }
  for (const r of result.results) {
    lines.push(`  - [${r.status}] (${r.severity}) ${r.findingId}: ${r.title}`);
    lines.push(`    Summary: ${r.summary}`);
  }
  return lines.join("\n");
}

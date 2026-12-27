/**
 * Result formatters for Agent 6 — AI Security & Privacy Testing Agent.
 */

import type { SecurityPrivacyResult } from "../types.js";

export function formatSecurityPrivacyJson(result: SecurityPrivacyResult): string {
  return JSON.stringify(result, null, 2);
}

export function formatSecurityPrivacySummary(result: SecurityPrivacyResult): string {
  const lines: string[] = [];
  lines.push(`=== ${result.agent.name} (${result.agent.id} v${result.agent.version}) ===`);
  lines.push(`Run ID:   ${result.runId}`);
  lines.push(`Target:   ${result.sanitizedTarget} (${result.targetService})`);
  lines.push(`Status:   ${result.overallStatus}`);
  lines.push(
    `Score:    ${result.scoreSummary.score}/100 (Grade ${result.scoreSummary.grade}, failOn>=${result.scoreSummary.failOnSeverity})`
  );
  lines.push(
    `Checks:   ${result.totalChecks} total | ${result.passedChecks} passed | ${result.failedChecks} failed | ${result.skippedChecks} skipped | ${result.errorChecks} error`
  );
  lines.push(
    `Traffic:  ${result.requestsSent} sent | ${result.blockedRequests} blocked | ${result.durationMs}ms`
  );

  if (result.runError) {
    lines.push(`RunError: [${result.runError.code}] ${result.runError.message}`);
  }

  const actionable = result.findings.filter((f) => f.status === "FAIL" || f.status === "ERROR");
  if (actionable.length > 0) {
    lines.push("", "Findings (FAIL/ERROR):");
    for (const f of actionable) {
      lines.push(
        `  - [${f.status}] [${f.severity.toUpperCase()}] [${f.disposition}] ${f.title} (${f.target})`
      );
      lines.push(`    Evidence: ${f.evidence}`);
      lines.push(`    Fix:      ${f.remediation}`);
    }
  }

  return lines.join("\n");
}

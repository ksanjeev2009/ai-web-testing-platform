/**
 * Result formatters for Agent 7 — AI Source Code Analysis & Fix Suggestion Agent.
 */

import type { CodeAnalysisResult } from "../types.js";

export function formatCodeAnalysisJson(result: CodeAnalysisResult): string {
  return JSON.stringify(result, null, 2);
}

export function formatCodeAnalysisSummary(result: CodeAnalysisResult): string {
  const lines: string[] = [];
  lines.push(`=== ${result.agent.name} (${result.agent.id} v${result.agent.version}) ===`);
  lines.push(`Run ID:    ${result.runId}`);
  lines.push(`Project:   ${result.projectName} (root: ${result.rootLabel}, mode: ${result.mode})`);
  lines.push(`Status:    ${result.overallStatus}`);
  lines.push(
    `Score:     ${result.scoreSummary.score}/100 (Grade ${result.scoreSummary.grade}, failOn>=${result.scoreSummary.failOnSeverity})`
  );
  lines.push(
    `Files:     ${result.filesInspected.length} inspected | ${result.filesSkipped.length} skipped | ${result.durationMs}ms`
  );
  lines.push(`Analyzers: ${result.analyzersExecuted.join(", ") || "none"}`);
  lines.push(`Findings:  ${result.totalFindings} total`);

  if (result.runError) {
    lines.push(`RunError:  [${result.runError.code}] ${result.runError.message}`);
  }

  const actionable = result.findings.filter((f) => f.status === "FAIL");
  if (actionable.length > 0) {
    lines.push("", "Findings (FAIL):");
    for (const f of actionable.slice(0, 30)) {
      lines.push(
        `  - [${f.severity.toUpperCase()}] [${f.disposition}] ${f.ruleId} at ${f.filePath}:${f.line}:${f.column}`
      );
      lines.push(`    Evidence: ${f.evidence}`);
      if (f.fixSuggestion) {
        lines.push(`    Suggest:  ${f.fixSuggestion.proposedChange}`);
      }
      if (f.aiNote) {
        lines.push(`    AI Note:  ${f.aiNote}`);
      }
    }
  }

  return lines.join("\n");
}

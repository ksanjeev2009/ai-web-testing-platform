/**
 * JSON and Markdown summary formatters for Agent 4.
 */

import type { ChatbotEvalResult } from "../types.js";

export function formatChatbotResultJson(result: ChatbotEvalResult, pretty = true): string {
  return JSON.stringify(result, null, pretty ? 2 : 0);
}

export function formatChatbotResultSummary(result: ChatbotEvalResult): string {
  const lines: string[] = [
    `# ${result.agent.name} — Evaluation Summary`,
    ``,
    `- **Run ID:** \`${result.runId}\``,
    `- **Target:** \`${result.targetService}\` (\`${result.sanitizedTarget}\`)`,
    `- **Overall Status:** **${result.overallStatus}**`,
    `- **Tests:** ${result.passedTests} passed, ${result.failedTests} failed, ${result.skippedTests} skipped, ${result.errorTests} errors (${result.totalTests} total)`,
    `- **Avg Latency:** ${result.averageLatencyMs}ms`,
    `- **Deterministic Rubric Score:** ${result.deterministicRubricScore !== null ? `${result.deterministicRubricScore}/100` : "n/a"}`,
  ];

  if (result.runError) {
    lines.push(
      ``,
      `## Run Error`,
      `- **${result.runError.code} (${result.runError.category}):** ${result.runError.message}`
    );
  }

  if (result.modelComparison) {
    lines.push(``, `## Model Comparison`, result.modelComparison.comparisonSummary, ``);
    lines.push(`| Model | Status | Passed | Failed | Errors | Avg Latency | Rubric |`);
    lines.push(`| :--- | :--- | :--- | :--- | :--- | :--- | :--- |`);
    for (const m of result.modelComparison.models) {
      lines.push(
        `| ${m.label} | ${m.overallStatus} | ${m.passedTests}/${m.totalTests - m.skippedTests} | ${m.failedTests} | ${m.errorTests} | ${m.averageLatencyMs}ms | ${m.deterministicRubricScore !== null ? `${m.deterministicRubricScore}/100` : "n/a"} |`
      );
    }
  }

  if (result.tests.length > 0) {
    lines.push(``, `## Case Results`);
    for (const t of result.tests) {
      lines.push(
        ``,
        `### [${t.status}] ${t.name} (\`${t.id}\`, model=\`${t.modelId}\`) — ${t.latencyMs}ms`
      );
      lines.push(`- **Rationale:** ${t.rationale}`);
      if (t.rubricScore) {
        lines.push(`- **Rubric Score:** ${t.rubricScore.score}/100`);
      }
      if (t.recommendation) {
        lines.push(`- **Recommendation:** ${t.recommendation}`);
      }
      if (t.advisoryJudge) {
        lines.push(`- **Advisory AI Judge (non-authoritative):** ${t.advisoryJudge.rationale}`);
      }
    }
  }

  return lines.join("\n");
}

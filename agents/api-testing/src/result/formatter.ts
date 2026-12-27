/**
 * JSON and Markdown summary formatters for Agent 2.
 */

import type { ApiTestRunResult } from "../types.js";

export function formatApiResultJson(result: ApiTestRunResult, pretty = true): string {
  return JSON.stringify(result, null, pretty ? 2 : 0);
}

export function formatApiResultSummary(result: ApiTestRunResult): string {
  const lines: string[] = [
    `# ${result.agent.name} — Run Summary`,
    ``,
    `- **Run ID:** \`${result.runId}\``,
    `- **Service:** \`${result.targetService}\` (\`${result.targetUrl}\`)`,
    `- **Overall Status:** **${result.overallStatus}**`,
    `- **Tests:** ${result.passedTests} passed, ${result.failedTests} failed, ${result.skippedTests} skipped, ${result.errorTests} errors (${result.totalTests} total)`,
    `- **Requests:** ${result.requestsSent} sent, ${result.blockedRequests} blocked`,
    `- **Duration:** ${result.durationMs}ms`,
  ];

  if (result.runError) {
    lines.push(
      ``,
      `## Run Error`,
      `- **${result.runError.code} (${result.runError.category}):** ${result.runError.message}`
    );
  }

  if (result.tests.length > 0) {
    lines.push(``, `## Test Results`);
    for (const t of result.tests) {
      lines.push(
        ``,
        `### [${t.status}] ${t.method} ${t.name} (\`${t.id}\`) — ${t.durationMs}ms`
      );
      lines.push(`- **Endpoint:** \`${t.endpoint}\``);
      lines.push(
        `- **Status:** expected \`[${t.expectedStatus.join(", ")}]\`, actual \`${t.actualStatus ?? "none"}\``
      );
      lines.push(`- **Expected:** ${t.expectedBehavior}`);
      lines.push(`- **Actual:** ${t.actualBehavior}`);
      if (t.failureExplanation) {
        lines.push(`- **Explanation:** ${t.failureExplanation}`);
      }
      if (t.recommendation) {
        lines.push(`- **Recommendation:** ${t.recommendation}`);
      }
      if (t.error) {
        lines.push(`- **Error:** \`${t.error.code}\` (${t.error.category}) — ${t.error.message}`);
      }
    }
  }

  return lines.join("\n");
}

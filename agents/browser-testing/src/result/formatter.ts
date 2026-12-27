/**
 * Human-readable and JSON result formatters for Agent 1.
 */

import type { BrowserTestRunResult } from "../types.js";

export function formatRunResultJson(result: BrowserTestRunResult, pretty = true): string {
  return JSON.stringify(result, null, pretty ? 2 : 0);
}

export function formatRunResultSummary(result: BrowserTestRunResult): string {
  const lines: string[] = [
    `# ${result.agent.name} — Run Summary`,
    ``,
    `- **Run ID:** \`${result.runId}\``,
    `- **Target:** \`${result.targetUrl}\``,
    `- **Overall Status:** **${result.overallStatus}**`,
    `- **Tests:** ${result.passedTests} passed, ${result.failedTests} failed, ${result.errorTests} errors (${result.totalTests} total)`,
    `- **Duration:** ${result.durationMs}ms`,
    `- **Cleanup:** browserLaunched=${result.cleanup.browserLaunched}, browserClosed=${result.cleanup.browserClosed}, contexts=${result.cleanup.contextsClosed}/${result.cleanup.contextsOpened}`,
  ];

  if (result.runError) {
    lines.push(``, `## Run Error`, `- **${result.runError.code}:** ${result.runError.message}`);
  }

  if (result.tests.length > 0) {
    lines.push(``, `## Test Results`);
    for (const test of result.tests) {
      lines.push(``, `### [${test.status}] ${test.name} (\`${test.id}\`) — ${test.durationMs}ms`);
      lines.push(`- **Description:** ${test.description}`);
      if (test.diagnostics.httpStatus !== null && test.diagnostics.httpStatus !== undefined) {
        lines.push(`- **HTTP Status:** ${test.diagnostics.httpStatus}`);
      }
      if (test.diagnostics.pageTitle) {
        lines.push(`- **Title:** ${test.diagnostics.pageTitle}`);
      }
      if (test.expectedBehavior) {
        lines.push(`- **Expected:** ${test.expectedBehavior}`);
      }
      if (test.actualBehavior) {
        lines.push(`- **Actual:** ${test.actualBehavior}`);
      }
      if (test.error) {
        lines.push(`- **Error (${test.error.code}):** ${test.error.message}`);
      }
      if (test.diagnostics.screenshots.length > 0) {
        lines.push(
          `- **Screenshots:** ${test.diagnostics.screenshots.map((s) => `\`${s.relativePath}\``).join(", ")}`
        );
      }
      if (test.aiAnalysis) {
        lines.push(`- **AI Analysis (advisory only):** ${test.aiAnalysis.summary}`);
      }
    }
  }

  return lines.join("\n");
}

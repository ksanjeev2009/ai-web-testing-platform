/**
 * JSON and Markdown summary formatters for Agent 3.
 */

import type { UploadTestRunResult } from "../types.js";

export function formatUploadResultJson(result: UploadTestRunResult, pretty = true): string {
  return JSON.stringify(result, null, pretty ? 2 : 0);
}

export function formatUploadResultSummary(result: UploadTestRunResult): string {
  const lines: string[] = [
    `# ${result.agent.name} — Run Summary`,
    ``,
    `- **Run ID:** \`${result.runId}\``,
    `- **Service:** \`${result.targetService}\` (\`${result.targetUrl}\`)`,
    `- **Overall Status:** **${result.overallStatus}**`,
    `- **Tests:** ${result.passedTests} passed, ${result.failedTests} failed, ${result.skippedTests} skipped, ${result.errorTests} errors (${result.totalTests} total)`,
    `- **Requests:** ${result.requestsSent} sent, ${result.blockedRequests} blocked`,
    `- **Temp Cleanup:** created=${result.tempCleanup.tempDirCreated}, removed=${result.tempCleanup.tempDirRemoved}`,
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
        `### [${t.status}] ${t.name} (\`${t.id}\`, category=\`${t.category}\`) — ${t.durationMs}ms`
      );
      lines.push(`- **Endpoint:** \`${t.method} ${t.endpoint}\``);
      lines.push(
        `- **Status:** expected \`[${t.expectedStatus.join(", ")}]\`, actual \`${t.actualStatus ?? "none"}\``
      );
      if (t.files.length > 0) {
        lines.push(
          `- **Files:** ${t.files
            .map((f) => `\`${f.sanitizedFilename}\` (${f.sizeBytes}B, ${f.declaredContentType})`)
            .join(", ")}`
        );
      }
      lines.push(`- **Expected:** ${t.expectedBehavior}`);
      lines.push(`- **Actual:** ${t.actualBehavior}`);
      if (t.failureExplanation) {
        lines.push(`- **Explanation:** ${t.failureExplanation}`);
      }
      if (t.recommendation) {
        lines.push(`- **Recommendation:** ${t.recommendation}`);
      }
      if (t.evidence.length > 0) {
        lines.push(
          `- **Evidence:** ${t.evidence.map((e) => `${e.kind}:${e.label} [${e.status}]`).join(", ")}`
        );
      }
      if (t.error) {
        lines.push(`- **Error:** \`${t.error.code}\` (${t.error.category}) — ${t.error.message}`);
      }
    }
  }

  return lines.join("\n");
}

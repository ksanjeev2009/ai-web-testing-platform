/**
 * JSON and Markdown summary formatters for Agent 5.
 */

import type { PerformanceTestRunResult } from "../types.js";

export function formatPerformanceResultJson(result: PerformanceTestRunResult, pretty = true): string {
  return JSON.stringify(result, null, pretty ? 2 : 0);
}

export function formatPerformanceResultSummary(result: PerformanceTestRunResult): string {
  const lines: string[] = [
    `# ${result.agent.name} — Performance Summary`,
    ``,
    `- **Run ID:** \`${result.runId}\``,
    `- **Target:** \`${result.targetService}\` (\`${result.sanitizedTarget}\`)`,
    `- **Overall Status:** **${result.overallStatus}**`,
    `- **Checks:** ${result.passedTests} passed, ${result.failedTests} failed, ${result.skippedTests} skipped, ${result.errorTests} errors (${result.totalTests} total)`,
    `- **Total Requests Attempted:** ${result.totalRequestsAttempted} (blocked: ${result.blockedRequests})`,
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
      const lat = t.metrics.latency;
      lines.push(
        ``,
        `### [${t.status}] ${t.name} (\`${t.id}\`, profile=\`${t.profile}\`) — ${t.durationMs}ms`
      );
      lines.push(`- **Endpoint:** \`${t.method} ${t.endpoint}\``);
      lines.push(
        `- **Samples:** ${t.metrics.successfulRequests}/${t.metrics.attemptedRequests} ok, timeouts=${t.metrics.timeoutCount}, errorRate=${t.metrics.errorRate}, bytes=${t.metrics.totalBytesTransferred}`
      );
      lines.push(
        `- **Latency (ms):** min=${lat.minMs ?? "n/a"}, avg=${lat.avgMs ?? "n/a"}, p50=${lat.p50Ms ?? "n/a"}, p95=${lat.p95Ms ?? "n/a"}, p99=${lat.p99Ms ?? "n/a"}, max=${lat.maxMs ?? "n/a"}`
      );
      if (t.metrics.throughputRps !== null) {
        lines.push(`- **Throughput:** ${t.metrics.throughputRps} req/s`);
      }
      if (t.metrics.browser) {
        const b = t.metrics.browser;
        lines.push(
          `- **Browser (ms):** nav=${b.navigationDurationMs ?? "n/a"}, dcl=${b.domContentLoadedMs ?? "n/a"}, load=${b.loadEventMs ?? "n/a"}, fcp=${b.fcpMs ?? "n/a"}, lcp=${b.lcpMs ?? "n/a"}, cls=${b.cls ?? "n/a"}, inp=${b.inpMs ?? "n/a"}`
        );
        lines.push(
          `- **Resources:** ${b.resourceCount} total, ${b.totalTransferBytes} bytes, failed=${b.failedResourceCount}, duplicates=${b.duplicateResourceUrls.length}`
        );
        if (b.unavailableMetrics.length > 0) {
          lines.push(`- **Unavailable Metrics:** ${b.unavailableMetrics.join(", ")}`);
        }
      }
      if (t.baselineComparison) {
        lines.push(`- **Baseline Comparison:** ${t.baselineComparison.summary}`);
      }
      if (t.findings.length > 0) {
        lines.push(
          `- **Findings:** ${t.findings
            .map((f) => `[${f.severity}/${f.confidence}] ${f.description}`)
            .join(" | ")}`
        );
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

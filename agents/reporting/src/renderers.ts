/**
 * Safe report renderers: JSON, Markdown, and strictly HTML-escaped summary.
 */

import type { ReportResult } from "./types.js";

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderReportJson(report: ReportResult): string {
  return JSON.stringify(report, null, 2);
}

export function renderReportMarkdown(report: ReportResult): string {
  const s = report.executiveSummary;
  const lines: string[] = [];
  lines.push(`# AI Web App Testing Report`);
  lines.push(`- **Report ID:** \`${report.reportId}\` (schema v${report.schemaVersion})`);
  if (report.projectId) lines.push(`- **Project:** \`${report.projectId}\``);
  if (report.testRunId) lines.push(`- **Test Run:** \`${report.testRunId}\``);
  lines.push(`- **Overall Status:** \`${s.overallStatus}\``);
  lines.push(`- **Headline:** ${s.headline}`);
  lines.push(
    `- **Checks:** ${s.totalChecks} total | ${s.passedChecks} passed | ${s.failedChecks} failed | ${s.skippedChecks} skipped | ${s.errorChecks} error`
  );
  lines.push(
    `- **Findings:** ${report.technicalFindings.length} total (${s.verifiedFindingsCount} verified reproduced, ${s.unverifiedFindingsCount} unverified/other, ${s.criticalCount} critical, ${s.highCount} high)`
  );

  if (report.aiExecutiveNarrative) {
    lines.push("", "## AI Narrative Summary (Advisory Only)", report.aiExecutiveNarrative);
  }

  lines.push("", "## Agents");
  for (const a of report.agentSections) {
    lines.push(`- **${a.agentName}** (\`${a.agentId}\`): \`${a.status}\`${a.summary ? ` — ${a.summary}` : ""}`);
  }

  if (report.recommendations.length > 0) {
    lines.push("", "## Prioritized Recommendations");
    for (const r of report.recommendations) {
      lines.push(`- **[${r.priority}]** ${r.title} — ${r.suggestedNextStep}`);
    }
  }

  if (report.historicalComparison) {
    const h = report.historicalComparison;
    lines.push(
      "",
      "## Historical Comparison",
      `- Baseline: \`${h.baselineRunId}\` (${h.baselineTimestamp})`,
      `- New: ${h.newFindings.length} | Recurring: ${h.recurringFindings.length} | Not observed: ${h.notObservedFindings.length}`
    );
  }

  lines.push("", "## Limitations");
  for (const lim of report.explicitLimitations) lines.push(`- ${lim}`);

  return lines.join("\n");
}

export function renderSafeHtmlSummary(report: ReportResult): string {
  const s = report.executiveSummary;
  const rows = report.technicalFindings
    .map(
      (f) =>
        `<tr><td>${escapeHtml(f.severity)}</td><td>${escapeHtml(f.verificationLabel)}</td><td>${escapeHtml(f.title)}</td><td>${escapeHtml(f.evidence ?? "")}</td></tr>`
    )
    .join("");
  return `<section data-report-id="${escapeHtml(report.reportId)}"><h1>${escapeHtml(s.headline)}</h1><p>Status: ${escapeHtml(s.overallStatus)}</p><table><thead><tr><th>Severity</th><th>Verification</th><th>Title</th><th>Evidence</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

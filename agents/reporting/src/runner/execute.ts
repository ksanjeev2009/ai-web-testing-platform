/**
 * Execution runner for Agent 9 — AI Reporting & Recommendations Agent.
 */

import { randomUUID } from "node:crypto";
import { sanitizeText } from "../../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../../api-testing/src/index.js";
import { compareHistoricalRuns } from "../compare.js";
import { buildRecommendations } from "../recommendations.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  FindingSeverity,
  ReportFindingRecord,
  ReportInput,
  ReportOverallStatus,
  ReportResult,
  SeverityGroupSummary,
  TechnicalFindingEntry,
} from "../types.js";

export const REPORTING_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-09-reporting",
  name: "AI Reporting & Recommendations Agent",
  version: "0.1.0",
  slot: 9,
  description:
    "Aggregates verified and raw results from Agents 1–8 into grounded executive, technical, severity-grouped, historical, Markdown, JSON, and safe HTML reports.",
  capabilities: [
    "executive-summary-generation",
    "technical-and-severity-grouping",
    "historical-run-comparison",
    "evidence-linked-recommendations",
    "markdown-json-safe-html-renderers",
    "deterministic-ai-fallback",
  ],
};

const SEVERITIES: FindingSeverity[] = ["critical", "high", "medium", "low", "info"];

function sanitizeFinding(raw: ReportFindingRecord): ReportFindingRecord {
  return {
    ...raw,
    id: sanitizeText(raw.id, 100),
    sourceAgent: sanitizeText(raw.sourceAgent, 80),
    title: sanitizeText(raw.title, 200),
    target: raw.target ? sanitizeText(raw.target, 200) : undefined,
    errorSignature: raw.errorSignature ? sanitizeText(raw.errorSignature, 160) : undefined,
    expected: raw.expected ? sanitizeText(raw.expected, 240) : undefined,
    actual: raw.actual ? sanitizeText(raw.actual, 240) : undefined,
    evidence: raw.evidence ? sanitizeText(raw.evidence, 280) : undefined,
    remediation: raw.remediation ? sanitizeText(raw.remediation, 280) : undefined,
    reproductionSteps: raw.reproductionSteps?.map((s) => sanitizeText(s, 220)).slice(0, 15),
    evidenceRefs: raw.evidenceRefs?.map((r) => sanitizeText(r, 200)).slice(0, 15),
  };
}

function determineReportStatus(input: ReportInput): ReportOverallStatus {
  if (input.agentRuns.length === 0 && input.findings.length === 0) return "empty";

  const hasFail = input.agentRuns.some((a) => a.status === "FAIL") ||
    input.findings.some((f) => f.verificationStatus === "reproduced");
  const hasError = input.agentRuns.some((a) => a.status === "ERROR");
  const hasBlocked = input.agentRuns.some((a) => a.status === "BLOCKED");
  const hasSkippedOrUnexecuted = input.agentRuns.some(
    (a) => a.status === "SKIPPED" || a.status === "NOT_EXECUTED"
  );
  const hasPass = input.agentRuns.some((a) => a.status === "PASS");

  if (input.agentRuns.length > 0 && input.agentRuns.every((a) => a.status === "BLOCKED")) {
    return "blocked";
  }
  if (hasFail) return "fail";
  if (hasError || (hasPass && (hasBlocked || hasSkippedOrUnexecuted))) return "partial";
  if (hasBlocked || hasSkippedOrUnexecuted) return "blocked";
  if (input.findings.some((f) => f.severity === "high" || f.severity === "critical")) {
    return "pass_with_warnings";
  }
  return "pass";
}

export async function generateReport(input: ReportInput): Promise<ReportResult> {
  const reportId = input.reportId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const maxFindings = Math.min(Math.max(input.options?.maxFindings ?? 250, 1), 1000);

  if (!input || !Array.isArray(input.agentRuns) || !Array.isArray(input.findings)) {
    return {
      schemaVersion: "1.0.0",
      reportId,
      agent: REPORTING_AGENT_DESCRIPTOR,
      projectId: input?.projectId,
      testRunId: input?.testRunId,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      overallStatus: "ERROR",
      executiveSummary: {
        projectId: input?.projectId,
        testRunId: input?.testRunId,
        overallStatus: "empty",
        totalAgentsConfigured: 0,
        agentsExecuted: 0,
        agentsFailed: 0,
        agentsSkippedOrBlocked: 0,
        totalChecks: 0,
        passedChecks: 0,
        failedChecks: 0,
        skippedChecks: 0,
        errorChecks: 0,
        verifiedFindingsCount: 0,
        unverifiedFindingsCount: 0,
        criticalCount: 0,
        highCount: 0,
        headline: "Invalid report input.",
      },
      agentSections: [],
      severityGroups: [],
      technicalFindings: [],
      recommendations: [],
      evidenceRefs: [],
      explicitLimitations: ["Report generation failed validation."],
      checksNotPerformed: ["All reporting sections"],
      runError: serializeApiError(
        new ApiAgentError("INVALID_CONFIG", "validation", "agentRuns and findings must be arrays.")
      ),
    };
  }

  // Merge Agent 8 verification statuses onto matching findings by ID
  const verificationById = new Map(
    (input.verificationResult?.results ?? []).map((r) => [r.findingId, r.status])
  );

  // Deduplicate by finding ID
  const seenIds = new Set<string>();
  const mergedFindings: ReportFindingRecord[] = [];
  for (const raw of input.findings) {
    if (!raw?.id || seenIds.has(raw.id)) continue;
    seenIds.add(raw.id);
    const clean = sanitizeFinding(raw);
    const verifiedStatus = verificationById.get(clean.id) ?? clean.verificationStatus;
    mergedFindings.push({ ...clean, verificationStatus: verifiedStatus });
    if (mergedFindings.length >= maxFindings) break;
  }

  const reportStatus = determineReportStatus({ ...input, findings: mergedFindings });

  const totalChecks = input.agentRuns.reduce((s, a) => s + (a.totalChecks ?? 0), 0);
  const passedChecks = input.agentRuns.reduce((s, a) => s + (a.passedChecks ?? 0), 0);
  const failedChecks = input.agentRuns.reduce((s, a) => s + (a.failedChecks ?? 0), 0);
  const skippedChecks = input.agentRuns.reduce((s, a) => s + (a.skippedChecks ?? 0), 0);
  const errorChecks = input.agentRuns.reduce((s, a) => s + (a.errorChecks ?? 0), 0);

  const agentsExecuted = input.agentRuns.filter(
    (a) => a.status === "PASS" || a.status === "FAIL" || a.status === "ERROR"
  ).length;
  const agentsFailed = input.agentRuns.filter((a) => a.status === "FAIL" || a.status === "ERROR").length;
  const agentsSkippedOrBlocked = input.agentRuns.filter(
    (a) => a.status === "SKIPPED" || a.status === "BLOCKED" || a.status === "NOT_EXECUTED"
  ).length;

  const verifiedFindingsCount = mergedFindings.filter((f) => f.verificationStatus === "reproduced").length;
  const unverifiedFindingsCount = mergedFindings.length - verifiedFindingsCount;
  const criticalCount = mergedFindings.filter((f) => f.severity === "critical").length;
  const highCount = mergedFindings.filter((f) => f.severity === "high").length;

  const severityGroups: SeverityGroupSummary[] = SEVERITIES.map((sev) => {
    const group = mergedFindings.filter((f) => f.severity === sev);
    const verified = group.filter((f) => f.verificationStatus === "reproduced").length;
    return {
      severity: sev,
      total: group.length,
      verified,
      unverified: group.length - verified,
      findingIds: group.map((f) => f.id),
    };
  });

  const technicalFindings: TechnicalFindingEntry[] = mergedFindings.map((f) => ({
    ...f,
    verificationLabel: f.verificationStatus ?? "unverified",
    possibleCauseNote:
      f.verificationStatus === "reproduced"
        ? "Reproduced deterministically; root cause requires code/runtime inspection."
        : "Hypothesis only — finding has not been reproduced deterministically.",
  }));

  const recommendations = buildRecommendations(mergedFindings);
  const historicalComparison = input.historicalBaseline
    ? compareHistoricalRuns(input.historicalBaseline, mergedFindings, input.currentPerformanceP95Ms)
    : undefined;

  const evidenceRefs = Array.from(
    new Set(mergedFindings.flatMap((f) => f.evidenceRefs ?? []))
  ).slice(0, 100);

  const headline =
    reportStatus === "empty"
      ? "No test runs or findings were supplied."
      : reportStatus === "fail"
        ? `Run failed with ${verifiedFindingsCount} verified reproduced bug(s) and ${agentsFailed} failing/errored agent(s).`
        : reportStatus === "partial"
          ? `Run partially completed (${agentsExecuted}/${input.agentRuns.length} executed; ${agentsSkippedOrBlocked} skipped/blocked).`
          : reportStatus === "blocked"
            ? "Run blocked — checks could not execute."
            : reportStatus === "pass_with_warnings"
              ? `Executed checks passed with ${criticalCount + highCount} unverified high/critical warning(s).`
              : "All executed checks passed with zero blocking findings.";

  const executiveSummary = {
    projectId: input.projectId,
    testRunId: input.testRunId,
    overallStatus: reportStatus,
    totalAgentsConfigured: input.agentRuns.length,
    agentsExecuted,
    agentsFailed,
    agentsSkippedOrBlocked,
    totalChecks,
    passedChecks,
    failedChecks,
    skippedChecks,
    errorChecks,
    verifiedFindingsCount,
    unverifiedFindingsCount,
    criticalCount,
    highCount,
    headline,
  };

  let aiExecutiveNarrative: string | undefined;
  if (input.options?.allowExternalAi === true && input.advisor) {
    try {
      const text = await input.advisor.summarize(
        Object.freeze({ executiveSummary, severityGroups, recommendations })
      );
      if (typeof text === "string" && text.trim()) {
        aiExecutiveNarrative = sanitizeText(text, 800);
      }
    } catch {
      // Deterministic fallback: report remains valid even if optional AI fails.
    }
  }

  const overallStatus: ApiOverallStatus =
    reportStatus === "fail"
      ? "FAIL"
      : reportStatus === "blocked" || reportStatus === "empty"
        ? "SKIPPED"
        : "PASS";

  return {
    schemaVersion: "1.0.0",
    reportId,
    agent: REPORTING_AGENT_DESCRIPTOR,
    projectId: input.projectId,
    testRunId: input.testRunId,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    overallStatus,
    executiveSummary,
    agentSections: input.agentRuns,
    severityGroups,
    technicalFindings,
    recommendations,
    historicalComparison,
    evidenceRefs,
    aiExecutiveNarrative,
    explicitLimitations: [
      "Reports reflect only supplied or executed agent outputs; zero metrics are fabricated for unexecuted agents.",
      "No database/object-storage persistence is wired yet (Supabase schema not yet created in this repo).",
      "Core reporting is deterministic and requires no LLM API key.",
    ],
    checksNotPerformed: [
      "PDF export (not needed; Markdown, JSON, and safe HTML string renderers are provided)",
      ...(aiExecutiveNarrative ? [] : ["Optional AI narrative generation"]),
    ],
  };
}

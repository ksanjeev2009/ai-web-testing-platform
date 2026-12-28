/**
 * Findings extractor converting real outputs from Agents 1–7 into Agent 8 & Agent 9 records.
 */

import { fromCodeFinding, fromSecurityFinding } from "../../bug-verification/src/index.js";
import type { BugFindingInput } from "../../bug-verification/src/types.js";
import type { ReportFindingRecord } from "../../reporting/src/types.js";
import type { SecurityFinding } from "../../security-privacy/src/types.js";
import type { CodeFinding } from "../../code-analysis/src/types.js";

export interface ExtractedFindings {
  bugInputs: BugFindingInput[];
  reportRecords: ReportFindingRecord[];
}

export function extractFindingsFromAgentOutput(
  agentId: string,
  output: unknown
): ExtractedFindings {
  const bugInputs: BugFindingInput[] = [];
  const reportRecords: ReportFindingRecord[] = [];
  if (!output || typeof output !== "object") return { bugInputs, reportRecords };

  const obj = output as Record<string, unknown>;
  const runId = typeof obj.runId === "string" ? obj.runId : undefined;

  if (agentId === "agent-06-security-privacy" && Array.isArray(obj.findings)) {
    for (const f of obj.findings as SecurityFinding[]) {
      if (f.status !== "FAIL") continue;
      bugInputs.push(fromSecurityFinding(f, runId));
      reportRecords.push({
        id: f.id,
        sourceAgent: agentId,
        title: f.title,
        severity: f.severity,
        confidence: f.confidence,
        target: f.target,
        errorSignature: f.checkId,
        evidence: f.evidence,
        remediation: f.remediation,
        reproductionSteps: [f.reproductionSteps],
      });
    }
    return { bugInputs, reportRecords };
  }

  if (agentId === "agent-07-code-analysis" && Array.isArray(obj.findings)) {
    const rootDir = typeof obj.rootDir === "string" ? obj.rootDir : undefined;
    for (const f of obj.findings as CodeFinding[]) {
      if (f.status !== "FAIL") continue;
      if (rootDir) bugInputs.push(fromCodeFinding(f, rootDir, runId));
      else {
        bugInputs.push({
          id: f.id,
          sourceAgent: agentId,
          sourceRunId: runId,
          title: f.title,
          severity: f.severity,
          confidence: f.confidence,
          target: `${f.filePath}:${f.line}`,
          errorSignature: f.ruleId,
          actual: f.evidence,
          mode: "evidence_only",
        });
      }
      reportRecords.push({
        id: f.id,
        sourceAgent: agentId,
        title: f.title,
        severity: f.severity,
        confidence: f.confidence,
        target: `${f.filePath}:${f.line}`,
        errorSignature: f.ruleId,
        evidence: f.evidence,
        remediation: f.fixSuggestion?.proposedChange ?? f.remediation,
      });
    }
    return { bugInputs, reportRecords };
  }

  if (agentId === "agent-38-website-performance-intel" && Array.isArray(obj.findings)) {
    for (const f of obj.findings as Array<Record<string, unknown>>) {
      const id = String(f.id ?? `perf-intel-${reportRecords.length + 1}`);
      const sevRaw = String(f.severity ?? "medium");
      const severity = (["critical", "high", "medium", "low", "info"].includes(sevRaw) ? sevRaw : "medium") as ReportFindingRecord["severity"];
      const confRaw = String(f.confidence ?? "medium");
      const confidence = (["high", "medium", "low"].includes(confRaw) ? confRaw : "medium") as ReportFindingRecord["confidence"];
      const summary = String(f.summary ?? "Performance bottleneck detected");
      const target = typeof f.affectedTarget === "string" ? f.affectedTarget : undefined;
      const evidence = f.measuredValue !== undefined ? `${String(f.measuredValue)}${String(f.unit ?? "")}` : summary;
      const recs = Array.isArray(f.recommendations) ? f.recommendations.map(String) : [];
      const repro = typeof f.reproductionSteps === "string" ? [f.reproductionSteps] : undefined;
      bugInputs.push({
        id,
        sourceAgent: agentId,
        sourceRunId: runId,
        title: summary,
        severity,
        confidence,
        target,
        errorSignature: String(f.category ?? "performance"),
        actual: evidence,
        mode: "evidence_only",
      });
      reportRecords.push({
        id,
        sourceAgent: agentId,
        title: summary,
        severity,
        confidence,
        target,
        errorSignature: String(f.category ?? "performance"),
        evidence,
        remediation: recs[0],
        reproductionSteps: repro,
      });
    }
    return { bugInputs, reportRecords };
  }

  // Generic extraction for Agents 1–5 test arrays
  if (Array.isArray(obj.tests)) {
    for (const t of obj.tests as Array<Record<string, unknown>>) {
      if (t.status !== "FAIL" && t.status !== "ERROR") continue;
      const id = `${agentId}-${String(t.id ?? reportRecords.length + 1)}`;
      const title = String(t.name ?? "Failed test");
      const errObj = t.error as { message?: string } | undefined;
      const msg = typeof errObj?.message === "string" ? errObj.message : `Test status ${String(t.status)}`;
      bugInputs.push({
        id,
        sourceAgent: agentId,
        sourceRunId: runId,
        title,
        severity: t.status === "ERROR" ? "medium" : "high",
        actual: msg,
        mode: "evidence_only",
      });
      reportRecords.push({
        id,
        sourceAgent: agentId,
        title,
        severity: t.status === "ERROR" ? "medium" : "high",
        confidence: "high",
        actual: msg,
        evidence: msg,
      });
    }
  }

  return { bugInputs, reportRecords };
}

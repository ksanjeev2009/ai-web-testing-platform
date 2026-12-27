/**
 * Deterministic finding deduplication, risk scoring, and status calculation.
 */

import type {
  ApiOverallStatus,
  CodeDisposition,
  CodeFinding,
  CodeSeverity,
  CodeAnalysisScoreSummary,
} from "./types.js";

const SEVERITY_PENALTY: Record<CodeSeverity, number> = {
  critical: 30,
  high: 18,
  medium: 10,
  low: 4,
  info: 0,
};

const SEVERITY_RANK: Record<CodeSeverity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export function deduplicateFindings(findings: CodeFinding[]): CodeFinding[] {
  const seen = new Set<string>();
  const unique: CodeFinding[] = [];
  for (const f of findings) {
    const key = `${f.ruleId}::${f.filePath}::${f.line}::${f.column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(f);
  }
  return unique;
}

export function computeCodeRiskSummary(
  findings: readonly CodeFinding[],
  failOnSeverity: Exclude<CodeSeverity, "info"> = "medium"
): CodeAnalysisScoreSummary {
  const countsBySeverity: Record<CodeSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  const countsByDisposition: Record<CodeDisposition, number> = {
    confirmed: 0,
    suspected: 0,
    inconclusive: 0,
    info: 0,
  };

  let penalty = 0;
  for (const f of findings) {
    countsBySeverity[f.severity] += 1;
    countsByDisposition[f.disposition] += 1;
    if (f.status === "FAIL") {
      penalty += SEVERITY_PENALTY[f.severity];
    }
  }

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const grade: CodeAnalysisScoreSummary["grade"] =
    score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 40 ? "D" : "F";

  return {
    score,
    grade,
    failOnSeverity,
    countsBySeverity,
    countsByDisposition,
  };
}

export function determineCodeAnalysisStatus(
  findings: readonly CodeFinding[],
  failOnSeverity: Exclude<CodeSeverity, "info">,
  hasRunError: boolean
): ApiOverallStatus {
  if (hasRunError) return "ERROR";
  const threshold = SEVERITY_RANK[failOnSeverity];
  const hasBlocking = findings.some(
    (f) => f.status === "FAIL" && SEVERITY_RANK[f.severity] >= threshold
  );
  return hasBlocking ? "FAIL" : "PASS";
}

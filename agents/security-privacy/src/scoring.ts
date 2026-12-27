/**
 * Deterministic scoring, finding deduplication, and overall status computation.
 */

import type {
  ApiOverallStatus,
  FindingDisposition,
  SecurityFinding,
  SecurityScoreSummary,
  SecuritySeverity,
} from "./types.js";

const SEVERITY_PENALTY: Record<SecuritySeverity, number> = {
  critical: 30,
  high: 18,
  medium: 10,
  low: 4,
  info: 0,
};

const SEVERITY_RANK: Record<SecuritySeverity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export function deduplicateFindings(findings: SecurityFinding[]): SecurityFinding[] {
  const seen = new Set<string>();
  const unique: SecurityFinding[] = [];
  for (const f of findings) {
    const key = `${f.checkId}::${f.target}::${f.status}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(f);
  }
  return unique;
}

export function computeSecurityScore(
  findings: readonly SecurityFinding[],
  failOnSeverity: Exclude<SecuritySeverity, "info"> = "medium"
): SecurityScoreSummary {
  const failedBySeverity: Record<SecuritySeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  const byDisposition: Record<FindingDisposition, number> = {
    confirmed: 0,
    suspected: 0,
    inconclusive: 0,
    passed: 0,
    not_tested: 0,
  };

  let penalty = 0;
  const penalizedCheckIds = new Set<string>();

  for (const f of findings) {
    byDisposition[f.disposition] += 1;
    if (f.status !== "FAIL") continue;
    failedBySeverity[f.severity] += 1;
    if (!penalizedCheckIds.has(f.checkId)) {
      penalizedCheckIds.add(f.checkId);
      penalty += SEVERITY_PENALTY[f.severity];
    }
  }

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const grade: SecurityScoreSummary["grade"] =
    score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 40 ? "D" : "F";

  return {
    score,
    grade,
    failOnSeverity,
    failedBySeverity,
    byDisposition,
  };
}

export function determineSecurityStatus(
  findings: readonly SecurityFinding[],
  failOnSeverity: Exclude<SecuritySeverity, "info">,
  hasRunError: boolean
): ApiOverallStatus {
  if (hasRunError) return "ERROR";
  if (findings.length === 0) return "ERROR";
  if (findings.some((f) => f.status === "ERROR")) return "ERROR";
  if (findings.every((f) => f.status === "SKIPPED")) return "SKIPPED";

  const threshold = SEVERITY_RANK[failOnSeverity];
  const hasBlockingFail = findings.some(
    (f) => f.status === "FAIL" && SEVERITY_RANK[f.severity] >= threshold
  );
  return hasBlockingFail ? "FAIL" : "PASS";
}

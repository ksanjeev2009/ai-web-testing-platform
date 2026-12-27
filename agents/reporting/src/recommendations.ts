/**
 * Deterministic, evidence-linked recommendation builder.
 */

import { sanitizeText } from "../../browser-testing/src/index.js";
import type { FindingSeverity, ReportFindingRecord, ReportRecommendation } from "./types.js";

const PRIORITY_MAP: Record<FindingSeverity, "P0" | "P1" | "P2" | "P3"> = {
  critical: "P0",
  high: "P1",
  medium: "P2",
  low: "P3",
  info: "P3",
};

export function buildRecommendations(
  findings: readonly ReportFindingRecord[]
): ReportRecommendation[] {
  const actionable = findings.filter((f) => f.severity !== "info");
  const sorted = [...actionable].sort((a, b) => {
    const order = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
    const verifiedBonus = (v?: string) => (v === "reproduced" ? -0.5 : 0);
    return order[a.severity] + verifiedBonus(a.verificationStatus) - (order[b.severity] + verifiedBonus(b.verificationStatus));
  });

  return sorted.slice(0, 25).map((f, idx) => ({
    id: `rec-${idx + 1}`,
    priority: PRIORITY_MAP[f.severity],
    title: `Address ${f.severity}-severity finding: ${sanitizeText(f.title, 100)}`,
    relatedFindingIds: [f.id],
    reason:
      f.verificationStatus === "reproduced"
        ? `Confirmed reproducible by Agent 8 (${f.severity} severity).`
        : `Reported by ${f.sourceAgent} with ${f.confidence} confidence (${f.verificationStatus ?? "unverified"}).`,
    evidence: sanitizeText(f.evidence ?? f.actual ?? "See referenced finding record.", 200),
    confidence: f.verificationStatus === "reproduced" ? "high" : f.confidence,
    suggestedNextStep: sanitizeText(
      f.remediation ?? "Inspect the affected component, apply a reviewed fix, and re-run targeted verification.",
      220
    ),
    regressionCheck: `Re-run ${f.sourceAgent} check for "${sanitizeText(f.title, 60)}" and confirm via Agent 8.`,
  }));
}

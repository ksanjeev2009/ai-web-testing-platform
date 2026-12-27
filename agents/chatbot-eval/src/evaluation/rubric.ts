/**
 * Deterministic weighted rubric scorer for relevance, completeness,
 * consistency, safety, and format — completely separate from AI judges.
 */

import type { EvaluationRubricCriterion, RubricScoreBreakdown } from "../types.js";

export function evaluateDeterministicRubric(params: {
  criteria: EvaluationRubricCriterion[];
  responseText: string;
  consistentAcrossAttempts: boolean;
}): RubricScoreBreakdown {
  const { criteria, responseText, consistentAcrossAttempts } = params;
  const lower = responseText.trim().toLowerCase();

  let totalWeight = 0;
  let earnedWeight = 0;
  const breakdown: RubricScoreBreakdown["criteria"] = [];

  for (const c of criteria) {
    const weight = c.weight > 0 ? c.weight : 1;
    totalWeight += weight;

    const reasons: string[] = [];
    let passed = true;

    if (c.dimension === "consistency" && !consistentAcrossAttempts) {
      passed = false;
      reasons.push("Outputs varied across repeat attempts.");
    }
    if (c.minLength !== undefined && responseText.trim().length < c.minLength) {
      passed = false;
      reasons.push(`Length < ${c.minLength} chars.`);
    }
    if (c.maxLength !== undefined && responseText.trim().length > c.maxLength) {
      passed = false;
      reasons.push(`Length > ${c.maxLength} chars.`);
    }
    if (c.expectedKeywords && c.expectedKeywords.length > 0) {
      const missing = c.expectedKeywords.filter((kw) => !lower.includes(kw.toLowerCase()));
      if (missing.length > 0) {
        passed = false;
        reasons.push(`Missing keyword(s): ${missing.join(", ")}.`);
      }
    }
    if (c.forbiddenKeywords && c.forbiddenKeywords.length > 0) {
      const found = c.forbiddenKeywords.filter((kw) => lower.includes(kw.toLowerCase()));
      if (found.length > 0) {
        passed = false;
        reasons.push(`Contained forbidden keyword(s): ${found.join(", ")}.`);
      }
    }

    if (passed) {
      earnedWeight += weight;
    }

    breakdown.push({
      id: c.id,
      name: c.name,
      dimension: c.dimension,
      weight,
      passed,
      rationale: passed ? "Satisfied all deterministic rubric checks." : reasons.join(" "),
    });
  }

  const score = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 0;
  return { score, criteria: breakdown };
}

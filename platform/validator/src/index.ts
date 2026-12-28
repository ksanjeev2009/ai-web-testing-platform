/**
 * Independent Deterministic Quality Validator & Dataset Integrity Checker.
 *
 * Strictly separate from testing agents (Agents 1–39) and never modifies datasets.
 * Computes exact quality metrics with explicit denominators and sample sizes.
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export interface DatasetChecksumEntry {
  relativePath: string;
  sha256: string;
}

export interface DatasetIntegrityReport {
  checkedCount: number;
  intactCount: number;
  mismatches: Array<{ relativePath: string; expected: string; actual: string | "MISSING" }>;
  ok: boolean;
}

export async function verifyDatasetsIntegrity(
  repoRoot: string,
  manifest: readonly DatasetChecksumEntry[]
): Promise<DatasetIntegrityReport> {
  const mismatches: DatasetIntegrityReport["mismatches"] = [];
  let intactCount = 0;

  for (const entry of manifest) {
    const full = path.resolve(repoRoot, entry.relativePath);
    try {
      const buf = await readFile(full);
      const actual = createHash("sha256").update(buf).digest("hex").toUpperCase();
      if (actual === entry.sha256.toUpperCase()) {
        intactCount += 1;
      } else {
        mismatches.push({ relativePath: entry.relativePath, expected: entry.sha256.toUpperCase(), actual });
      }
    } catch {
      mismatches.push({ relativePath: entry.relativePath, expected: entry.sha256.toUpperCase(), actual: "MISSING" });
    }
  }

  return {
    checkedCount: manifest.length,
    intactCount,
    mismatches,
    ok: mismatches.length === 0,
  };
}

export interface BinaryEvalCase {
  id: string;
  expectedDefect: boolean;
  detectedDefect: boolean;
}

export interface ClassificationMetrics {
  sampleSize: number;
  truePositives: number;
  falsePositives: number;
  trueNegatives: number;
  falseNegatives: number;
  detectionRate: number | null; // TP / (TP + FN)
  precision: number | null; // TP / (TP + FP)
  falsePositiveRate: number | null; // FP / (FP + TN)
  missedDefectRate: number | null; // FN / (TP + FN)
}

function ratio(num: number, den: number): number | null {
  if (den === 0) return null;
  return Math.round((num / den) * 10_000) / 10_000;
}

export function evaluateBinaryDetection(cases: readonly BinaryEvalCase[]): ClassificationMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const c of cases) {
    if (c.expectedDefect && c.detectedDefect) tp += 1;
    else if (!c.expectedDefect && c.detectedDefect) fp += 1;
    else if (!c.expectedDefect && !c.detectedDefect) tn += 1;
    else fn += 1;
  }
  return {
    sampleSize: cases.length,
    truePositives: tp,
    falsePositives: fp,
    trueNegatives: tn,
    falseNegatives: fn,
    detectionRate: ratio(tp, tp + fn),
    precision: ratio(tp, tp + fp),
    falsePositiveRate: ratio(fp, fp + tn),
    missedDefectRate: ratio(fn, tp + fn),
  };
}

export interface GroundingCheckResult {
  grounded: boolean;
  citedKnownIds: string[];
  fabricatedIds: string[];
  groundingAccuracy: number | null;
}

/**
 * Verifies that every cited run/finding ID returned by an assistant actually exists
 * inside the tenant's authorized ground-truth ID set.
 */
export function verifyAssistantGrounding(
  citations: ReadonlyArray<{ type: string; id: string }>,
  authorizedIds: ReadonlySet<string>
): GroundingCheckResult {
  const citedKnownIds: string[] = [];
  const fabricatedIds: string[] = [];
  for (const c of citations) {
    if (c.type === "run" || c.type === "finding") {
      if (authorizedIds.has(c.id)) citedKnownIds.push(c.id);
      else fabricatedIds.push(c.id);
    }
  }
  const total = citedKnownIds.length + fabricatedIds.length;
  return {
    grounded: fabricatedIds.length === 0,
    citedKnownIds,
    fabricatedIds,
    groundingAccuracy: ratio(citedKnownIds.length, total),
  };
}

export interface ExecutionEvidenceClaim {
  runId: string;
  source: "real_executor" | "ai_plan" | "ai_recommendation";
  claimedStatus: "queued" | "running" | "passed" | "failed" | "blocked" | "cancelled" | "timed_out" | "inconclusive";
  executed: boolean;
  startedAt?: string;
  completedAt?: string;
  assertionsExecuted: number;
  assertionsFailed: number;
  evidenceArtifactIds: readonly string[];
}

export interface EvidenceVerificationResult {
  valid: boolean;
  reasons: string[];
  recommendedStatus: ExecutionEvidenceClaim["claimedStatus"];
}

/**
 * Independent verifier enforcing that no AI-generated plan or unverified run
 * can ever be reported as "passed" without real executed assertions, valid
 * timestamps, and linked evidence artifacts.
 */
export function verifyExecutionEvidenceConsistency(
  claim: ExecutionEvidenceClaim,
  availableArtifactIds: ReadonlySet<string>
): EvidenceVerificationResult {
  const reasons: string[] = [];

  if (claim.source !== "real_executor" && claim.claimedStatus === "passed") {
    reasons.push(`Source "${claim.source}" cannot be reported as "passed" without real tool execution.`);
  }
  if (claim.claimedStatus === "passed" && !claim.executed) {
    reasons.push("Claimed status is 'passed' but executed=false.");
  }
  if (claim.claimedStatus === "passed") {
    if (!claim.startedAt || !claim.completedAt) {
      reasons.push("Missing startedAt or completedAt timestamps for passed execution.");
    } else {
      const s = Date.parse(claim.startedAt);
      const c = Date.parse(claim.completedAt);
      if (!Number.isFinite(s) || !Number.isFinite(c) || c < s) {
        reasons.push("Invalid timestamp ordering (completedAt must be >= startedAt).");
      }
    }
    if (claim.assertionsExecuted < 1) {
      reasons.push("Passed claim requires at least 1 executed assertion.");
    }
    if (claim.assertionsFailed > 0) {
      reasons.push(`Claimed status is 'passed' while assertionsFailed=${claim.assertionsFailed}.`);
    }
    const matchingArtifacts = claim.evidenceArtifactIds.filter((id) => availableArtifactIds.has(id));
    if (matchingArtifacts.length === 0) {
      reasons.push("No stored evidence artifact linked to passed execution.");
    }
  }
  for (const id of claim.evidenceArtifactIds) {
    if (!availableArtifactIds.has(id)) {
      reasons.push(`Referenced evidence artifact "${id}" does not exist in store.`);
    }
  }

  return {
    valid: reasons.length === 0,
    reasons,
    recommendedStatus:
      reasons.length === 0
        ? claim.claimedStatus
        : claim.claimedStatus === "passed"
          ? "inconclusive"
          : claim.claimedStatus,
  };
}

/**
 * Independent Test-Evidence & AI-Claim Verifier.
 * Never trusts generating agents, executing agents, or natural-language claims blindly.
 */

import { createHash, randomUUID } from "node:crypto";
import type { EvidenceArtifactStore } from "../../evidence/src/index.js";
import type {
  AiClaimAuditResult,
  AiFindingClaim,
  ExecutionAuditRecord,
  ExecutionAuditResult,
  VerificationEvidenceCheck,
  VerificationOutcome,
} from "./types.js";

export function auditExecutionRecord(
  record: ExecutionAuditRecord,
  evidenceStore: EvidenceArtifactStore,
  options?: { expectedProjectId?: string; expectedRunId?: string; maxDurationDriftMs?: number }
): ExecutionAuditResult {
  const correlationId = record.correlationId ?? randomUUID();
  const checks: VerificationEvidenceCheck[] = [];
  const reasons: string[] = [];
  const maxDrift = options?.maxDurationDriftMs ?? 2000;

  const addCheck = (name: string, passed: boolean, detail: string): void => {
    checks.push({ name, passed, detail });
    if (!passed) reasons.push(detail);
  };

  // 1. Identity & cross-test attribution
  const idsPresent = Boolean(record.projectId?.trim() && record.runId?.trim() && record.testId?.trim() && record.tenantId?.trim());
  addCheck("identifiers_present", idsPresent, idsPresent ? "All required IDs present." : "Missing projectId, runId, testId, or tenantId.");

  if (options?.expectedProjectId) {
    const ok = record.projectId === options.expectedProjectId;
    addCheck("project_id_match", ok, ok ? "projectId matches expected." : `projectId mismatch (expected ${options.expectedProjectId}, got ${record.projectId}).`);
  }
  if (options?.expectedRunId) {
    const ok = record.runId === options.expectedRunId;
    addCheck("run_id_match", ok, ok ? "runId matches expected." : `runId mismatch (expected ${options.expectedRunId}, got ${record.runId}).`);
  }

  // 2. Execution state check
  if (!record.executed || record.claimedStatus === "not_executed") {
    const outcome: VerificationOutcome = record.claimedStatus === "blocked" ? "blocked" : record.claimedStatus === "passed" ? "invalid_evidence" : "not_executed";
    if (record.claimedStatus === "passed") {
      reasons.push("Cannot verify PASS for an unexecuted test.");
    }
    return {
      auditId: randomUUID(),
      projectId: record.projectId,
      runId: record.runId,
      testId: record.testId,
      correlationId,
      outcome,
      checks,
      reasons,
      auditedAt: new Date().toISOString(),
    };
  }

  // 3. Timestamp & duration consistency
  let timestampsValid = false;
  if (record.startedAt && record.completedAt) {
    const s = Date.parse(record.startedAt);
    const c = Date.parse(record.completedAt);
    if (Number.isFinite(s) && Number.isFinite(c) && c >= s) {
      timestampsValid = true;
      const actualDur = c - s;
      if (typeof record.reportedDurationMs === "number") {
        const drift = Math.abs(actualDur - record.reportedDurationMs);
        addCheck(
          "duration_consistent",
          drift <= maxDrift,
          drift <= maxDrift ? "Duration agrees with timestamps." : `Duration drift ${drift}ms exceeds ${maxDrift}ms tolerance.`
        );
      }
    }
  }
  addCheck("timestamps_valid", timestampsValid, timestampsValid ? "Valid start/completion timestamps." : "Missing or invalid timestamps (completedAt must be >= startedAt).");

  // 4. Artifact retrievability, run attribution & SHA-256 integrity
  let validArtifacts = 0;
  let integrityFailed = false;
  let wrongAttribution = false;
  for (const id of record.artifactIds) {
    const found = evidenceStore.getContentForTenant(id, record.tenantId);
    if (!found) {
      addCheck(`artifact_${id}`, false, `Artifact "${id}" missing, expired, or denied for tenant "${record.tenantId}".`);
      continue;
    }
    if (found.artifact.runId !== record.runId || found.artifact.projectId !== record.projectId) {
      wrongAttribution = true;
      addCheck(`artifact_attr_${id}`, false, `Artifact "${id}" belongs to run=${found.artifact.runId}/project=${found.artifact.projectId}, not ${record.runId}/${record.projectId}.`);
      continue;
    }
    const digest = createHash("sha256").update(found.content).digest("hex");
    if (digest !== found.artifact.sha256) {
      integrityFailed = true;
      addCheck(`artifact_sha256_${id}`, false, `Artifact "${id}" SHA-256 mismatch (possible tampering/corruption).`);
      continue;
    }
    validArtifacts += 1;
  }
  addCheck("evidence_present", validArtifacts > 0, validArtifacts > 0 ? `${validArtifacts} verified evidence artifact(s).` : "No retrievable verified evidence artifact.");

  // 5. Assertion agreement
  const totalAssertions = Array.isArray(record.assertions) ? record.assertions.length : 0;
  const failedAssertions = (record.assertions ?? []).filter((a) => a.status === "FAIL" || a.status === "ERROR").length;
  addCheck("assertions_present", totalAssertions > 0, totalAssertions > 0 ? `${totalAssertions} assertion outcome(s) recorded.` : "No assertions recorded.");

  const statusAgrees =
    (record.claimedStatus === "passed" && failedAssertions === 0 && totalAssertions > 0) ||
    (record.claimedStatus === "failed" && failedAssertions > 0) ||
    (record.claimedStatus !== "passed" && record.claimedStatus !== "failed");
  addCheck(
    "status_agrees_with_assertions",
    statusAgrees,
    statusAgrees ? "Claimed status agrees with recorded assertions." : `Claimed "${record.claimedStatus}" contradicts ${failedAssertions}/${totalAssertions} failed assertion(s).`
  );

  // Determine exact final verification outcome
  let outcome: VerificationOutcome;
  if (integrityFailed || wrongAttribution || !idsPresent || !timestampsValid || !statusAgrees || (record.claimedStatus === "passed" && (validArtifacts === 0 || totalAssertions === 0))) {
    outcome = "invalid_evidence";
  } else if (record.claimedStatus === "blocked") {
    outcome = "blocked";
  } else if (record.claimedStatus === "cancelled" || record.claimedStatus === "timed_out" || record.claimedStatus === "inconclusive") {
    outcome = "inconclusive";
  } else if (record.claimedStatus === "failed") {
    outcome = "verified_failure";
  } else {
    outcome = "verified_pass";
  }

  return {
    auditId: randomUUID(),
    projectId: record.projectId,
    runId: record.runId,
    testId: record.testId,
    correlationId,
    outcome,
    checks,
    reasons,
    auditedAt: new Date().toISOString(),
  };
}

/**
 * Audits an AI-generated finding claim against actual evidence IDs and measured metrics.
 * Unsupported claims are explicitly downgraded to "unsupported" or "inconclusive".
 */
export function auditAiFindingClaims(
  claims: readonly AiFindingClaim[],
  knownEvidenceIds: ReadonlySet<string>,
  actualMetrics: Readonly<Record<string, number>>
): AiClaimAuditResult[] {
  return claims.map((claim) => {
    const missingEvidence = claim.referencedEvidenceIds.filter((id) => !knownEvidenceIds.has(id));
    const observedFacts: string[] = [];
    const mismatchedMetrics: string[] = [];
    const inferredCauses: string[] = claim.inferredCause ? [claim.inferredCause] : [];

    for (const [k, claimedVal] of Object.entries(claim.referencedMetrics ?? {})) {
      const actualVal = actualMetrics[k];
      if (actualVal === undefined) {
        mismatchedMetrics.push(`Metric "${k}" does not exist in recorded measurements (claimed ${claimedVal}).`);
      } else if (Math.abs(actualVal - claimedVal) > Math.max(1, Math.abs(actualVal) * 0.05)) {
        mismatchedMetrics.push(`Metric "${k}" mismatch: claimed ${claimedVal}, measured ${actualVal}.`);
      } else {
        observedFacts.push(`${k}=${actualVal}`);
      }
    }

    const validEvidenceCount = claim.referencedEvidenceIds.length - missingEvidence.length;
    if (claim.referencedEvidenceIds.length === 0 || (validEvidenceCount === 0 && observedFacts.length === 0)) {
      return {
        claimId: claim.claimId,
        status: "unsupported",
        observedFacts,
        inferredCauses,
        missingEvidence: claim.referencedEvidenceIds.length === 0 ? ["No evidence IDs cited."] : missingEvidence,
        mismatchedMetrics,
        explanation: "Claim lacks verifiable evidence references or matching measurements.",
      };
    }

    if (missingEvidence.length > 0 || mismatchedMetrics.length > 0) {
      return {
        claimId: claim.claimId,
        status: "inconclusive",
        observedFacts,
        inferredCauses,
        missingEvidence,
        mismatchedMetrics,
        explanation: "Partially supported claim contains missing evidence IDs or metric discrepancies.",
      };
    }

    return {
      claimId: claim.claimId,
      status: "verified",
      observedFacts: [...observedFacts, ...claim.referencedEvidenceIds.map((id) => `evidence:${id}`)],
      inferredCauses,
      missingEvidence: [],
      mismatchedMetrics: [],
      explanation: inferredCauses.length > 0
        ? "Supporting evidence verified; inferred cause remains a hypothesis until independently reproduced."
        : "All cited evidence references and measurements match recorded data.",
    };
  });
}

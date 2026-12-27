/**
 * Orchestration runner for Agent 8 — AI Bug Verification & Quality Assurance Agent.
 */

import { randomUUID } from "node:crypto";
import { sanitizeText } from "../../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../../api-testing/src/index.js";
import { normalizeBugFinding } from "../normalize.js";
import { detectDuplicateCandidates } from "../duplicates.js";
import { ensureLimits, verifySingleFinding } from "../verifier/execute.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  BugVerificationInput,
  BugVerificationItemResult,
  BugVerificationResult,
  BugVerificationStatus,
  NormalizedBugFinding,
} from "../types.js";

export const BUG_VERIFICATION_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-08-bug-verification",
  name: "AI Bug Verification & Quality Assurance Agent",
  version: "0.1.0",
  slot: 8,
  description:
    "Validates and reproduces reported findings from Agents 1–7, detects duplicate candidates, checks fixes, and prevents false positives.",
  capabilities: [
    "multi-agent-finding-normalization",
    "http-bug-reproduction-via-agent-2",
    "browser-bug-reproduction-via-agent-1",
    "static-code-recheck-via-agent-7",
    "duplicate-candidate-detection",
    "fix-verification-comparison",
    "safe-action-and-ssrf-guards",
  ],
};

function emptyCounts(): Record<BugVerificationStatus, number> {
  return {
    pending: 0,
    reproduced: 0,
    not_reproduced: 0,
    inconclusive: 0,
    duplicate_candidate: 0,
    blocked: 0,
    previously_resolved: 0,
  };
}

function buildErrorResult(
  runId: string,
  startedAt: string,
  startMs: number,
  projectId: string | undefined,
  err: unknown
): BugVerificationResult {
  return {
    runId,
    agent: BUG_VERIFICATION_AGENT_DESCRIPTOR,
    projectId,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    overallStatus: "ERROR",
    totalFindings: 0,
    countsByStatus: emptyCounts(),
    results: [],
    explicitLimitations: [
      "No verification checks were executed due to validation or authorization error.",
    ],
    checksNotPerformed: ["All reproduction and duplicate checks"],
    runError: serializeApiError(err),
  };
}

export async function runBugVerification(
  input: BugVerificationInput
): Promise<BugVerificationResult> {
  const runId = input.runId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  if (!input.authorization || input.authorization.confirmed !== true) {
    return buildErrorResult(
      runId,
      startedAt,
      startMs,
      input.projectId,
      new ApiAgentError(
        "AUTHORIZATION_REQUIRED",
        "security",
        "Explicit authorization (authorization.confirmed = true) is required before verifying bugs."
      )
    );
  }

  let limits;
  try {
    limits = ensureLimits(input.limits);
    if (!Array.isArray(input.findings)) {
      throw new ApiAgentError("INVALID_CONFIG", "validation", "findings must be an array.");
    }
    if (input.findings.length > limits.maxFindings) {
      throw new ApiAgentError(
        "FINDING_BUDGET_EXCEEDED",
        "validation",
        `findings count (${input.findings.length}) exceeds maxFindings limit (${limits.maxFindings}).`
      );
    }
  } catch (err) {
    return buildErrorResult(runId, startedAt, startMs, input.projectId, err);
  }

  const normalized: NormalizedBugFinding[] = [];
  const invalidResults: BugVerificationItemResult[] = [];
  for (let i = 0; i < input.findings.length; i++) {
    try {
      normalized.push(normalizeBugFinding(input.findings[i]!));
    } catch (err) {
      const serialized = serializeApiError(err);
      invalidResults.push({
        findingId: `invalid-${i}`,
        sourceAgent: "unknown",
        title: "Malformed finding input",
        severity: "info",
        confidence: "low",
        status: "inconclusive",
        reproducedCount: 0,
        passedCount: 0,
        environmentErrorCount: 1,
        attemptsExecuted: 0,
        summary: serialized.message,
        reasoning: "Required finding field missing or invalid.",
        expected: "Valid BugFindingInput object.",
        actualObserved: serialized.message,
        plan: {
          preconditions: [],
          steps: [],
          expectedBehavior: "Valid finding payload",
          actualBehaviorToCheck: "Schema conformance",
          environment: "evidence_only",
          evidenceToCollect: [],
          maxAttempts: 0,
          stopCondition: "Validation error",
        },
        attempts: [],
        duplicateCandidates: [],
        evidenceRefs: [],
        recommendedNextAction: "Fix the malformed finding payload and rerun verification.",
        verifiedAt: new Date().toISOString(),
      });
    }
  }

  const duplicateMap = detectDuplicateCandidates(normalized);
  const priorById = new Map((input.options?.priorResults ?? []).map((r) => [r.findingId, r]));
  const verifiedItems: BugVerificationItemResult[] = new Array(normalized.length);
  const concurrency = Math.min(3, Math.max(1, normalized.length));
  let cursor = 0;

  const verifyWorker = async (): Promise<void> => {
    while (cursor < normalized.length) {
      const idx = cursor++;
      const finding = normalized[idx]!;
      const item = await verifySingleFinding({
        finding,
        authorization: input.authorization,
        limits,
        allowLoopbackForLocalTesting: Boolean(input.options?.allowLoopbackForLocalTesting),
        skipDnsLookup: Boolean(input.options?.skipDnsLookup),
        allowStateChangingMethods: Boolean(input.options?.allowStateChangingMethods),
        priorResult: priorById.get(finding.id),
      });

      const dupes = duplicateMap.get(finding.id) ?? [];
      item.duplicateCandidates = dupes;

      // Never overwrite reproduced/not_reproduced with duplicate_candidate; only mark pending ones
      if (item.status === "pending" && dupes.length > 0) {
        item.status = "duplicate_candidate";
        item.summary = `Pending verification; potential duplicate of ${dupes.map((d) => d.findingId).join(", ")}.`;
      }

      if (input.options?.allowExternalAi === true && input.advisor) {
        try {
          const hypothesis = await input.advisor.interpret(Object.freeze({ ...item }));
          if (typeof hypothesis === "string" && hypothesis.trim()) {
            item.aiHypothesis = sanitizeText(hypothesis, 300);
          }
        } catch {
          // Optional AI failure must never crash deterministic QA verification.
        }
      }

      verifiedItems[idx] = item;
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => verifyWorker()));
  const results: BugVerificationItemResult[] = [...invalidResults, ...verifiedItems];

  const countsByStatus = emptyCounts();
  for (const r of results) {
    countsByStatus[r.status] += 1;
  }

  let overallStatus: ApiOverallStatus = "PASS";
  if (invalidResults.length > 0 && normalized.length === 0) {
    overallStatus = "ERROR";
  } else if (countsByStatus.reproduced > 0) {
    overallStatus = "FAIL";
  } else if (results.length > 0 && results.every((r) => r.status === "blocked")) {
    overallStatus = "SKIPPED";
  }

  return {
    runId,
    agent: BUG_VERIFICATION_AGENT_DESCRIPTOR,
    projectId: input.projectId,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    overallStatus,
    totalFindings: results.length,
    countsByStatus,
    results,
    explicitLimitations: [
      "Does not automatically modify source code, delete records, or execute consequential actions on targets.",
      '"Not reproduced" indicates the configured check passed under test conditions; it does not prove a bug cannot occur.',
      "Environment/network failures are classified as inconclusive rather than disproving a reported bug.",
      "Core QA verification is deterministic and requires no LLM API key.",
    ],
    checksNotPerformed: [
      "Destructive or state-changing reproduction flows (unless explicitly opted in)",
      "Persistent database audit-history storage (no Supabase schema configured in this repo yet)",
      ...(input.options?.allowExternalAi ? [] : ["Optional AI hypothesis interpretation"]),
    ],
  };
}

/**
 * Finding normalization and adapters from Agents 1–7 into Agent 8's verification model.
 */

import { sanitizeText, sanitizeUrl } from "../../browser-testing/src/index.js";
import { ApiAgentError } from "../../api-testing/src/index.js";
import type { SecurityFinding } from "../../security-privacy/src/types.js";
import type { CodeFinding } from "../../code-analysis/src/types.js";
import type { BugFindingInput, NormalizedBugFinding, VerificationMode } from "./types.js";

const VALID_SEVERITIES = new Set(["critical", "high", "medium", "low", "info"]);

function inferMode(input: BugFindingInput): VerificationMode {
  if (input.mode) return input.mode;
  if (input.httpSpec) return "http_api";
  if (input.browserSpec) return "browser_ui";
  if (input.codeSpec) return "code_static";
  return "evidence_only";
}

function safeTarget(target?: string): string | undefined {
  if (!target) return undefined;
  try {
    return sanitizeUrl(target);
  } catch {
    return sanitizeText(target, 200);
  }
}

export function normalizeBugFinding(raw: BugFindingInput): NormalizedBugFinding {
  if (!raw || typeof raw !== "object") {
    throw new ApiAgentError("INVALID_FINDING", "validation", "Finding entry must be an object.");
  }
  if (!raw.id || typeof raw.id !== "string" || !raw.id.trim()) {
    throw new ApiAgentError("INVALID_FINDING", "validation", "Finding is missing required field 'id'.");
  }
  if (!raw.sourceAgent || typeof raw.sourceAgent !== "string" || !raw.sourceAgent.trim()) {
    throw new ApiAgentError(
      "INVALID_FINDING",
      "validation",
      `Finding "${sanitizeText(raw.id, 60)}" is missing required field 'sourceAgent'.`
    );
  }
  if (!raw.title || typeof raw.title !== "string" || !raw.title.trim()) {
    throw new ApiAgentError(
      "INVALID_FINDING",
      "validation",
      `Finding "${sanitizeText(raw.id, 60)}" is missing required field 'title'.`
    );
  }
  if (!VALID_SEVERITIES.has(raw.severity)) {
    throw new ApiAgentError(
      "INVALID_FINDING",
      "validation",
      `Finding "${sanitizeText(raw.id, 60)}" has invalid severity "${sanitizeText(String(raw.severity), 30)}".`
    );
  }

  return {
    ...raw,
    id: raw.id.trim(),
    sourceAgent: raw.sourceAgent.trim(),
    title: sanitizeText(raw.title, 200),
    description: raw.description ? sanitizeText(raw.description, 500) : undefined,
    target: safeTarget(raw.target),
    errorSignature: raw.errorSignature ? sanitizeText(raw.errorSignature, 200) : undefined,
    confidence: raw.confidence ?? "medium",
    mode: inferMode(raw),
    expected: raw.expected ? sanitizeText(raw.expected, 300) : "Expected compliant behavior per specification.",
    actual: raw.actual ? sanitizeText(raw.actual, 300) : "Issue reported by source agent; pending verification.",
    reproductionSteps: (raw.reproductionSteps ?? []).map((s) => sanitizeText(s, 240)).slice(0, 20),
    evidenceRefs: (raw.evidenceRefs ?? []).map((r) => sanitizeText(r, 200)).slice(0, 20),
    history: raw.history ?? [],
  };
}

export function fromSecurityFinding(finding: SecurityFinding, sourceRunId?: string): BugFindingInput {
  return {
    id: finding.id,
    sourceAgent: "agent-06-security-privacy",
    sourceRunId,
    title: finding.title,
    severity: finding.severity,
    confidence: finding.confidence,
    target: finding.target,
    errorSignature: finding.checkId,
    expected: `Check "${finding.checkId}" passes.`,
    actual: finding.evidence,
    reproductionSteps: [finding.reproductionSteps],
    mode: "evidence_only",
  };
}

export function fromCodeFinding(
  finding: CodeFinding,
  rootDir: string,
  sourceRunId?: string
): BugFindingInput {
  return {
    id: finding.id,
    sourceAgent: "agent-07-code-analysis",
    sourceRunId,
    title: finding.title,
    severity: finding.severity,
    confidence: finding.confidence,
    target: `${finding.filePath}:${finding.line}`,
    errorSignature: `${finding.ruleId}::${finding.filePath}`,
    expected: `Rule "${finding.ruleId}" does not trigger.`,
    actual: finding.evidence,
    reproductionSteps: [`Run read-only Agent 7 analysis on ${finding.filePath} checking rule ${finding.ruleId}.`],
    mode: "code_static",
    codeSpec: {
      rootDir,
      filePath: finding.filePath,
      ruleId: finding.ruleId,
    },
  };
}

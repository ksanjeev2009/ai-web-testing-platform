/**
 * Agent 18 — AI Log & Error Telemetry Analyzer Agent.
 * Groups recurring error signatures from bounded log text while redacting sensitive tokens/emails.
 */

import { redactSecrets, sanitizeText } from "../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface ErrorSignatureGroup {
  signature: string;
  count: number;
  level: "error" | "warn";
  sample: string;
}

export interface ErrorLogInput {
  authorization: TargetAuthorization;
  logText: string;
  maxLines?: number;
}

export interface ErrorLogResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  linesProcessed: number;
  errorLineCount: number;
  warnLineCount: number;
  groups: ErrorSignatureGroup[];
  runError?: ApiSerializedError;
}

export const ERROR_LOG_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-18-error-log-analyzer",
  name: "AI Log & Error Telemetry Analyzer Agent",
  version: "0.1.0",
  slot: 18,
  description: "Groups recurring error/warning signatures from logs and redacts emails, tokens, and secrets.",
  capabilities: ["log-signature-clustering", "error-spike-counting", "pii-token-redaction"],
};

function normalizeSig(line: string): string {
  return redactSecrets(line)
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, "<TS>")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL]")
    .replace(/\b[0-9a-f]{8,}\b/gi, "<HEX>")
    .replace(/\b\d{3,}\b/g, "<N>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export class ErrorLogAnalyzerAgent implements SpecialistAgent<ErrorLogInput, ErrorLogResult> {
  readonly descriptor = ERROR_LOG_AGENT_DESCRIPTOR;

  async run(input: ErrorLogInput): Promise<ErrorLogResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        linesProcessed: 0,
        errorLineCount: 0,
        warnLineCount: 0,
        groups: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const maxLines = Math.min(Math.max(input.maxLines ?? 5000, 1), 20_000);
    const lines = (input.logText ?? "").split(/\r?\n/).slice(0, maxLines);
    const buckets = new Map<string, ErrorSignatureGroup>();
    let errorLineCount = 0;
    let warnLineCount = 0;

    for (const raw of lines) {
      const lower = raw.toLowerCase();
      const isErr = /\b(error|exception|fatal|uncaught|econnrefused|timeout)\b/.test(lower);
      const isWarn = !isErr && /\bwarn(ing)?\b/.test(lower);
      if (!isErr && !isWarn) continue;
      if (isErr) errorLineCount += 1;
      else warnLineCount += 1;

      const sig = normalizeSig(raw);
      const existing = buckets.get(sig);
      if (existing) existing.count += 1;
      else {
        buckets.set(sig, {
          signature: sig,
          count: 1,
          level: isErr ? "error" : "warn",
          sample: sanitizeText(redactSecrets(raw).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL]"), 180),
        });
      }
    }

    const groups = Array.from(buckets.values()).sort((a, b) => b.count - a.count).slice(0, 50);
    return {
      agent: this.descriptor,
      overallStatus: errorLineCount > 0 ? "FAIL" : "PASS",
      linesProcessed: lines.length,
      errorLineCount,
      warnLineCount,
      groups,
    };
  }
}

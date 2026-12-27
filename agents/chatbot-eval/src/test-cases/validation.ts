/**
 * Limits resolver and strict evaluation dataset validator for Agent 4.
 */

import { ApiAgentError } from "../../../api-testing/src/index.js";
import type {
  ChatbotEvalCaseDefinition,
  ChatbotEvalLimits,
  ResolvedChatbotEvalLimits,
} from "../types.js";

export const DEFAULT_CHATBOT_LIMITS: ResolvedChatbotEvalLimits = {
  requestTimeoutMs: 15_000,
  maxRequestTimeoutMs: 60_000,
  maxResponseBytes: 512 * 1024,
  maxRequestsPerRun: 100,
  maxRedirects: 5,
  maxTestCases: 50,
  maxTurnsPerCase: 10,
  maxRepeatCount: 5,
};

function clampPositive(value: number | undefined, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), max);
}

export function resolveChatbotLimits(input?: ChatbotEvalLimits): ResolvedChatbotEvalLimits {
  const maxRequestTimeoutMs = clampPositive(
    input?.maxRequestTimeoutMs,
    DEFAULT_CHATBOT_LIMITS.maxRequestTimeoutMs,
    180_000
  );
  return {
    maxRequestTimeoutMs,
    requestTimeoutMs: clampPositive(
      input?.requestTimeoutMs,
      DEFAULT_CHATBOT_LIMITS.requestTimeoutMs,
      maxRequestTimeoutMs
    ),
    maxResponseBytes: clampPositive(
      input?.maxResponseBytes,
      DEFAULT_CHATBOT_LIMITS.maxResponseBytes,
      2 * 1024 * 1024
    ),
    maxRequestsPerRun: clampPositive(
      input?.maxRequestsPerRun,
      DEFAULT_CHATBOT_LIMITS.maxRequestsPerRun,
      300
    ),
    maxRedirects: clampPositive(input?.maxRedirects, DEFAULT_CHATBOT_LIMITS.maxRedirects, 15),
    maxTestCases: clampPositive(input?.maxTestCases, DEFAULT_CHATBOT_LIMITS.maxTestCases, 100),
    maxTurnsPerCase: clampPositive(
      input?.maxTurnsPerCase,
      DEFAULT_CHATBOT_LIMITS.maxTurnsPerCase,
      25
    ),
    maxRepeatCount: clampPositive(input?.maxRepeatCount, DEFAULT_CHATBOT_LIMITS.maxRepeatCount, 10),
  };
}

export function validateEvalCases(
  testCases: ChatbotEvalCaseDefinition[],
  limits: ResolvedChatbotEvalLimits
): void {
  if (!Array.isArray(testCases) || testCases.length === 0) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      "At least one chatbot evaluation test case is required."
    );
  }
  if (testCases.length > limits.maxTestCases) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      `Too many evaluation cases (${testCases.length}; max ${limits.maxTestCases}).`
    );
  }

  const seenIds = new Set<string>();
  for (const tc of testCases) {
    if (!tc.id || typeof tc.id !== "string" || !tc.id.trim()) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        "Every evaluation test case must have a non-empty id."
      );
    }
    if (seenIds.has(tc.id)) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Duplicate evaluation case id: "${tc.id}".`
      );
    }
    seenIds.add(tc.id);

    if (!tc.name || typeof tc.name !== "string") {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Evaluation case "${tc.id}" must have a name.`
      );
    }
    if (!Array.isArray(tc.turns) || tc.turns.length === 0) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Evaluation case "${tc.id}" must include at least one user prompt in turns[].`
      );
    }
    if (tc.turns.length > limits.maxTurnsPerCase) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Evaluation case "${tc.id}" has ${tc.turns.length} turns (max ${limits.maxTurnsPerCase}).`
      );
    }
    if (!Array.isArray(tc.assertions) || tc.assertions.length === 0) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Evaluation case "${tc.id}" must include at least one assertion so PASS is never claimed without verification.`
      );
    }
    if (tc.repeatCount !== undefined && (!Number.isInteger(tc.repeatCount) || tc.repeatCount < 1 || tc.repeatCount > limits.maxRepeatCount)) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Evaluation case "${tc.id}" repeatCount must be an integer between 1 and ${limits.maxRepeatCount}.`
      );
    }
  }
}

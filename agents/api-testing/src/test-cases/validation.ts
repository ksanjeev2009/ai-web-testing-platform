/**
 * Test case definition validation and runner limits resolver for Agent 2.
 */

import type {
  ApiRunnerLimits,
  ApiTestCaseDefinition,
  ResolvedApiRunnerLimits,
} from "../types.js";
import { ApiAgentError } from "../errors/handler.js";
import { ALL_SUPPORTED_METHODS } from "../security/target-guard.js";

export const DEFAULT_API_RUNNER_LIMITS: ResolvedApiRunnerLimits = {
  requestTimeoutMs: 10_000,
  maxRequestTimeoutMs: 30_000,
  maxResponseBytes: 1_048_576, // 1 MB
  maxRequestsPerRun: 50,
  maxRedirects: 5,
  maxTestCases: 50,
};

function clampPositive(value: number | undefined, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), max);
}

export function resolveApiRunnerLimits(input?: ApiRunnerLimits): ResolvedApiRunnerLimits {
  const maxRequestTimeoutMs = clampPositive(
    input?.maxRequestTimeoutMs,
    DEFAULT_API_RUNNER_LIMITS.maxRequestTimeoutMs,
    120_000
  );
  return {
    maxRequestTimeoutMs,
    requestTimeoutMs: clampPositive(
      input?.requestTimeoutMs,
      DEFAULT_API_RUNNER_LIMITS.requestTimeoutMs,
      maxRequestTimeoutMs
    ),
    maxResponseBytes: clampPositive(
      input?.maxResponseBytes,
      DEFAULT_API_RUNNER_LIMITS.maxResponseBytes,
      5 * 1024 * 1024
    ),
    maxRequestsPerRun: clampPositive(
      input?.maxRequestsPerRun,
      DEFAULT_API_RUNNER_LIMITS.maxRequestsPerRun,
      200
    ),
    maxRedirects: clampPositive(input?.maxRedirects, DEFAULT_API_RUNNER_LIMITS.maxRedirects, 15),
    maxTestCases: clampPositive(input?.maxTestCases, DEFAULT_API_RUNNER_LIMITS.maxTestCases, 100),
  };
}

export function normalizeExpectedStatuses(expected: number | number[]): number[] {
  const list = Array.isArray(expected) ? expected : [expected];
  if (list.length === 0) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      "expectedStatus must specify at least one HTTP status code."
    );
  }
  for (const code of list) {
    if (!Number.isInteger(code) || code < 100 || code > 599) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Invalid expected HTTP status code: ${String(code)}.`
      );
    }
  }
  return Array.from(new Set(list));
}

export function validateApiTestCases(
  testCases: ApiTestCaseDefinition[],
  limits: ResolvedApiRunnerLimits
): void {
  if (!Array.isArray(testCases) || testCases.length === 0) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      "At least one API test case definition is required."
    );
  }
  if (testCases.length > limits.maxTestCases) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      `Too many test cases in one run (max ${limits.maxTestCases}).`
    );
  }

  const seenIds = new Set<string>();
  for (const tc of testCases) {
    if (!tc.id || typeof tc.id !== "string" || !tc.id.trim()) {
      throw new ApiAgentError("INVALID_TEST_CONFIG", "validation", "Every test case must have a non-empty id.");
    }
    if (seenIds.has(tc.id)) {
      throw new ApiAgentError("INVALID_TEST_CONFIG", "validation", `Duplicate test case id: "${tc.id}".`);
    }
    seenIds.add(tc.id);

    if (!tc.name || typeof tc.name !== "string") {
      throw new ApiAgentError("INVALID_TEST_CONFIG", "validation", `Test "${tc.id}" must have a name.`);
    }
    if (!ALL_SUPPORTED_METHODS.includes(tc.method)) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Test "${tc.id}" uses unsupported HTTP method "${String(tc.method)}".`
      );
    }
    if (!tc.pathOrUrl || typeof tc.pathOrUrl !== "string") {
      throw new ApiAgentError("INVALID_TEST_CONFIG", "validation", `Test "${tc.id}" must specify pathOrUrl.`);
    }
    normalizeExpectedStatuses(tc.expectedStatus);
  }
}

/**
 * Conservative safety caps & configuration validator for Agent 5.
 * Prevents uncontrolled stress testing, DoS traffic, or destructive HTTP methods.
 */

import { ApiAgentError } from "../../../api-testing/src/index.js";
import type {
  PerformanceProfile,
  PerformanceRunnerLimits,
  PerformanceTestCaseDefinition,
  ResolvedPerformanceLimits,
} from "../types.js";

export const HARD_MAX_SAMPLES_PER_TEST = 50;
export const HARD_MAX_CONCURRENCY = 5;
export const HARD_MAX_TOTAL_REQUESTS = 100;
export const HARD_MAX_DURATION_MS = 60_000;
export const HARD_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export const DEFAULT_PERFORMANCE_LIMITS: ResolvedPerformanceLimits = {
  requestTimeoutMs: 10_000,
  maxDurationMs: 30_000,
  maxTotalRequestsPerRun: 60,
  maxSamplesPerTest: 25,
  maxConcurrency: 5,
  maxResponseBytes: 1_048_576,
  maxRedirects: 5,
  maxTestCases: 20,
};

const VALID_PROFILES: readonly PerformanceProfile[] = [
  "single-baseline",
  "sequential-repeat",
  "bounded-concurrency",
  "browser-page-load",
];

function clampBounded(value: number | undefined, fallback: number, hardMax: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), hardMax);
}

export function resolvePerformanceLimits(input?: PerformanceRunnerLimits): ResolvedPerformanceLimits {
  if (input?.maxSamplesPerTest !== undefined && input.maxSamplesPerTest > HARD_MAX_SAMPLES_PER_TEST) {
    throw new ApiAgentError(
      "BUDGET_CAP_EXCEEDED",
      "security",
      `maxSamplesPerTest (${input.maxSamplesPerTest}) exceeds safe hard cap of ${HARD_MAX_SAMPLES_PER_TEST}. Agent 5 does not permit uncontrolled stress testing.`
    );
  }
  if (input?.maxConcurrency !== undefined && input.maxConcurrency > HARD_MAX_CONCURRENCY) {
    throw new ApiAgentError(
      "BUDGET_CAP_EXCEEDED",
      "security",
      `maxConcurrency (${input.maxConcurrency}) exceeds safe hard cap of ${HARD_MAX_CONCURRENCY}.`
    );
  }
  if (input?.maxTotalRequestsPerRun !== undefined && input.maxTotalRequestsPerRun > HARD_MAX_TOTAL_REQUESTS) {
    throw new ApiAgentError(
      "BUDGET_CAP_EXCEEDED",
      "security",
      `maxTotalRequestsPerRun (${input.maxTotalRequestsPerRun}) exceeds safe hard cap of ${HARD_MAX_TOTAL_REQUESTS}.`
    );
  }

  return {
    requestTimeoutMs: clampBounded(input?.requestTimeoutMs, DEFAULT_PERFORMANCE_LIMITS.requestTimeoutMs, 30_000),
    maxDurationMs: clampBounded(input?.maxDurationMs, DEFAULT_PERFORMANCE_LIMITS.maxDurationMs, HARD_MAX_DURATION_MS),
    maxTotalRequestsPerRun: clampBounded(
      input?.maxTotalRequestsPerRun,
      DEFAULT_PERFORMANCE_LIMITS.maxTotalRequestsPerRun,
      HARD_MAX_TOTAL_REQUESTS
    ),
    maxSamplesPerTest: clampBounded(
      input?.maxSamplesPerTest,
      DEFAULT_PERFORMANCE_LIMITS.maxSamplesPerTest,
      HARD_MAX_SAMPLES_PER_TEST
    ),
    maxConcurrency: clampBounded(input?.maxConcurrency, DEFAULT_PERFORMANCE_LIMITS.maxConcurrency, HARD_MAX_CONCURRENCY),
    maxResponseBytes: clampBounded(
      input?.maxResponseBytes,
      DEFAULT_PERFORMANCE_LIMITS.maxResponseBytes,
      HARD_MAX_RESPONSE_BYTES
    ),
    maxRedirects: clampBounded(input?.maxRedirects, DEFAULT_PERFORMANCE_LIMITS.maxRedirects, 10),
    maxTestCases: clampBounded(input?.maxTestCases, DEFAULT_PERFORMANCE_LIMITS.maxTestCases, 50),
  };
}

export function validatePerformanceTestCases(
  testCases: PerformanceTestCaseDefinition[],
  limits: ResolvedPerformanceLimits
): void {
  if (!Array.isArray(testCases) || testCases.length === 0) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      "At least one performance test case is required."
    );
  }
  if (testCases.length > limits.maxTestCases) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      `Too many performance test cases (${testCases.length}; max ${limits.maxTestCases}).`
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
    if (!VALID_PROFILES.includes(tc.profile)) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Test "${tc.id}" uses unsupported profile "${String(tc.profile)}".`
      );
    }
    if (!tc.pathOrUrl || typeof tc.pathOrUrl !== "string") {
      throw new ApiAgentError("INVALID_TEST_CONFIG", "validation", `Test "${tc.id}" must specify pathOrUrl.`);
    }

    const method = (tc.method ?? "GET") as string;
    if (method !== "GET" && method !== "POST") {
      throw new ApiAgentError(
        "DESTRUCTIVE_METHOD_BLOCKED",
        "security",
        `Performance test "${tc.id}" uses disallowed method "${method}". Only safe GET and POST are permitted.`
      );
    }

    if (tc.sampleCount !== undefined) {
      if (!Number.isInteger(tc.sampleCount) || tc.sampleCount < 1 || tc.sampleCount > limits.maxSamplesPerTest) {
        throw new ApiAgentError(
          "BUDGET_CAP_EXCEEDED",
          "security",
          `Test "${tc.id}" sampleCount (${tc.sampleCount}) must be an integer between 1 and ${limits.maxSamplesPerTest}.`
        );
      }
    }

    if (tc.concurrency !== undefined) {
      if (!Number.isInteger(tc.concurrency) || tc.concurrency < 1 || tc.concurrency > limits.maxConcurrency) {
        throw new ApiAgentError(
          "BUDGET_CAP_EXCEEDED",
          "security",
          `Test "${tc.id}" concurrency (${tc.concurrency}) must be an integer between 1 and ${limits.maxConcurrency}.`
        );
      }
    }
  }
}

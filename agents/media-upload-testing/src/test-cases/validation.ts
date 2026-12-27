/**
 * Limits resolver and strict configuration validator for Agent 3.
 */

import { ApiAgentError, normalizeExpectedStatuses } from "../../../api-testing/src/index.js";
import type {
  ResolvedUploadRunnerLimits,
  UploadHttpMethod,
  UploadRunnerLimits,
  UploadTestCaseDefinition,
} from "../types.js";

const SUPPORTED_UPLOAD_METHODS: readonly UploadHttpMethod[] = ["POST", "PUT", "PATCH"];

export const DEFAULT_UPLOAD_RUNNER_LIMITS: ResolvedUploadRunnerLimits = {
  requestTimeoutMs: 15_000,
  maxRequestTimeoutMs: 60_000,
  maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB default cap
  maxTotalUploadBytesPerTest: 10 * 1024 * 1024, // 10 MB per test
  maxFilesPerTest: 10,
  maxResponseBytes: 1_048_576, // 1 MB response cap
  maxRequestsPerRun: 100,
  maxRedirects: 5,
  maxTestCases: 50,
};

function clampPositive(value: number | undefined, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), max);
}

export function resolveUploadRunnerLimits(input?: UploadRunnerLimits): ResolvedUploadRunnerLimits {
  const maxRequestTimeoutMs = clampPositive(
    input?.maxRequestTimeoutMs,
    DEFAULT_UPLOAD_RUNNER_LIMITS.maxRequestTimeoutMs,
    180_000
  );
  const maxFileSizeBytes = clampPositive(
    input?.maxFileSizeBytes,
    DEFAULT_UPLOAD_RUNNER_LIMITS.maxFileSizeBytes,
    25 * 1024 * 1024
  );
  return {
    maxRequestTimeoutMs,
    requestTimeoutMs: clampPositive(
      input?.requestTimeoutMs,
      DEFAULT_UPLOAD_RUNNER_LIMITS.requestTimeoutMs,
      maxRequestTimeoutMs
    ),
    maxFileSizeBytes,
    maxTotalUploadBytesPerTest: clampPositive(
      input?.maxTotalUploadBytesPerTest,
      Math.max(DEFAULT_UPLOAD_RUNNER_LIMITS.maxTotalUploadBytesPerTest, maxFileSizeBytes),
      50 * 1024 * 1024
    ),
    maxFilesPerTest: clampPositive(
      input?.maxFilesPerTest,
      DEFAULT_UPLOAD_RUNNER_LIMITS.maxFilesPerTest,
      25
    ),
    maxResponseBytes: clampPositive(
      input?.maxResponseBytes,
      DEFAULT_UPLOAD_RUNNER_LIMITS.maxResponseBytes,
      5 * 1024 * 1024
    ),
    maxRequestsPerRun: clampPositive(
      input?.maxRequestsPerRun,
      DEFAULT_UPLOAD_RUNNER_LIMITS.maxRequestsPerRun,
      300
    ),
    maxRedirects: clampPositive(
      input?.maxRedirects,
      DEFAULT_UPLOAD_RUNNER_LIMITS.maxRedirects,
      15
    ),
    maxTestCases: clampPositive(
      input?.maxTestCases,
      DEFAULT_UPLOAD_RUNNER_LIMITS.maxTestCases,
      100
    ),
  };
}

export function validateUploadTestCases(
  testCases: UploadTestCaseDefinition[],
  limits: ResolvedUploadRunnerLimits
): void {
  if (!Array.isArray(testCases) || testCases.length === 0) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      "At least one upload test case definition is required."
    );
  }
  if (testCases.length > limits.maxTestCases) {
    throw new ApiAgentError(
      "INVALID_TEST_CONFIG",
      "validation",
      `Too many upload test cases in one run (max ${limits.maxTestCases}).`
    );
  }

  const seenIds = new Set<string>();
  for (const tc of testCases) {
    if (!tc.id || typeof tc.id !== "string" || !tc.id.trim()) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        "Every upload test case must have a non-empty id."
      );
    }
    if (seenIds.has(tc.id)) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Duplicate upload test case id: "${tc.id}".`
      );
    }
    seenIds.add(tc.id);

    if (!tc.name || typeof tc.name !== "string") {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Upload test "${tc.id}" must have a name.`
      );
    }
    const method = tc.method ?? "POST";
    if (!SUPPORTED_UPLOAD_METHODS.includes(method)) {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Upload test "${tc.id}" uses unsupported method "${String(method)}". Supported: POST, PUT, PATCH.`
      );
    }
    if (!tc.pathOrUrl || typeof tc.pathOrUrl !== "string") {
      throw new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        `Upload test "${tc.id}" must specify pathOrUrl.`
      );
    }
    normalizeExpectedStatuses(tc.expectedStatus);

    if (tc.files && tc.files.length > limits.maxFilesPerTest) {
      throw new ApiAgentError(
        "TOO_MANY_FILES",
        "validation",
        `Upload test "${tc.id}" attaches ${tc.files.length} files (max ${limits.maxFilesPerTest}).`
      );
    }
  }
}

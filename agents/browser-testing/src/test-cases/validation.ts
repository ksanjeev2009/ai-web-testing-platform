/**
 * Configurable test case validation, default runner limits,
 * and default smoke-test suite builder.
 */

import {
  BrowserAgentError,
  type ResolvedRunnerLimits,
  type RunnerLimits,
  type TestCaseDefinition,
} from "../types.js";

export const DEFAULT_RUNNER_LIMITS: ResolvedRunnerLimits = {
  testTimeoutMs: 30_000,
  maxTestTimeoutMs: 60_000,
  navigationTimeoutMs: 15_000,
  actionTimeoutMs: 5_000,
  maxRequestsPerTest: 100,
  maxLinksToCheck: 15,
  maxRedirects: 5,
  maxScreenshotsPerRun: 20,
  maxConsoleEntriesPerTest: 50,
  maxTextSnippetLength: 500,
};

function clampPositive(value: number | undefined, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.min(Math.floor(value), max);
}

export function resolveRunnerLimits(input?: RunnerLimits): ResolvedRunnerLimits {
  const maxTestTimeoutMs = clampPositive(
    input?.maxTestTimeoutMs,
    DEFAULT_RUNNER_LIMITS.maxTestTimeoutMs,
    180_000
  );
  return {
    maxTestTimeoutMs,
    testTimeoutMs: clampPositive(input?.testTimeoutMs, DEFAULT_RUNNER_LIMITS.testTimeoutMs, maxTestTimeoutMs),
    navigationTimeoutMs: clampPositive(
      input?.navigationTimeoutMs,
      DEFAULT_RUNNER_LIMITS.navigationTimeoutMs,
      maxTestTimeoutMs
    ),
    actionTimeoutMs: clampPositive(
      input?.actionTimeoutMs,
      DEFAULT_RUNNER_LIMITS.actionTimeoutMs,
      maxTestTimeoutMs
    ),
    maxRequestsPerTest: clampPositive(input?.maxRequestsPerTest, DEFAULT_RUNNER_LIMITS.maxRequestsPerTest, 500),
    maxLinksToCheck: clampPositive(input?.maxLinksToCheck, DEFAULT_RUNNER_LIMITS.maxLinksToCheck, 50),
    maxRedirects: clampPositive(input?.maxRedirects, DEFAULT_RUNNER_LIMITS.maxRedirects, 15),
    maxScreenshotsPerRun: clampPositive(input?.maxScreenshotsPerRun, DEFAULT_RUNNER_LIMITS.maxScreenshotsPerRun, 50),
    maxConsoleEntriesPerTest: clampPositive(
      input?.maxConsoleEntriesPerTest,
      DEFAULT_RUNNER_LIMITS.maxConsoleEntriesPerTest,
      200
    ),
    maxTextSnippetLength: clampPositive(
      input?.maxTextSnippetLength,
      DEFAULT_RUNNER_LIMITS.maxTextSnippetLength,
      2000
    ),
  };
}

/**
 * Validates test case definitions before launching Playwright.
 */
export function validateTestCases(testCases: TestCaseDefinition[]): void {
  if (!Array.isArray(testCases) || testCases.length === 0) {
    throw new BrowserAgentError(
      "INVALID_TEST_CONFIG",
      "At least one test case definition is required."
    );
  }
  if (testCases.length > 50) {
    throw new BrowserAgentError(
      "INVALID_TEST_CONFIG",
      "Too many test cases in a single run (max 50)."
    );
  }

  const seenIds = new Set<string>();
  for (const tc of testCases) {
    if (!tc.id || typeof tc.id !== "string" || !tc.id.trim()) {
      throw new BrowserAgentError("INVALID_TEST_CONFIG", "Every test case must have a non-empty id.");
    }
    if (seenIds.has(tc.id)) {
      throw new BrowserAgentError("INVALID_TEST_CONFIG", `Duplicate test case id: "${tc.id}".`);
    }
    seenIds.add(tc.id);

    if (!tc.name || typeof tc.name !== "string") {
      throw new BrowserAgentError("INVALID_TEST_CONFIG", `Test "${tc.id}" must have a name.`);
    }
    if (!Array.isArray(tc.assertions) || tc.assertions.length === 0) {
      throw new BrowserAgentError(
        "INVALID_TEST_CONFIG",
        `Test "${tc.id}" must define at least one explicit assertion so PASS is never claimed without verification.`
      );
    }
  }
}

/**
 * Resolves a test case's relative path or URL against the approved target URL.
 */
export function resolveTestUrl(baseTargetUrl: string, pathOrUrl?: string): string {
  if (!pathOrUrl || pathOrUrl.trim().length === 0) {
    return baseTargetUrl;
  }
  return new URL(pathOrUrl, baseTargetUrl).toString();
}

/**
 * Generates a safe, non-destructive default smoke test suite for any authorized website.
 */
export function createDefaultSmokeTestSuite(maxLinksToCheck = 10): TestCaseDefinition[] {
  return [
    {
      id: "page-load-smoke",
      name: "Page loads cleanly",
      description: "Verifies the target URL responds with HTTP 200-399 and renders a visible body with no console errors.",
      assertions: [
        { type: "httpStatus", min: 200, max: 399, description: "HTTP status is 2xx or 3xx" },
        { type: "elementVisible", selector: "body", description: "Document body is visible" },
        { type: "noConsoleErrors", description: "No console or uncaught page errors" },
      ],
    },
    {
      id: "same-origin-links",
      name: "Same-origin links are reachable",
      description: "Checks a bounded sample of visible same-origin anchor links for HTTP errors (4xx/5xx).",
      assertions: [
        {
          type: "noBrokenLinks",
          maxLinks: maxLinksToCheck,
          description: `First ${maxLinksToCheck} same-origin links return HTTP < 400`,
        },
      ],
    },
  ];
}

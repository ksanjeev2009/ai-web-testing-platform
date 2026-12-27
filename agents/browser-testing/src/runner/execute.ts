/**
 * Structured, fault-isolated test runner for Agent 1 (AI Browser Testing Agent).
 *
 * Design guarantees:
 * - Every test executes inside a fresh, isolated Playwright BrowserContext.
 * - Single test failures, timeouts, or errors never crash the remaining tests.
 * - Browser and context resources are always cleaned up in `finally` blocks.
 * - Deterministic test status (`PASS` / `FAIL` / `ERROR`) is locked BEFORE any
 *   optional advisory AI explanation runs.
 * - A test is only marked `PASS` when all its assertions executed and succeeded.
 */

import crypto from "node:crypto";
import path from "node:path";
import type { Browser, Page } from "playwright-core";
import {
  BrowserAgentError,
  type AgentDescriptor,
  type AssertionResult,
  type BrowserTestRunInput,
  type BrowserTestRunResult,
  type FailureAnalysisProvider,
  type OverallStatus,
  type ResolvedRunnerLimits,
  type TestAction,
  type TestCaseDefinition,
  type TestCaseResult,
  type TestStatus,
} from "../types.js";
import {
  closeBrowserSafely,
  createGuardedContext,
  launchIsolatedBrowser,
  type CleanupTracker,
} from "../browser/lifecycle.js";
import { serializeAgentError, TestDiagnosticsCollector } from "../diagnostics/collector.js";
import { sanitizeText, sanitizeUrl } from "../diagnostics/redactor.js";
import { validateTargetUrl } from "../security/url-validator.js";
import {
  createDefaultSmokeTestSuite,
  resolveRunnerLimits,
  resolveTestUrl,
  validateTestCases,
} from "../test-cases/validation.js";
import { evaluateAssertion } from "./assertions.js";
import { createFailureAnalysisProvider } from "../ai/analyzer.js";

export const BROWSER_TESTING_AGENT_DESCRIPTOR: AgentDescriptor = Object.freeze({
  id: "agent-01-browser-testing",
  name: "AI Browser Testing Agent",
  version: "0.1.0",
  slot: 1,
  description:
    "Executes authorized, deterministic Playwright browser tests with SSRF/redirect guards, failure diagnostics, and optional advisory AI failure explanations.",
  capabilities: Object.freeze([
    "url-validation-ssrf-guard",
    "isolated-playwright-execution",
    "declarative-assertions",
    "navigation-and-form-checks",
    "broken-link-detection",
    "failure-screenshot-capture",
    "secret-redaction",
    "optional-ai-failure-analysis",
  ]),
});

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new BrowserAgentError(
          "TEST_TIMEOUT",
          `${label} exceeded timeout of ${timeoutMs}ms.`,
          { retryable: true, details: { timeoutMs } }
        )
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runAction(
  action: TestAction,
  page: Page,
  primaryTargetUrl: string,
  limits: ResolvedRunnerLimits,
  diagnostics: TestDiagnosticsCollector
): Promise<void> {
  const timeout = limits.actionTimeoutMs;
  switch (action.type) {
    case "navigate": {
      const nextUrl = resolveTestUrl(primaryTargetUrl, action.pathOrUrl);
      const response = await page.goto(nextUrl, {
        waitUntil: "domcontentloaded",
        timeout: limits.navigationTimeoutMs,
      });
      diagnostics.httpStatus = response ? response.status() : null;
      diagnostics.finalUrl = page.url();
      diagnostics.pageTitle = await page.title().catch(() => "");
      return;
    }
    case "click":
      await page.locator(action.selector).first().click({ timeout });
      return;
    case "fill":
      await page.locator(action.selector).first().fill(action.value, { timeout });
      return;
    case "select":
      await page.locator(action.selector).first().selectOption(action.value, { timeout });
      return;
    case "press":
      await page.locator(action.selector).first().press(action.key, { timeout });
      return;
    case "waitForSelector":
      await page
        .locator(action.selector)
        .first()
        .waitFor({ state: action.state ?? "visible", timeout });
      return;
    case "hover":
      await page.locator(action.selector).first().hover({ timeout });
      return;
  }
}

function determineTestStatus(assertions: AssertionResult[], hadRuntimeError: boolean): TestStatus {
  if (hadRuntimeError) return "ERROR";
  if (assertions.length === 0) return "ERROR";
  if (assertions.some((a) => a.status === "ERROR")) return "ERROR";
  if (assertions.some((a) => a.status === "FAIL")) return "FAIL";
  if (assertions.every((a) => a.status === "PASS")) return "PASS";
  return "ERROR";
}

function determineOverallStatus(results: TestCaseResult[], hasRunError: boolean): OverallStatus {
  if (hasRunError) return "ERROR";
  if (results.length === 0) return "ERROR";
  if (results.some((t) => t.status === "ERROR")) return "ERROR";
  if (results.some((t) => t.status === "FAIL")) return "FAIL";
  return "PASS";
}

function summarizeBehavior(assertions: AssertionResult[]): {
  expectedBehavior?: string;
  actualBehavior?: string;
} {
  if (assertions.length === 0) return {};
  const failed = assertions.filter((a) => a.status !== "PASS");
  if (failed.length === 0) {
    return {
      expectedBehavior: `All ${assertions.length} assertion(s) pass.`,
      actualBehavior: `All ${assertions.length} assertion(s) passed.`,
    };
  }
  const first = failed[0]!;
  return {
    expectedBehavior: first.expected,
    actualBehavior: first.actual,
  };
}

export interface RunBrowserTestsDependencies {
  aiProvider?: FailureAnalysisProvider;
}

export async function runBrowserTests(
  input: BrowserTestRunInput,
  deps: RunBrowserTestsDependencies = {}
): Promise<BrowserTestRunResult> {
  const runId = input.runId?.trim() || crypto.randomUUID();
  const startedAtDate = new Date();
  const startedAt = startedAtDate.toISOString();
  const startMs = Date.now();
  const limits = resolveRunnerLimits(input.limits);
  const browserOptions = {
    ...input.browser,
    allowLoopbackForLocalTesting:
      input.browser?.allowLoopbackForLocalTesting ??
      process.env.ALLOW_LOOPBACK_FOR_LOCAL_TESTING === "true",
  };
  const artifactsRoot =
    browserOptions.artifactsDir ||
    process.env.BROWSER_AGENT_ARTIFACTS_DIR ||
    path.join(process.cwd(), "artifacts");
  const runArtifactsDir = path.join(artifactsRoot, runId);
  const screenshotBudgetRef = { count: 0 };

  const aiProvider = deps.aiProvider ?? createFailureAnalysisProvider();
  const aiAnalysisEnabled = Boolean(
    aiProvider.enabled && (input.enableAiAnalysis ?? true)
  );

  const tracker: CleanupTracker = {
    browserLaunched: false,
    browserClosed: false,
    contextsOpened: 0,
    contextsClosed: 0,
  };

  const sanitizedInputUrl = sanitizeUrl(input.targetUrl ?? "");
  let browser: Browser | null = null;

  const buildEarlyErrorResult = (err: unknown): BrowserTestRunResult => {
    const completedAt = new Date().toISOString();
    return {
      runId,
      agent: BROWSER_TESTING_AGENT_DESCRIPTOR,
      targetUrl: sanitizedInputUrl,
      authorizationScope: input.authorization?.scopeNote
        ? sanitizeText(input.authorization.scopeNote, 200)
        : undefined,
      startedAt,
      completedAt,
      durationMs: Math.max(0, Date.now() - startMs),
      overallStatus: "ERROR",
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
      errorTests: 0,
      aiAnalysisEnabled,
      tests: [],
      runError: serializeAgentError(err, "TARGET_BLOCKED"),
      cleanup: { ...tracker },
    };
  };

  // 1. Validate primary target URL & explicit authorization BEFORE launching browser.
  let validatedTarget;
  try {
    validatedTarget = await validateTargetUrl(input.targetUrl, {
      authorization: input.authorization,
      allowLoopbackForLocalTesting: browserOptions.allowLoopbackForLocalTesting,
      skipDnsLookup: browserOptions.skipDnsLookup,
      contextLabel: "target URL",
    });
  } catch (err) {
    return buildEarlyErrorResult(err);
  }

  // 2. Resolve and validate test cases.
  const testCases: TestCaseDefinition[] =
    input.testCases ?? createDefaultSmokeTestSuite(limits.maxLinksToCheck);
  try {
    validateTestCases(testCases);
  } catch (err) {
    return buildEarlyErrorResult(err);
  }

  // 3. Launch browser once for the run; each test gets an isolated context.
  try {
    browser = await launchIsolatedBrowser(browserOptions, limits, tracker, input.hooks);
  } catch (err) {
    return buildEarlyErrorResult(err);
  }

  const testResults: TestCaseResult[] = [];

  try {
    for (const testCase of testCases) {
      const testStartedAt = new Date().toISOString();
      const testStartMs = Date.now();
      const testTimeoutMs = Math.min(
        testCase.timeoutMs ?? limits.testTimeoutMs,
        limits.maxTestTimeoutMs
      );
      const diagnostics = new TestDiagnosticsCollector(
        limits,
        runArtifactsDir,
        screenshotBudgetRef
      );
      const assertionResults: AssertionResult[] = [];
      let testError: unknown = null;
      let resolvedTestUrl = validatedTarget.sanitized;
      let guarded: Awaited<ReturnType<typeof createGuardedContext>> | null = null;

      try {
        // Validate each test case's specific URL/path before opening the context.
        const rawCaseUrl = resolveTestUrl(validatedTarget.url.toString(), testCase.pathOrUrl);
        const validatedCaseUrl = await validateTargetUrl(rawCaseUrl, {
          authorization: input.authorization,
          primaryOrigin: validatedTarget.origin,
          enforceOriginScope: true,
          allowLoopbackForLocalTesting: browserOptions.allowLoopbackForLocalTesting,
          skipDnsLookup: browserOptions.skipDnsLookup,
          contextLabel: `test "${testCase.id}" URL`,
        });
        resolvedTestUrl = validatedCaseUrl.sanitized;

        guarded = await createGuardedContext({
          browser,
          testId: testCase.id,
          primaryOrigin: validatedTarget.origin,
          authorization: input.authorization,
          browserOptions,
          limits,
          diagnostics,
          tracker,
          hooks: input.hooks,
        });

        const { page, getBlockedNavigationError } = guarded;

        await withTimeout(
          (async () => {
            // Initial navigation
            try {
              const response = await page.goto(validatedCaseUrl.url.toString(), {
                waitUntil: "domcontentloaded",
                timeout: limits.navigationTimeoutMs,
              });
              const blockedErr = getBlockedNavigationError();
              if (blockedErr) throw blockedErr;

              diagnostics.httpStatus = response ? response.status() : null;
              diagnostics.finalUrl = page.url();
              diagnostics.pageTitle = await page.title().catch(() => "");
            } catch (navErr) {
              const blockedErr = getBlockedNavigationError();
              if (blockedErr) throw blockedErr;
              if (navErr instanceof Error && /timeout/i.test(navErr.message)) {
                throw new BrowserAgentError(
                  "NAVIGATION_TIMEOUT",
                  `Navigation to "${resolvedTestUrl}" timed out after ${limits.navigationTimeoutMs}ms.`,
                  { retryable: true, cause: navErr }
                );
              }
              throw new BrowserAgentError(
                "NAVIGATION_FAILED",
                `Navigation to "${resolvedTestUrl}" failed: ${sanitizeText(
                  navErr instanceof Error ? navErr.message : String(navErr),
                  300
                )}`,
                { cause: navErr }
              );
            }

            // Execute optional declarative actions
            if (testCase.actions && testCase.actions.length > 0) {
              for (const action of testCase.actions) {
                try {
                  await runAction(action, page, validatedTarget.url.toString(), limits, diagnostics);
                  const blockedErr = getBlockedNavigationError();
                  if (blockedErr) throw blockedErr;
                } catch (actionErr) {
                  if (actionErr instanceof BrowserAgentError) throw actionErr;
                  throw new BrowserAgentError(
                    "ACTION_FAILED",
                    `Action "${action.type}" failed: ${sanitizeText(
                      actionErr instanceof Error ? actionErr.message : String(actionErr),
                      300
                    )}`,
                    { cause: actionErr }
                  );
                }
              }
              diagnostics.finalUrl = page.url();
              diagnostics.pageTitle = await page.title().catch(() => diagnostics.pageTitle ?? "");
            }

            // Evaluate all configured assertions deterministically
            for (const assertion of testCase.assertions) {
              const result = await evaluateAssertion(assertion, {
                page,
                primaryOrigin: validatedTarget.origin,
                authorization: input.authorization,
                browserOptions,
                limits,
                diagnostics,
              });
              assertionResults.push(result);
            }
          })(),
          testTimeoutMs,
          `Test "${testCase.id}"`
        );
      } catch (err) {
        testError = err;
      }

      // Compute immutable deterministic status BEFORE screenshots & optional AI analysis.
      const deterministicStatus = determineTestStatus(assertionResults, testError !== null);

      // Best-effort screenshot capture before disposing context.
      if (guarded) {
        if (deterministicStatus === "FAIL") {
          await diagnostics.captureScreenshot(guarded.page, testCase.id, "failure");
        } else if (deterministicStatus === "ERROR") {
          await diagnostics.captureScreenshot(guarded.page, testCase.id, "error");
        } else if (browserOptions.captureScreenshotsOnPass) {
          await diagnostics.captureScreenshot(guarded.page, testCase.id, "pass");
        }
        await guarded.dispose();
      }

      const serializedError = testError
        ? serializeAgentError(testError, "UNEXPECTED_ERROR")
        : undefined;
      const behavior = summarizeBehavior(assertionResults);

      // Optional advisory AI failure analysis (never overrides deterministic status).
      let aiAnalysis = undefined;
      if (aiAnalysisEnabled && deterministicStatus !== "PASS") {
        try {
          const failedAssertions = assertionResults
            .filter((a) => a.status !== "PASS")
            .map((a) => ({
              type: a.type,
              expected: a.expected,
              actual: a.actual,
              errorSummary: a.errorSummary,
            }));
          const diagSnap = diagnostics.toSnapshot();
          const analysis = await aiProvider.analyzeFailure({
            testId: testCase.id,
            testName: testCase.name,
            testDescription: testCase.description,
            status: deterministicStatus,
            sanitizedTargetUrl: resolvedTestUrl,
            errorSummary:
              serializedError?.message ??
              failedAssertions[0]?.errorSummary ??
              "One or more assertions failed.",
            failedAssertions,
            consoleErrors: diagSnap.consoleErrors.map((e) => e.text),
            networkIssues: diagSnap.networkIssues.map((n) => `${n.outcome}: ${n.reason} (${n.url})`),
          });
          if (analysis) {
            aiAnalysis = { ...analysis, advisoryOnly: true as const };
          }
        } catch {
          // Never allow optional AI failure explanations to impact test result.
          aiAnalysis = undefined;
        }
      }

      const completedResult: TestCaseResult = {
        id: testCase.id,
        name: testCase.name,
        description: testCase.description,
        targetUrl: resolvedTestUrl,
        status: deterministicStatus,
        startedAt: testStartedAt,
        completedAt: new Date().toISOString(),
        durationMs: Math.max(0, Date.now() - testStartMs),
        expectedBehavior: behavior.expectedBehavior,
        actualBehavior: behavior.actualBehavior ?? serializedError?.message,
        assertions: assertionResults,
        error: serializedError,
        diagnostics: diagnostics.toSnapshot(),
        aiAnalysis,
      };

      testResults.push(completedResult);
      input.hooks?.onTestCompleted?.(completedResult);
    }
  } finally {
    await closeBrowserSafely(browser, tracker, input.hooks);
  }

  const passedTests = testResults.filter((t) => t.status === "PASS").length;
  const failedTests = testResults.filter((t) => t.status === "FAIL").length;
  const errorTests = testResults.filter((t) => t.status === "ERROR").length;
  const overallStatus = determineOverallStatus(testResults, false);

  return {
    runId,
    agent: BROWSER_TESTING_AGENT_DESCRIPTOR,
    targetUrl: validatedTarget.sanitized,
    authorizationScope: input.authorization.scopeNote
      ? sanitizeText(input.authorization.scopeNote, 200)
      : undefined,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startMs),
    overallStatus,
    totalTests: testResults.length,
    passedTests,
    failedTests,
    errorTests,
    aiAnalysisEnabled,
    tests: testResults,
    cleanup: { ...tracker },
  };
}

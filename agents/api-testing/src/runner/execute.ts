/**
 * Fault-isolated API test runner for Agent 2 (AI API & Backend Testing Agent).
 */

import crypto from "node:crypto";
import {
  sanitizeText,
  sanitizeUrl,
} from "../../../browser-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiAssertionResult,
  ApiOverallStatus,
  ApiTestCaseResult,
  ApiTestRunInput,
  ApiTestRunResult,
  ApiTestStatus,
} from "../types.js";
import { serializeApiError } from "../errors/handler.js";
import {
  assertMethodPermitted,
  buildEndpointUrl,
  resolveHeaderEnvRefs,
  validateApiTargetUrl,
} from "../security/target-guard.js";
import {
  normalizeExpectedStatuses,
  resolveApiRunnerLimits,
  validateApiTestCases,
} from "../test-cases/validation.js";
import { executeHttpRequestSafely } from "../http/client.js";
import { evaluateApiAssertions } from "../assertions/evaluator.js";

export const API_TESTING_AGENT_DESCRIPTOR: AgentDescriptor = Object.freeze({
  id: "agent-02-api-testing",
  name: "AI API & Backend Testing Agent",
  version: "0.1.0",
  slot: 2,
  description:
    "Executes authorized, deterministic HTTP API tests (GET/POST/PUT/PATCH/DELETE) with SSRF/redirect guards, response validation, timing, and secret redaction.",
  capabilities: Object.freeze([
    "http-method-testing",
    "status-and-header-validation",
    "json-schema-field-checks",
    "json-value-assertions",
    "response-duration-metrics",
    "ssrf-and-redirect-guard",
    "secret-header-redaction",
  ]),
});

function determineTestStatus(assertions: ApiAssertionResult[], hadError: boolean): ApiTestStatus {
  if (hadError) return "ERROR";
  if (assertions.length === 0) return "ERROR";
  if (assertions.some((a) => a.status === "ERROR")) return "ERROR";
  if (assertions.some((a) => a.status === "FAIL")) return "FAIL";
  return "PASS";
}

function determineOverallStatus(results: ApiTestCaseResult[], hasRunError: boolean): ApiOverallStatus {
  if (hasRunError) return "ERROR";
  if (results.length === 0) return "ERROR";
  if (results.some((t) => t.status === "ERROR")) return "ERROR";
  if (results.some((t) => t.status === "FAIL")) return "FAIL";
  if (results.every((t) => t.status === "SKIPPED")) return "SKIPPED";
  return "PASS";
}

function buildRecommendation(
  errorCode: string | undefined,
  failedAssertionName: string | undefined
): string | undefined {
  switch (errorCode) {
    case "AUTHORIZATION_REQUIRED":
      return "Confirm ownership or permission by setting authorization.confirmed = true (or --authorized in CLI).";
    case "TARGET_BLOCKED":
      return "Use an authorized public http(s) endpoint, or enable allowLoopbackForLocalTesting only for local fixtures.";
    case "REDIRECT_BLOCKED":
      return "Ensure the API stays within the authorized origin and does not redirect to private or external hosts.";
    case "DESTRUCTIVE_METHOD_BLOCKED":
      return "Explicitly opt in via options.allowDestructiveMethods = true or include DELETE in permittedMethods.";
    case "METHOD_NOT_PERMITTED":
      return "Add the HTTP method to permittedMethods if this endpoint test is authorized.";
    case "MISSING_SECRET_ENV":
      return "Set the required environment variable before running the suite; never hardcode secrets in config JSON.";
    case "REQUEST_TIMEOUT":
      return "Check endpoint latency or increase requestTimeoutMs within safe limits.";
    case "NETWORK_ERROR":
    case "DNS_RESOLUTION_FAILED":
      return "Verify the host is reachable, DNS resolves properly, and the service port is listening.";
    case "RESPONSE_TOO_LARGE":
      return "Target a smaller paginated endpoint or increase maxResponseBytes if the payload is expected.";
  }

  if (!failedAssertionName) return undefined;
  if (failedAssertionName === "HTTP status code") {
    return "Verify route configuration, request payload/auth headers, and server logs for the returned status code.";
  }
  if (failedAssertionName === "Valid JSON response") {
    return "Confirm the endpoint returns valid JSON and check whether an HTML error page or empty body was returned.";
  }
  if (failedAssertionName.startsWith("Required JSON field")) {
    return "Check the backend response schema and ensure the required field path matches the API contract.";
  }
  if (failedAssertionName === "Response Content-Type") {
    return "Set the expected Content-Type response header on the server (e.g., application/json).";
  }
  return "Compare the API response payload and headers against the expected assertion contract.";
}

export async function runApiTests(input: ApiTestRunInput): Promise<ApiTestRunResult> {
  const runId = input.runId?.trim() || crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const limits = resolveApiRunnerLimits(input.limits);
  const options = input.options ?? {};
  const allowLoopback =
    options.allowLoopbackForLocalTesting ??
    process.env.ALLOW_LOOPBACK_FOR_LOCAL_TESTING === "true";
  const skipDnsLookup = options.skipDnsLookup === true;
  const counters = { requestsSent: 0, blockedRequests: 0 };

  const sanitizedBaseUrl = sanitizeUrl(input.targetUrl ?? "");
  let targetService = input.serviceName?.trim() || "unknown-service";
  try {
    if (!input.serviceName?.trim()) {
      targetService = new URL(input.targetUrl).host;
    }
  } catch {
    // Keep fallback service name for invalid URLs.
  }

  const buildEarlyError = (err: unknown): ApiTestRunResult => ({
    runId,
    agent: API_TESTING_AGENT_DESCRIPTOR,
    targetService: sanitizeText(targetService, 120),
    targetUrl: sanitizedBaseUrl,
    authorizationScope: input.authorization?.scopeNote
      ? sanitizeText(input.authorization.scopeNote, 200)
      : undefined,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startMs),
    overallStatus: "ERROR",
    totalTests: 0,
    passedTests: 0,
    failedTests: 0,
    skippedTests: 0,
    errorTests: 0,
    requestsSent: counters.requestsSent,
    blockedRequests: counters.blockedRequests,
    tests: [],
    runError: serializeApiError(err),
  });

  // 1. Validate base URL & explicit authorization BEFORE sending any requests.
  let validatedTarget;
  try {
    validatedTarget = await validateApiTargetUrl(input.targetUrl, {
      authorization: input.authorization,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup,
      contextLabel: "API base URL",
    });
  } catch (err) {
    return buildEarlyError(err);
  }

  // 2. Validate test case suite.
  try {
    validateApiTestCases(input.testCases, limits);
  } catch (err) {
    return buildEarlyError(err);
  }

  const testResults: ApiTestCaseResult[] = [];

  // 3. Execute each test case independently.
  for (const testCase of input.testCases) {
    const testStartedAt = new Date().toISOString();
    const testStartMs = Date.now();
    const expectedStatus = normalizeExpectedStatuses(testCase.expectedStatus);
    const timeoutMs = Math.min(testCase.timeoutMs ?? limits.requestTimeoutMs, limits.maxRequestTimeoutMs);
    const maxResponseBytes = Math.min(testCase.maxResponseBytes ?? limits.maxResponseBytes, limits.maxResponseBytes);

    input.hooks?.onTestStarted?.(testCase.id);

    let endpoint = sanitizeUrl(testCase.pathOrUrl);

    // Handle explicitly skipped test cases without sending any HTTP request.
    if (testCase.skip === true) {
      const reason = testCase.skipReason
        ? sanitizeText(testCase.skipReason, 240)
        : "Marked as skipped in test configuration.";
      const skippedResult: ApiTestCaseResult = {
        id: testCase.id,
        name: testCase.name,
        description: testCase.description,
        endpoint,
        method: testCase.method,
        expectedStatus,
        actualStatus: null,
        status: "SKIPPED",
        durationMs: 0,
        startedAt: testStartedAt,
        completedAt: new Date().toISOString(),
        expectedBehavior: `Skipped (${reason})`,
        actualBehavior: `Test was not executed: ${reason}`,
        assertions: [],
        responseMeta: {
          bytesRead: 0,
          redirectsFollowed: 0,
          sanitizedHeaders: {},
        },
      };
      testResults.push(skippedResult);
      input.hooks?.onTestCompleted?.(skippedResult);
      continue;
    }

    let actualStatus: number | null = null;
    let assertions: ApiAssertionResult[] = [];
    let executionError: unknown = null;
    let responseMeta: ApiTestCaseResult["responseMeta"] = {
      bytesRead: 0,
      redirectsFollowed: 0,
      sanitizedHeaders: {},
    };

    try {
      assertMethodPermitted(
        testCase.method,
        input.permittedMethods,
        options.allowDestructiveMethods === true
      );

      const rawEndpoint = buildEndpointUrl(
        validatedTarget.url.toString(),
        testCase.pathOrUrl,
        testCase.query
      );
      const validatedEndpoint = await validateApiTargetUrl(rawEndpoint, {
        authorization: input.authorization,
        primaryOrigin: validatedTarget.origin,
        enforceOriginScope: true,
        allowLoopbackForLocalTesting: allowLoopback,
        skipDnsLookup,
        contextLabel: `test "${testCase.id}" endpoint`,
      });
      endpoint = validatedEndpoint.sanitized;

      const envResolvedHeaders = resolveHeaderEnvRefs(testCase.headerEnvRefs);
      const mergedHeaders: Record<string, string> = {
        ...(input.defaultHeaders ?? {}),
        ...(testCase.headers ?? {}),
        ...envResolvedHeaders,
      };

      const httpResult = await executeHttpRequestSafely({
        url: validatedEndpoint.url.toString(),
        method: testCase.method,
        headers: mergedHeaders,
        body: testCase.body,
        primaryOrigin: validatedTarget.origin,
        authorization: input.authorization,
        limits,
        timeoutMs,
        maxResponseBytes,
        allowLoopbackForLocalTesting: allowLoopback,
        skipDnsLookup,
        userAgent: options.userAgent,
        counters,
      });

      actualStatus = httpResult.status;
      responseMeta = {
        finalUrl: sanitizeUrl(httpResult.finalUrl),
        contentType: httpResult.contentType,
        bytesRead: httpResult.bytesRead,
        redirectsFollowed: httpResult.redirectsFollowed,
        sanitizedHeaders: httpResult.sanitizedHeaders,
      };

      assertions = evaluateApiAssertions(testCase, expectedStatus, httpResult);
    } catch (err) {
      executionError = err;
    }

    const status = determineTestStatus(assertions, executionError !== null);
    const serializedError = executionError ? serializeApiError(executionError) : undefined;
    const failedAssertion = assertions.find((a) => a.status !== "PASS");

    const expectedBehavior =
      expectedStatus.length === 1
        ? `${testCase.method} returns HTTP ${expectedStatus[0]} and satisfies all assertions.`
        : `${testCase.method} returns HTTP [${expectedStatus.join(", ")}] and satisfies all assertions.`;

    const actualBehavior = serializedError
      ? `${serializedError.category} error (${serializedError.code}): ${serializedError.message}`
      : failedAssertion
        ? `${failedAssertion.name}: expected ${failedAssertion.expected}, got ${failedAssertion.actual}.`
        : `HTTP ${actualStatus} — all ${assertions.length} assertion(s) passed.`;

    const testResult: ApiTestCaseResult = {
      id: testCase.id,
      name: testCase.name,
      description: testCase.description,
      endpoint,
      method: testCase.method,
      expectedStatus,
      actualStatus,
      status,
      durationMs: Math.max(0, Date.now() - testStartMs),
      startedAt: testStartedAt,
      completedAt: new Date().toISOString(),
      expectedBehavior,
      actualBehavior,
      assertions,
      responseMeta,
      failureExplanation: serializedError?.message ?? failedAssertion?.explanation,
      recommendation: buildRecommendation(serializedError?.code, failedAssertion?.name),
      error: serializedError,
    };

    testResults.push(testResult);
    input.hooks?.onTestCompleted?.(testResult);
  }

  const passedTests = testResults.filter((t) => t.status === "PASS").length;
  const failedTests = testResults.filter((t) => t.status === "FAIL").length;
  const skippedTests = testResults.filter((t) => t.status === "SKIPPED").length;
  const errorTests = testResults.filter((t) => t.status === "ERROR").length;

  return {
    runId,
    agent: API_TESTING_AGENT_DESCRIPTOR,
    targetService: sanitizeText(targetService, 120),
    targetUrl: validatedTarget.sanitized,
    authorizationScope: input.authorization.scopeNote
      ? sanitizeText(input.authorization.scopeNote, 200)
      : undefined,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startMs),
    overallStatus: determineOverallStatus(testResults, false),
    totalTests: testResults.length,
    passedTests,
    failedTests,
    skippedTests,
    errorTests,
    requestsSent: counters.requestsSent,
    blockedRequests: counters.blockedRequests,
    tests: testResults,
  };
}

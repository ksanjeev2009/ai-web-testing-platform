/**
 * Fault-isolated runner for Agent 3 (AI File Upload & Media Testing Agent).
 * Guarantees isolated per-run temp workspace cleanup in `finally`.
 */

import crypto from "node:crypto";
import { sanitizeText, sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  buildEndpointUrl,
  normalizeExpectedStatuses,
  resolveHeaderEnvRefs,
  serializeApiError,
  validateApiTargetUrl,
  type AgentDescriptor,
  type ApiAssertionResult,
  type ApiOverallStatus,
  type ApiTestStatus,
} from "../../../api-testing/src/index.js";
import type {
  UploadedFileMetadata,
  UploadEvidenceRef,
  UploadTestCaseResult,
  UploadTestRunInput,
  UploadTestRunResult,
} from "../types.js";
import {
  resolveUploadRunnerLimits,
  validateUploadTestCases,
} from "../test-cases/validation.js";
import { createTempWorkspace } from "../storage/temp-workspace.js";
import {
  executeMultipartUploadSafely,
  prepareUploadFiles,
} from "../http/multipart-client.js";
import { evaluateUploadAssertions } from "../assertions/evaluator.js";
import { runBrowserPreviewVerification } from "../browser/preview-check.js";

export const MEDIA_UPLOAD_AGENT_DESCRIPTOR: AgentDescriptor = Object.freeze({
  id: "agent-03-media-upload-testing",
  name: "AI File Upload & Media Testing Agent",
  version: "0.1.0",
  slot: 3,
  description:
    "Tests authorized multipart file uploads, file validation, MIME/extension checks, boundary limits, media/thumbnail retrieval (via Agent 2), and rendered previews (via Agent 1).",
  capabilities: Object.freeze([
    "single-and-multi-file-upload",
    "filename-sanitization-traversal-guard",
    "mime-extension-and-magic-byte-checks",
    "size-boundary-and-timeout-tests",
    "media-and-thumbnail-retrieval",
    "browser-preview-verification",
    "isolated-temp-cleanup",
    "secret-redaction",
  ]),
});

function determineTestStatus(assertions: ApiAssertionResult[], hadError: boolean): ApiTestStatus {
  if (hadError) return "ERROR";
  if (assertions.length === 0) return "ERROR";
  if (assertions.some((a) => a.status === "ERROR")) return "ERROR";
  if (assertions.some((a) => a.status === "FAIL")) return "FAIL";
  return "PASS";
}

function determineOverallStatus(results: UploadTestCaseResult[], hasRunError: boolean): ApiOverallStatus {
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
      return "Confirm target ownership or permission by setting authorization.confirmed = true.";
    case "TARGET_BLOCKED":
      return "Use an authorized public http(s) URL, or enable allowLoopbackForLocalTesting only for local fixtures.";
    case "REDIRECT_BLOCKED":
      return "Ensure upload and media endpoints remain within the authorized target origin.";
    case "PATH_TRAVERSAL_BLOCKED":
      return "Sanitize filenames to strip traversal sequences (../, separators, null bytes) before uploading.";
    case "INVALID_CONTENT_TYPE":
      return "Use a valid MIME type formatted as type/subtype without CRLF or control characters.";
    case "UPLOAD_FILE_TOO_LARGE":
    case "UPLOAD_TOTAL_TOO_LARGE":
      return "Reduce test fixture size or adjust limits.maxFileSizeBytes / maxTotalUploadBytesPerTest if intentional.";
    case "REQUEST_TIMEOUT":
      return "Investigate upload processing latency or increase requestTimeoutMs within safe bounds.";
    case "NETWORK_ERROR":
      return "Verify the upload endpoint is reachable and listening.";
    case "RESPONSE_TOO_LARGE":
      return "Return concise JSON metadata instead of raw file bytes in upload responses.";
    case "MISSING_SECRET_ENV":
      return "Set the required environment variable for headerEnvRefs instead of hardcoding secrets.";
  }

  if (!failedAssertionName) return undefined;
  if (failedAssertionName === "Upload HTTP status") {
    return "Verify server upload validation rules, field names, and expected status code.";
  }
  if (failedAssertionName === "MIME type matches file extension") {
    return "Ensure uploaded fixtures and server validation agree on allowed MIME types and extensions.";
  }
  if (failedAssertionName.startsWith("Media retrieval")) {
    return "Confirm the server stores and serves uploaded media/thumbnails with correct HTTP status and Content-Type.";
  }
  if (failedAssertionName.startsWith("Browser preview")) {
    return "Inspect the preview page DOM and console errors using Agent 1 diagnostics.";
  }
  return "Review the failed assertion details against the target application's upload contract.";
}

export async function runMediaUploadTests(
  input: UploadTestRunInput
): Promise<UploadTestRunResult> {
  const runId = input.runId?.trim() || crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const limits = resolveUploadRunnerLimits(input.limits);
  const options = input.options ?? {};
  const allowLoopback =
    options.allowLoopbackForLocalTesting ??
    process.env.ALLOW_LOOPBACK_FOR_LOCAL_TESTING === "true";
  const skipDnsLookup = options.skipDnsLookup === true;
  const counters = { requestsSent: 0, blockedRequests: 0 };
  const workspace = createTempWorkspace(runId, options.tempRootDir);

  const sanitizedBaseUrl = sanitizeUrl(input.targetUrl ?? "");
  let targetService = input.serviceName?.trim() || "unknown-service";
  try {
    if (!input.serviceName?.trim()) {
      targetService = new URL(input.targetUrl).host;
    }
  } catch {
    // Keep fallback service name for invalid URLs.
  }

  const buildEarlyError = (err: unknown): UploadTestRunResult => ({
    runId,
    agent: MEDIA_UPLOAD_AGENT_DESCRIPTOR,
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
    tempCleanup: {
      tempDirCreated: workspace.created,
      tempDirRemoved: workspace.removed,
    },
    runError: serializeApiError(err),
  });

  // 1. Validate primary target URL & explicit authorization BEFORE touching disk or network.
  let validatedTarget;
  try {
    validatedTarget = await validateApiTargetUrl(input.targetUrl, {
      authorization: input.authorization,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup,
      contextLabel: "upload base URL",
    });
  } catch (err) {
    return buildEarlyError(err);
  }

  // 2. Validate test case definitions.
  try {
    validateUploadTestCases(input.testCases, limits);
  } catch (err) {
    return buildEarlyError(err);
  }

  const testResults: UploadTestCaseResult[] = [];

  try {
    for (const testCase of input.testCases) {
      const testStartedAt = new Date().toISOString();
      const testStartMs = Date.now();
      const method = testCase.method ?? "POST";
      const expectedStatus = normalizeExpectedStatuses(testCase.expectedStatus);
      const timeoutMs = Math.min(testCase.timeoutMs ?? limits.requestTimeoutMs, limits.maxRequestTimeoutMs);
      const maxResponseBytes = Math.min(testCase.maxResponseBytes ?? limits.maxResponseBytes, limits.maxResponseBytes);

      input.hooks?.onTestStarted?.(testCase.id);

      let endpoint = sanitizeUrl(testCase.pathOrUrl);

      if (testCase.skip === true) {
        const reason = testCase.skipReason
          ? sanitizeText(testCase.skipReason, 240)
          : "Marked as skipped in test configuration.";
        const skippedResult: UploadTestCaseResult = {
          id: testCase.id,
          name: testCase.name,
          description: testCase.description,
          category: testCase.category,
          endpoint,
          method,
          expectedStatus,
          actualStatus: null,
          status: "SKIPPED",
          durationMs: 0,
          startedAt: testStartedAt,
          completedAt: new Date().toISOString(),
          files: [],
          expectedBehavior: `Skipped (${reason})`,
          actualBehavior: `Test was not executed: ${reason}`,
          assertions: [],
          evidence: [],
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

      let fileMetadata: UploadedFileMetadata[] = [];
      let actualStatus: number | null = null;
      let assertions: ApiAssertionResult[] = [];
      let evidence: UploadEvidenceRef[] = [];
      let executionError: unknown = null;
      let responseMeta: UploadTestCaseResult["responseMeta"] = {
        bytesRead: 0,
        redirectsFollowed: 0,
        sanitizedHeaders: {},
      };

      try {
        // Prepare and validate files (sanitization, traversal, MIME, size limits).
        const { metadata, prepared } = prepareUploadFiles(testCase.files, limits);
        fileMetadata = metadata;

        // Validate endpoint URL.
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
          contextLabel: `upload test "${testCase.id}" endpoint`,
        });
        endpoint = validatedEndpoint.sanitized;

        const envHeaders = resolveHeaderEnvRefs(testCase.headerEnvRefs);
        const mergedHeaders: Record<string, string> = {
          ...(input.defaultHeaders ?? {}),
          ...(testCase.headers ?? {}),
          ...envHeaders,
        };

        const uploadResponse = await executeMultipartUploadSafely({
          url: validatedEndpoint.url.toString(),
          method,
          headers: mergedHeaders,
          fields: testCase.fields,
          preparedFiles: prepared,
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

        actualStatus = uploadResponse.status;
        responseMeta = {
          finalUrl: sanitizeUrl(uploadResponse.finalUrl),
          contentType: uploadResponse.contentType,
          bytesRead: uploadResponse.bytesRead,
          redirectsFollowed: uploadResponse.redirectsFollowed,
          sanitizedHeaders: uploadResponse.sanitizedHeaders,
        };

        const evalOutcome = await evaluateUploadAssertions({
          testCase,
          expectedStatuses: expectedStatus,
          uploadResponse,
          fileMetadata,
          primaryOrigin: validatedTarget.origin,
          baseTargetUrl: validatedTarget.url.toString(),
          authorization: input.authorization,
          limits,
          timeoutMs,
          allowLoopbackForLocalTesting: allowLoopback,
          skipDnsLookup,
          headers: mergedHeaders,
          counters,
        });

        assertions = evalOutcome.assertions;
        evidence = evalOutcome.evidence;

        if (testCase.browserPreviewCheck) {
          await workspace.ensureDir();
          const previewOutcome = await runBrowserPreviewVerification({
            check: testCase.browserPreviewCheck,
            baseTargetUrl: validatedTarget.url.toString(),
            parsedJson: evalOutcome.parsedJson,
            authorization: input.authorization,
            allowLoopbackForLocalTesting: allowLoopback,
            headless: options.browserHeadless ?? true,
            timeoutMs,
            artifactsDir: workspace.runDir,
          });
          assertions.push(...previewOutcome.assertions);
          evidence.push(...previewOutcome.evidence);
        }
      } catch (err) {
        executionError = err;
      }

      const status = determineTestStatus(assertions, executionError !== null);
      const serializedError = executionError ? serializeApiError(executionError) : undefined;
      const failedAssertion = assertions.find((a) => a.status !== "PASS");

      const expectedBehavior =
        expectedStatus.length === 1
          ? `${method} returns HTTP ${expectedStatus[0]} and satisfies all upload/media assertions.`
          : `${method} returns HTTP [${expectedStatus.join(", ")}] and satisfies all upload/media assertions.`;

      const actualBehavior = serializedError
        ? `${serializedError.category} error (${serializedError.code}): ${serializedError.message}`
        : failedAssertion
          ? `${failedAssertion.name}: expected ${failedAssertion.expected}, got ${failedAssertion.actual}.`
          : `HTTP ${actualStatus} — all ${assertions.length} assertion(s) passed.`;

      const result: UploadTestCaseResult = {
        id: testCase.id,
        name: testCase.name,
        description: testCase.description,
        category: testCase.category,
        endpoint,
        method,
        expectedStatus,
        actualStatus,
        status,
        durationMs: Math.max(0, Date.now() - testStartMs),
        startedAt: testStartedAt,
        completedAt: new Date().toISOString(),
        files: fileMetadata,
        expectedBehavior,
        actualBehavior,
        assertions,
        evidence,
        responseMeta,
        failureExplanation: serializedError?.message ?? failedAssertion?.explanation,
        recommendation: buildRecommendation(serializedError?.code, failedAssertion?.name),
        error: serializedError,
      };

      testResults.push(result);
      input.hooks?.onTestCompleted?.(result);
    }
  } finally {
    await workspace.cleanup();
  }

  const passedTests = testResults.filter((t) => t.status === "PASS").length;
  const failedTests = testResults.filter((t) => t.status === "FAIL").length;
  const skippedTests = testResults.filter((t) => t.status === "SKIPPED").length;
  const errorTests = testResults.filter((t) => t.status === "ERROR").length;

  return {
    runId,
    agent: MEDIA_UPLOAD_AGENT_DESCRIPTOR,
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
    tempCleanup: {
      tempDirCreated: workspace.created,
      tempDirRemoved: workspace.removed,
    },
  };
}

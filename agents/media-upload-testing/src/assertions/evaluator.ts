/**
 * Deterministic assertion evaluators for Agent 3, including media/thumbnail
 * retrieval checks that directly reuse Agent 2's SSRF-safe GET client.
 */

import { sanitizeText, sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  detectJsonValueType,
  executeHttpRequestSafely,
  getJsonPath,
  isSensitiveHeaderName,
  normalizeExpectedStatuses,
  parseJsonSafely,
  type ApiAssertionResult,
  type JsonValueAssertion,
  type TargetAuthorization,
} from "../../../api-testing/src/index.js";
import type {
  ResolvedUploadRunnerLimits,
  UploadedFileMetadata,
  UploadEvidenceRef,
  UploadTestCaseDefinition,
} from "../types.js";
import type { MultipartExecutionResult } from "../http/multipart-client.js";

function formatScalar(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "string") return sanitizeText(value, 140);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `Array(length=${value.length})`;
  return "Object";
}

function evalJsonAssertion(a: JsonValueAssertion, root: unknown): ApiAssertionResult {
  const lookup = getJsonPath(root, a.path);
  switch (a.type) {
    case "exists":
      return {
        name: a.description ?? `JSON path "${a.path}" exists`,
        status: lookup.found ? "PASS" : "FAIL",
        expected: `Path "${a.path}" present`,
        actual: lookup.found ? formatScalar(lookup.value) : "Missing",
        explanation: lookup.found ? undefined : `Required field "${a.path}" is missing.`,
      };
    case "notExists":
      return {
        name: a.description ?? `JSON path "${a.path}" absent`,
        status: !lookup.found ? "PASS" : "FAIL",
        expected: `Path "${a.path}" absent`,
        actual: lookup.found ? formatScalar(lookup.value) : "Absent",
        explanation: !lookup.found ? undefined : `Unexpected field "${a.path}" was returned.`,
      };
    case "equals":
      return {
        name: a.description ?? `JSON path "${a.path}" equals ${formatScalar(a.expected)}`,
        status: lookup.found && lookup.value === a.expected ? "PASS" : "FAIL",
        expected: formatScalar(a.expected),
        actual: lookup.found ? formatScalar(lookup.value) : "Missing",
        explanation:
          lookup.found && lookup.value === a.expected
            ? undefined
            : `Expected "${a.path}" to equal ${formatScalar(a.expected)}.`,
      };
    case "contains": {
      const ok = lookup.found && typeof lookup.value === "string" && lookup.value.includes(a.expected);
      return {
        name: a.description ?? `JSON path "${a.path}" contains "${a.expected}"`,
        status: ok ? "PASS" : "FAIL",
        expected: `String containing "${sanitizeText(a.expected, 100)}"`,
        actual: lookup.found ? formatScalar(lookup.value) : "Missing",
        explanation: ok ? undefined : `Expected "${a.path}" to contain "${sanitizeText(a.expected, 100)}".`,
      };
    }
    case "typeIs": {
      const actualType = lookup.found ? detectJsonValueType(lookup.value) : "missing";
      const ok = lookup.found && actualType === a.expectedType;
      return {
        name: a.description ?? `JSON path "${a.path}" is ${a.expectedType}`,
        status: ok ? "PASS" : "FAIL",
        expected: a.expectedType,
        actual: actualType,
        explanation: ok ? undefined : `Expected type "${a.expectedType}" at "${a.path}", got "${actualType}".`,
      };
    }
    case "arrayMinLength": {
      const len = lookup.found && Array.isArray(lookup.value) ? lookup.value.length : -1;
      const ok = len >= a.min;
      return {
        name: a.description ?? `Array "${a.path}" length >= ${a.min}`,
        status: ok ? "PASS" : "FAIL",
        expected: `>= ${a.min}`,
        actual: len >= 0 ? `${len}` : "Not an array",
        explanation: ok ? undefined : `Expected array "${a.path}" to have at least ${a.min} item(s).`,
      };
    }
    case "arrayLength": {
      const len = lookup.found && Array.isArray(lookup.value) ? lookup.value.length : -1;
      const ok = len === a.length;
      return {
        name: a.description ?? `Array "${a.path}" length == ${a.length}`,
        status: ok ? "PASS" : "FAIL",
        expected: `${a.length}`,
        actual: len >= 0 ? `${len}` : "Not an array",
        explanation: ok ? undefined : `Expected array "${a.path}" to have length ${a.length}.`,
      };
    }
  }
}

export async function evaluateUploadAssertions(params: {
  testCase: UploadTestCaseDefinition;
  expectedStatuses: number[];
  uploadResponse: MultipartExecutionResult;
  fileMetadata: UploadedFileMetadata[];
  primaryOrigin: string;
  baseTargetUrl: string;
  authorization: TargetAuthorization;
  limits: ResolvedUploadRunnerLimits;
  timeoutMs: number;
  allowLoopbackForLocalTesting: boolean;
  skipDnsLookup: boolean;
  headers: Record<string, string>;
  counters: { requestsSent: number; blockedRequests: number };
}): Promise<{
  assertions: ApiAssertionResult[];
  evidence: UploadEvidenceRef[];
  parsedJson: unknown;
}> {
  const {
    testCase,
    expectedStatuses,
    uploadResponse,
    fileMetadata,
    primaryOrigin,
    baseTargetUrl,
    authorization,
    limits,
    timeoutMs,
    allowLoopbackForLocalTesting,
    skipDnsLookup,
    headers,
    counters,
  } = params;

  const assertions: ApiAssertionResult[] = [];
  const evidence: UploadEvidenceRef[] = [];
  let parsedJson: unknown = undefined;

  // 1. HTTP status assertion
  const statusOk = expectedStatuses.includes(uploadResponse.status);
  assertions.push({
    name: "Upload HTTP status",
    status: statusOk ? "PASS" : "FAIL",
    expected:
      expectedStatuses.length === 1
        ? `HTTP ${expectedStatuses[0]}`
        : `HTTP in [${expectedStatuses.join(", ")}]`,
    actual: `HTTP ${uploadResponse.status}`,
    explanation: statusOk
      ? undefined
      : `Expected HTTP ${expectedStatuses.join(" or ")}, received HTTP ${uploadResponse.status}.`,
  });

  // 2. Content-Type assertion
  if (testCase.expectedContentType) {
    const actualCt = uploadResponse.contentType ?? "(missing)";
    const ok = Boolean(
      uploadResponse.contentType &&
        uploadResponse.contentType.toLowerCase().includes(testCase.expectedContentType.toLowerCase())
    );
    assertions.push({
      name: "Upload response Content-Type",
      status: ok ? "PASS" : "FAIL",
      expected: `Contains "${testCase.expectedContentType}"`,
      actual: sanitizeText(actualCt, 120),
      explanation: ok
        ? undefined
        : `Expected Content-Type containing "${testCase.expectedContentType}", got "${sanitizeText(actualCt, 120)}".`,
    });
  }

  // 3. Expected headers assertion (sensitive values redacted)
  if (testCase.expectedHeaders) {
    for (const [name, expectedVal] of Object.entries(testCase.expectedHeaders)) {
      const actualVal = uploadResponse.headers.get(name);
      const sensitive = isSensitiveHeaderName(name);
      const ok = Boolean(
        actualVal !== null && actualVal.toLowerCase().includes(expectedVal.toLowerCase())
      );
      assertions.push({
        name: `Response header "${name}"`,
        status: ok ? "PASS" : "FAIL",
        expected: sensitive ? "Present (redacted)" : `Contains "${sanitizeText(expectedVal, 100)}"`,
        actual: actualVal === null ? "(missing)" : sensitive ? "[REDACTED]" : sanitizeText(actualVal, 120),
        explanation: ok ? undefined : `Response header "${name}" did not match expectation.`,
      });
    }
  }

  // 4. Optional MIME/extension consistency assertion
  if (testCase.expectMimeMatchesExtension) {
    const mismatched = fileMetadata.filter((f) => !f.mimeMatchesExtension);
    assertions.push({
      name: "MIME type matches file extension",
      status: mismatched.length === 0 ? "PASS" : "FAIL",
      expected: "All attached files match their declared MIME type",
      actual:
        mismatched.length === 0
          ? `All ${fileMetadata.length} file(s) consistent`
          : `Mismatch: ${mismatched.map((m) => `${m.sanitizedFilename} (${m.declaredContentType})`).join(", ")}`,
      explanation:
        mismatched.length === 0
          ? undefined
          : `Declared MIME type does not match extension for ${mismatched.map((m) => m.sanitizedFilename).join(", ")}.`,
    });
  }

  // 5. JSON parsing & field/value assertions
  const needsJson = Boolean(
    testCase.expectJson ||
      (testCase.requiredJsonFields && testCase.requiredJsonFields.length > 0) ||
      (testCase.jsonAssertions && testCase.jsonAssertions.length > 0) ||
      (testCase.mediaRetrievalChecks && testCase.mediaRetrievalChecks.length > 0) ||
      testCase.browserPreviewCheck?.previewUrlJsonPath
  );

  if (needsJson) {
    const parsed = parseJsonSafely(uploadResponse.bodyText);
    if (!parsed.ok) {
      assertions.push({
        name: "Valid JSON upload response",
        status: "FAIL",
        expected: "Valid JSON payload",
        actual: "Malformed or non-JSON response",
        explanation: `Failed to parse upload response as JSON: ${sanitizeText(parsed.errorMessage ?? "invalid JSON", 180)}`,
      });
      return { assertions, evidence, parsedJson: undefined };
    }

    parsedJson = parsed.value;
    assertions.push({
      name: "Valid JSON upload response",
      status: "PASS",
      expected: "Valid JSON payload",
      actual: "Parsed successfully",
    });

    if (testCase.requiredJsonFields) {
      for (const fieldPath of testCase.requiredJsonFields) {
        const lookup = getJsonPath(parsedJson, fieldPath);
        assertions.push({
          name: `Required JSON field "${fieldPath}"`,
          status: lookup.found ? "PASS" : "FAIL",
          expected: `Field "${fieldPath}" present`,
          actual: lookup.found ? formatScalar(lookup.value) : "Missing",
          explanation: lookup.found ? undefined : `Required field "${fieldPath}" missing from upload response.`,
        });
      }
    }

    if (testCase.jsonAssertions) {
      for (const jsonAssert of testCase.jsonAssertions) {
        assertions.push(evalJsonAssertion(jsonAssert, parsedJson));
      }
    }

    // 6. Media / thumbnail retrieval checks (reusing Agent 2's SSRF-safe GET executor!)
    if (testCase.mediaRetrievalChecks && testCase.mediaRetrievalChecks.length > 0) {
      for (const check of testCase.mediaRetrievalChecks) {
        const label = check.label ?? check.urlJsonPath;
        const lookup = getJsonPath(parsedJson, check.urlJsonPath);
        if (!lookup.found || typeof lookup.value !== "string" || !lookup.value.trim()) {
          assertions.push({
            name: `Media retrieval (${label})`,
            status: "FAIL",
            expected: `Valid URL string at "${check.urlJsonPath}"`,
            actual: lookup.found ? formatScalar(lookup.value) : "Missing",
            explanation: `Upload response did not return a URL string at "${check.urlJsonPath}".`,
          });
          evidence.push({
            kind: "media-retrieval",
            label,
            reference: `missing:${check.urlJsonPath}`,
            status: "FAIL",
          });
          continue;
        }

        let resolvedMediaUrl: string;
        try {
          resolvedMediaUrl = new URL(lookup.value, baseTargetUrl).toString();
        } catch {
          assertions.push({
            name: `Media retrieval (${label})`,
            status: "FAIL",
            expected: "Valid retrievable media URL",
            actual: sanitizeUrl(lookup.value),
            explanation: `Returned media URL "${sanitizeUrl(lookup.value)}" is malformed.`,
          });
          continue;
        }

        const expectedMediaStatuses = normalizeExpectedStatuses(check.expectedStatus ?? 200);
        try {
          const mediaResp = await executeHttpRequestSafely({
            url: resolvedMediaUrl,
            method: "GET",
            headers,
            primaryOrigin,
            authorization,
            limits: {
              requestTimeoutMs: timeoutMs,
              maxRequestTimeoutMs: limits.maxRequestTimeoutMs,
              maxResponseBytes: limits.maxResponseBytes,
              maxRequestsPerRun: limits.maxRequestsPerRun,
              maxRedirects: limits.maxRedirects,
              maxTestCases: limits.maxTestCases,
            },
            timeoutMs,
            maxResponseBytes: limits.maxResponseBytes,
            allowLoopbackForLocalTesting,
            skipDnsLookup,
            counters,
          });

          const statusPass = expectedMediaStatuses.includes(mediaResp.status);
          const ctPass =
            !check.expectedContentType ||
            Boolean(
              mediaResp.contentType &&
                mediaResp.contentType.toLowerCase().includes(check.expectedContentType.toLowerCase())
            );
          const sizePass = check.requireNonEmpty === false || mediaResp.bytesRead > 0;
          const ok = statusPass && ctPass && sizePass;

          assertions.push({
            name: `Media retrieval (${label})`,
            status: ok ? "PASS" : "FAIL",
            expected: `HTTP [${expectedMediaStatuses.join(",")}]${
              check.expectedContentType ? `, Content-Type "${check.expectedContentType}"` : ""
            }${check.requireNonEmpty === false ? "" : ", non-empty"}`,
            actual: `HTTP ${mediaResp.status}, ${mediaResp.contentType ?? "unknown"}, ${mediaResp.bytesRead} bytes`,
            explanation: ok
              ? undefined
              : !statusPass
                ? `Media URL returned HTTP ${mediaResp.status}.`
                : !ctPass
                  ? `Media Content-Type "${mediaResp.contentType ?? "(missing)"}" did not match "${check.expectedContentType}".`
                  : "Media response body was empty (0 bytes).",
          });

          evidence.push({
            kind: "media-retrieval",
            label,
            reference: sanitizeUrl(mediaResp.finalUrl),
            status: ok ? "PASS" : "FAIL",
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          assertions.push({
            name: `Media retrieval (${label})`,
            status: "ERROR",
            expected: "Safe reachable media resource",
            actual: "Retrieval failed or blocked",
            explanation: sanitizeText(msg, 240),
          });
          evidence.push({
            kind: "media-retrieval",
            label,
            reference: sanitizeUrl(resolvedMediaUrl),
            status: "ERROR",
          });
        }
      }
    }
  }

  return { assertions, evidence, parsedJson };
}

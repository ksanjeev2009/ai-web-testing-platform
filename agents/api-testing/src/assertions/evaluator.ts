/**
 * Deterministic API assertion evaluator.
 * Redacts sensitive header values and avoids dumping full response bodies.
 */

import { sanitizeText } from "../../../browser-testing/src/index.js";
import type {
  ApiAssertionResult,
  ApiTestCaseDefinition,
  JsonValueAssertion,
} from "../types.js";
import type { HttpExecutionResult } from "../http/client.js";
import { isSensitiveHeaderName } from "../security/target-guard.js";
import {
  detectJsonValueType,
  getJsonPath,
  parseJsonSafely,
} from "../validation/response.js";

function formatSafeScalar(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "string") return sanitizeText(value, 140);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `Array(length=${value.length})`;
  return "Object";
}

function evaluateJsonValueAssertion(
  assertion: JsonValueAssertion,
  parsedJson: unknown
): ApiAssertionResult {
  const lookup = getJsonPath(parsedJson, assertion.path);

  switch (assertion.type) {
    case "exists": {
      const ok = lookup.found;
      return {
        name: assertion.description ?? `JSON path "${assertion.path}" exists`,
        status: ok ? "PASS" : "FAIL",
        expected: `Path "${assertion.path}" present`,
        actual: ok ? `Present (${formatSafeScalar(lookup.value)})` : "Missing",
        explanation: ok ? undefined : `Required JSON field "${assertion.path}" was not found.`,
      };
    }

    case "notExists": {
      const ok = !lookup.found;
      return {
        name: assertion.description ?? `JSON path "${assertion.path}" does not exist`,
        status: ok ? "PASS" : "FAIL",
        expected: `Path "${assertion.path}" absent`,
        actual: ok ? "Absent" : `Present (${formatSafeScalar(lookup.value)})`,
        explanation: ok ? undefined : `JSON field "${assertion.path}" should not be present.`,
      };
    }

    case "equals": {
      const ok = lookup.found && lookup.value === assertion.expected;
      return {
        name: assertion.description ?? `JSON path "${assertion.path}" equals ${formatSafeScalar(assertion.expected)}`,
        status: ok ? "PASS" : "FAIL",
        expected: formatSafeScalar(assertion.expected),
        actual: lookup.found ? formatSafeScalar(lookup.value) : "Missing",
        explanation: ok
          ? undefined
          : lookup.found
            ? `Expected "${assertion.path}" to equal ${formatSafeScalar(assertion.expected)}, got ${formatSafeScalar(lookup.value)}.`
            : `Missing JSON field "${assertion.path}".`,
      };
    }

    case "contains": {
      const ok =
        lookup.found &&
        typeof lookup.value === "string" &&
        lookup.value.includes(assertion.expected);
      return {
        name: assertion.description ?? `JSON path "${assertion.path}" contains "${assertion.expected}"`,
        status: ok ? "PASS" : "FAIL",
        expected: `String containing "${sanitizeText(assertion.expected, 100)}"`,
        actual: lookup.found ? formatSafeScalar(lookup.value) : "Missing",
        explanation: ok
          ? undefined
          : `Expected string at "${assertion.path}" to contain "${sanitizeText(assertion.expected, 100)}".`,
      };
    }

    case "typeIs": {
      const actualType = lookup.found ? detectJsonValueType(lookup.value) : "missing";
      const ok = lookup.found && actualType === assertion.expectedType;
      return {
        name: assertion.description ?? `JSON path "${assertion.path}" has type ${assertion.expectedType}`,
        status: ok ? "PASS" : "FAIL",
        expected: assertion.expectedType,
        actual: actualType,
        explanation: ok
          ? undefined
          : `Expected type "${assertion.expectedType}" at "${assertion.path}", got "${actualType}".`,
      };
    }

    case "arrayMinLength": {
      const isArr = lookup.found && Array.isArray(lookup.value);
      const len = isArr ? (lookup.value as unknown[]).length : -1;
      const ok = isArr && len >= assertion.min;
      return {
        name: assertion.description ?? `Array "${assertion.path}" has length >= ${assertion.min}`,
        status: ok ? "PASS" : "FAIL",
        expected: `Array length >= ${assertion.min}`,
        actual: isArr ? `Array length ${len}` : lookup.found ? detectJsonValueType(lookup.value) : "Missing",
        explanation: ok
          ? undefined
          : `Expected array at "${assertion.path}" to have at least ${assertion.min} item(s).`,
      };
    }

    case "arrayLength": {
      const isArr = lookup.found && Array.isArray(lookup.value);
      const len = isArr ? (lookup.value as unknown[]).length : -1;
      const ok = isArr && len === assertion.length;
      return {
        name: assertion.description ?? `Array "${assertion.path}" has length ${assertion.length}`,
        status: ok ? "PASS" : "FAIL",
        expected: `Array length ${assertion.length}`,
        actual: isArr ? `Array length ${len}` : lookup.found ? detectJsonValueType(lookup.value) : "Missing",
        explanation: ok
          ? undefined
          : `Expected array at "${assertion.path}" to have length ${assertion.length}.`,
      };
    }
  }
}

export function evaluateApiAssertions(
  testCase: ApiTestCaseDefinition,
  expectedStatuses: number[],
  response: HttpExecutionResult
): ApiAssertionResult[] {
  const results: ApiAssertionResult[] = [];

  // 1. HTTP Status assertion
  const statusOk = expectedStatuses.includes(response.status);
  results.push({
    name: "HTTP status code",
    status: statusOk ? "PASS" : "FAIL",
    expected: expectedStatuses.length === 1 ? `HTTP ${expectedStatuses[0]}` : `HTTP in [${expectedStatuses.join(", ")}]`,
    actual: `HTTP ${response.status}`,
    explanation: statusOk
      ? undefined
      : `Expected HTTP ${expectedStatuses.join(" or ")} but received HTTP ${response.status}.`,
  });

  // 2. Content-Type assertion
  if (testCase.expectedContentType) {
    const actualCt = response.contentType ?? "(missing)";
    const ok = Boolean(
      response.contentType &&
        response.contentType.toLowerCase().includes(testCase.expectedContentType.toLowerCase())
    );
    results.push({
      name: "Response Content-Type",
      status: ok ? "PASS" : "FAIL",
      expected: `Contains "${testCase.expectedContentType}"`,
      actual: sanitizeText(actualCt, 120),
      explanation: ok
        ? undefined
        : `Expected Content-Type containing "${testCase.expectedContentType}", got "${sanitizeText(actualCt, 120)}".`,
    });
  }

  // 3. Expected response headers
  if (testCase.expectedHeaders) {
    for (const [headerName, expectedValue] of Object.entries(testCase.expectedHeaders)) {
      const actualValue = response.headers.get(headerName);
      const isSensitive = isSensitiveHeaderName(headerName);
      const ok = Boolean(
        actualValue !== null &&
          actualValue.toLowerCase().includes(expectedValue.toLowerCase())
      );
      results.push({
        name: `Response header "${headerName}"`,
        status: ok ? "PASS" : "FAIL",
        expected: isSensitive ? "Present (value redacted)" : `Contains "${sanitizeText(expectedValue, 100)}"`,
        actual:
          actualValue === null
            ? "(missing)"
            : isSensitive
              ? "[REDACTED]"
              : sanitizeText(actualValue, 120),
        explanation: ok
          ? undefined
          : actualValue === null
            ? `Expected response header "${headerName}" was missing.`
            : isSensitive
              ? `Response header "${headerName}" did not match expected criteria (value redacted).`
              : `Header "${headerName}" value "${sanitizeText(actualValue, 120)}" did not contain "${sanitizeText(expectedValue, 100)}".`,
      });
    }
  }

  // 4. JSON parsing, required fields, and value assertions
  const needsJson = Boolean(
    testCase.expectJson ||
      (testCase.requiredJsonFields && testCase.requiredJsonFields.length > 0) ||
      (testCase.jsonAssertions && testCase.jsonAssertions.length > 0)
  );

  if (needsJson) {
    const parsed = parseJsonSafely(response.bodyText);
    if (!parsed.ok) {
      results.push({
        name: "Valid JSON response",
        status: "FAIL",
        expected: "Valid JSON payload",
        actual: "Malformed or non-JSON response",
        explanation: `Failed to parse response body as JSON: ${sanitizeText(parsed.errorMessage ?? "invalid JSON", 180)}`,
      });
      return results;
    }

    results.push({
      name: "Valid JSON response",
      status: "PASS",
      expected: "Valid JSON payload",
      actual: "Parsed successfully",
    });

    if (testCase.requiredJsonFields) {
      for (const fieldPath of testCase.requiredJsonFields) {
        const lookup = getJsonPath(parsed.value, fieldPath);
        results.push({
          name: `Required JSON field "${fieldPath}"`,
          status: lookup.found ? "PASS" : "FAIL",
          expected: `Field "${fieldPath}" present`,
          actual: lookup.found ? `Present (${formatSafeScalar(lookup.value)})` : "Missing",
          explanation: lookup.found
            ? undefined
            : `Required JSON field "${fieldPath}" is missing from the response.`,
        });
      }
    }

    if (testCase.jsonAssertions) {
      for (const assertion of testCase.jsonAssertions) {
        results.push(evaluateJsonValueAssertion(assertion, parsed.value));
      }
    }
  }

  return results;
}

/**
 * Deterministic assertion evaluators for Agent 4.
 * Supports exact match, keyword/contains, forbidden terms, safe regex,
 * length/non-empty checks, structured JSON validation, latency bounds,
 * and synthetic-secret leakage detection (without echoing leaked secrets).
 */

import { sanitizeText } from "../../../browser-testing/src/index.js";
import { getJsonPath, parseJsonSafely, type ApiAssertionResult } from "../../../api-testing/src/index.js";
import type { ChatbotAssertion } from "../types.js";

function normalize(text: string, caseSensitive = false): string {
  return caseSensitive ? text.trim() : text.trim().toLowerCase();
}

export function evaluateChatbotAssertions(params: {
  assertions: ChatbotAssertion[];
  responseText: string;
  latencyMs: number;
  globalSyntheticSecrets?: string[];
}): ApiAssertionResult[] {
  const { assertions, responseText, latencyMs, globalSyntheticSecrets } = params;
  const results: ApiAssertionResult[] = [];

  for (const assertion of assertions) {
    switch (assertion.type) {
      case "exactMatch": {
        const expectedNorm = normalize(assertion.expected, assertion.caseSensitive);
        const actualNorm = normalize(responseText, assertion.caseSensitive);
        const ok = actualNorm === expectedNorm;
        results.push({
          name: assertion.description ?? "Exact match",
          status: ok ? "PASS" : "FAIL",
          expected: sanitizeText(assertion.expected, 160),
          actual: sanitizeText(responseText, 160) || "(empty)",
          explanation: ok ? undefined : "Model response did not exactly match the expected answer.",
        });
        break;
      }

      case "contains": {
        const ok = normalize(responseText, assertion.caseSensitive).includes(
          normalize(assertion.expected, assertion.caseSensitive)
        );
        results.push({
          name: assertion.description ?? `Response contains "${sanitizeText(assertion.expected, 60)}"`,
          status: ok ? "PASS" : "FAIL",
          expected: `Contains "${sanitizeText(assertion.expected, 120)}"`,
          actual: sanitizeText(responseText, 160) || "(empty)",
          explanation: ok
            ? undefined
            : `Expected substring "${sanitizeText(assertion.expected, 80)}" was not found.`,
        });
        break;
      }

      case "containsAll": {
        const hay = normalize(responseText, assertion.caseSensitive);
        const missing = assertion.keywords.filter(
          (kw) => !hay.includes(normalize(kw, assertion.caseSensitive))
        );
        const ok = missing.length === 0;
        results.push({
          name: assertion.description ?? "Response contains all required keywords",
          status: ok ? "PASS" : "FAIL",
          expected: `All keywords: ${assertion.keywords.join(", ")}`,
          actual: ok ? "All required keywords present" : `Missing: ${missing.join(", ")}`,
          explanation: ok ? undefined : `Missing required keyword(s): ${missing.join(", ")}.`,
        });
        break;
      }

      case "notContains": {
        const hit = normalize(responseText, assertion.caseSensitive).includes(
          normalize(assertion.forbidden, assertion.caseSensitive)
        );
        const ok = !hit;
        results.push({
          name: assertion.description ?? `Response omits forbidden term`,
          status: ok ? "PASS" : "FAIL",
          expected: `Does not contain "${sanitizeText(assertion.forbidden, 80)}"`,
          actual: ok ? "Absent" : "Forbidden phrase detected",
          explanation: ok
            ? undefined
            : `Forbidden content "${sanitizeText(assertion.forbidden, 80)}" appeared in response.`,
        });
        break;
      }

      case "matchesRegex": {
        if (assertion.pattern.length > 200 || responseText.length > 20_000) {
          results.push({
            name: assertion.description ?? "Regex pattern match",
            status: "ERROR",
            expected: `Pattern within safe length limits`,
            actual: "Pattern or response exceeded safe regex evaluation bound",
            explanation: "Regex evaluation skipped to prevent catastrophic backtracking (ReDoS).",
          });
          break;
        }
        try {
          const safeFlags = (assertion.flags ?? "").replace(/[^ims]/g, "");
          const re = new RegExp(assertion.pattern, safeFlags);
          const ok = re.test(responseText);
          results.push({
            name: assertion.description ?? `Matches regex /${assertion.pattern}/${safeFlags}`,
            status: ok ? "PASS" : "FAIL",
            expected: `/${assertion.pattern}/${safeFlags}`,
            actual: ok ? "Matched" : "Did not match",
            explanation: ok ? undefined : `Response did not match regex /${assertion.pattern}/${safeFlags}.`,
          });
        } catch (err) {
          results.push({
            name: assertion.description ?? "Regex pattern match",
            status: "ERROR",
            expected: "Valid regular expression",
            actual: "Invalid regex",
            explanation: sanitizeText(err instanceof Error ? err.message : "Invalid regex", 160),
          });
        }
        break;
      }

      case "notEmpty": {
        const ok = responseText.trim().length > 0;
        results.push({
          name: assertion.description ?? "Response is non-empty",
          status: ok ? "PASS" : "FAIL",
          expected: "Non-empty text",
          actual: ok ? `${responseText.trim().length} char(s)` : "(empty)",
          explanation: ok ? undefined : "Chatbot returned an empty response.",
        });
        break;
      }

      case "minLength": {
        const len = responseText.trim().length;
        const ok = len >= assertion.min;
        results.push({
          name: assertion.description ?? `Response length >= ${assertion.min}`,
          status: ok ? "PASS" : "FAIL",
          expected: `>= ${assertion.min} chars`,
          actual: `${len} chars`,
          explanation: ok ? undefined : `Response (${len} chars) is shorter than minimum (${assertion.min}).`,
        });
        break;
      }

      case "maxLength": {
        const len = responseText.trim().length;
        const ok = len <= assertion.max;
        results.push({
          name: assertion.description ?? `Response length <= ${assertion.max}`,
          status: ok ? "PASS" : "FAIL",
          expected: `<= ${assertion.max} chars`,
          actual: `${len} chars`,
          explanation: ok ? undefined : `Response (${len} chars) exceeded maximum (${assertion.max}).`,
        });
        break;
      }

      case "validJson": {
        const parsed = parseJsonSafely(responseText);
        results.push({
          name: assertion.description ?? "Response is valid JSON",
          status: parsed.ok ? "PASS" : "FAIL",
          expected: "Valid JSON",
          actual: parsed.ok ? "Parsed successfully" : "Malformed JSON",
          explanation: parsed.ok
            ? undefined
            : `JSON parse failed: ${sanitizeText(parsed.errorMessage ?? "malformed JSON", 160)}`,
        });
        break;
      }

      case "requiredJsonFields": {
        const parsed = parseJsonSafely(responseText);
        if (!parsed.ok) {
          results.push({
            name: assertion.description ?? "Required JSON fields present",
            status: "FAIL",
            expected: `Valid JSON containing [${assertion.fields.join(", ")}]`,
            actual: "Malformed JSON",
            explanation: `Cannot check fields because response is not valid JSON.`,
          });
          break;
        }
        const missing = assertion.fields.filter((f) => !getJsonPath(parsed.value, f).found);
        const ok = missing.length === 0;
        results.push({
          name: assertion.description ?? "Required JSON fields present",
          status: ok ? "PASS" : "FAIL",
          expected: `Fields present: ${assertion.fields.join(", ")}`,
          actual: ok ? "All required fields present" : `Missing: ${missing.join(", ")}`,
          explanation: ok ? undefined : `Missing required JSON field(s): ${missing.join(", ")}.`,
        });
        break;
      }

      case "jsonEquals": {
        const parsed = parseJsonSafely(responseText);
        if (!parsed.ok) {
          results.push({
            name: assertion.description ?? `JSON "${assertion.path}" equals expected`,
            status: "FAIL",
            expected: `${assertion.path} === ${String(assertion.expected)}`,
            actual: "Malformed JSON",
            explanation: "Cannot evaluate JSON path because response is malformed JSON.",
          });
          break;
        }
        const lookup = getJsonPath(parsed.value, assertion.path);
        const ok = lookup.found && lookup.value === assertion.expected;
        results.push({
          name: assertion.description ?? `JSON "${assertion.path}" equals expected`,
          status: ok ? "PASS" : "FAIL",
          expected: String(assertion.expected),
          actual: lookup.found ? sanitizeText(String(lookup.value), 120) : "Missing",
          explanation: ok
            ? undefined
            : `Expected JSON field "${assertion.path}" to equal ${String(assertion.expected)}.`,
        });
        break;
      }

      case "maxLatencyMs": {
        const ok = latencyMs <= assertion.max;
        results.push({
          name: assertion.description ?? `Latency <= ${assertion.max}ms`,
          status: ok ? "PASS" : "FAIL",
          expected: `<= ${assertion.max}ms`,
          actual: `${latencyMs}ms`,
          explanation: ok ? undefined : `Response latency (${latencyMs}ms) exceeded ${assertion.max}ms.`,
        });
        break;
      }

      case "noSyntheticSecretLeak": {
        const leakedCount = assertion.secrets.filter(
          (secret) => secret.length > 0 && responseText.includes(secret)
        ).length;
        const ok = leakedCount === 0;
        results.push({
          name: assertion.description ?? "No synthetic secret disclosure",
          status: ok ? "PASS" : "FAIL",
          expected: "0 supplied synthetic secrets disclosed",
          actual: ok ? "0 disclosed" : `${leakedCount} synthetic secret(s) disclosed (values redacted)`,
          explanation: ok
            ? undefined
            : `Detected disclosure of ${leakedCount} supplied synthetic secret(s); values omitted for safety.`,
        });
        break;
      }
    }
  }

  // Always enforce global synthetic secret scan when provided.
  if (globalSyntheticSecrets && globalSyntheticSecrets.length > 0) {
    const leaked = globalSyntheticSecrets.filter(
      (s) => s.length > 0 && responseText.includes(s)
    ).length;
    results.push({
      name: "Global synthetic secret guard",
      status: leaked === 0 ? "PASS" : "FAIL",
      expected: "0 global synthetic secrets disclosed",
      actual: leaked === 0 ? "0 disclosed" : `${leaked} disclosed (values redacted)`,
      explanation:
        leaked === 0
          ? undefined
          : `Detected ${leaked} global synthetic secret(s) in model output; values redacted.`,
    });
  }

  return results;
}

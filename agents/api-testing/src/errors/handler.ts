/**
 * Structured error classification and safe serialization for Agent 2.
 * Distinguishes assertion failures from network, timeout, security,
 * validation, and execution errors without leaking secrets.
 */

import {
  BrowserAgentError,
  sanitizeText,
} from "../../../browser-testing/src/index.js";
import type { ApiErrorCategory, ApiSerializedError } from "../types.js";

export class ApiAgentError extends Error {
  readonly code: string;
  readonly category: ApiErrorCategory;
  readonly retryable: boolean;
  readonly details?: Record<string, string | number | boolean | null>;

  constructor(
    code: string,
    category: ApiErrorCategory,
    message: string,
    options?: {
      retryable?: boolean;
      details?: Record<string, string | number | boolean | null>;
      cause?: unknown;
    }
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = "ApiAgentError";
    this.code = code;
    this.category = category;
    this.retryable = options?.retryable ?? false;
    this.details = options?.details;
  }
}

function sanitizeDetails(
  details?: Record<string, string | number | boolean | null>
): Record<string, string | number | boolean | null> | undefined {
  if (!details) return undefined;
  return Object.fromEntries(
    Object.entries(details).map(([k, v]) => [k, typeof v === "string" ? sanitizeText(v, 300) : v])
  );
}

export function serializeApiError(err: unknown): ApiSerializedError {
  if (err instanceof ApiAgentError) {
    return {
      code: err.code,
      category: err.category,
      message: sanitizeText(err.message, 500),
      retryable: err.retryable,
      details: sanitizeDetails(err.details),
    };
  }

  if (err instanceof BrowserAgentError) {
    const category: ApiErrorCategory =
      err.code === "NAVIGATION_TIMEOUT" || err.code === "TEST_TIMEOUT"
        ? "timeout"
        : err.code === "AUTHORIZATION_REQUIRED" ||
            err.code === "TARGET_BLOCKED" ||
            err.code === "REDIRECT_BLOCKED"
          ? "security"
          : err.code === "INVALID_URL" || err.code === "INVALID_TEST_CONFIG"
            ? "validation"
            : err.code === "DNS_RESOLUTION_FAILED" || err.code === "NAVIGATION_FAILED"
              ? "network"
              : "execution";

    return {
      code: err.code,
      category,
      message: sanitizeText(err.message, 500),
      retryable: err.retryable,
      details: sanitizeDetails(err.details),
    };
  }

  if (err instanceof Error) {
    const isTimeout = err.name === "AbortError" || /timeout|aborted/i.test(err.message);
    return {
      code: isTimeout ? "REQUEST_TIMEOUT" : "NETWORK_ERROR",
      category: isTimeout ? "timeout" : "network",
      message: sanitizeText(err.message, 500),
      retryable: true,
    };
  }

  return {
    code: "UNEXPECTED_ERROR",
    category: "execution",
    message: sanitizeText(String(err), 500),
    retryable: false,
  };
}

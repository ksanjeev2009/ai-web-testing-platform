/**
 * URL, target authorization, HTTP method allowlist, and header redaction guards
 * for Agent 2. Reuses Agent 1's battle-tested SSRF validator (`validateTargetUrl`).
 */

import {
  sanitizeText,
  sanitizeUrl,
  validateTargetUrl,
  type TargetAuthorization,
  type ValidatedUrlResult,
} from "../../../browser-testing/src/index.js";
import type { HttpMethod } from "../types.js";
import { ApiAgentError } from "../errors/handler.js";

export const ALL_SUPPORTED_METHODS: readonly HttpMethod[] = Object.freeze([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "api-key",
  "x-auth-token",
  "x-access-token",
  "x-csrf-token",
  "x-xsrf-token",
  "x-session-token",
  "x-amz-security-token",
]);

const SENSITIVE_HEADER_SUBSTRINGS = ["token", "secret", "password", "auth", "api-key", "apikey", "cookie", "session"];

export function isSensitiveHeaderName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (SENSITIVE_HEADER_NAMES.has(lower)) return true;
  return SENSITIVE_HEADER_SUBSTRINGS.some((part) => lower.includes(part));
}

/**
 * Redacts all sensitive header values before logging or returning metadata.
 */
export function sanitizeHeaders(
  headers: Headers | Record<string, string>
): Record<string, string> {
  const result: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      result[key] = isSensitiveHeaderName(key) ? "[REDACTED]" : sanitizeText(value, 300);
    });
    return result;
  }
  for (const [key, value] of Object.entries(headers)) {
    result[key] = isSensitiveHeaderName(key) ? "[REDACTED]" : sanitizeText(value, 300);
  }
  return result;
}

export function assertMethodPermitted(
  method: HttpMethod,
  permittedMethods?: readonly HttpMethod[],
  allowDestructiveMethods = false
): void {
  if (!ALL_SUPPORTED_METHODS.includes(method)) {
    throw new ApiAgentError(
      "METHOD_NOT_SUPPORTED",
      "validation",
      `Unsupported HTTP method "${method}". Supported: ${ALL_SUPPORTED_METHODS.join(", ")}.`
    );
  }
  if (permittedMethods && permittedMethods.length > 0 && !permittedMethods.includes(method)) {
    throw new ApiAgentError(
      "METHOD_NOT_PERMITTED",
      "security",
      `HTTP method "${method}" is not in the permittedMethods allowlist (${permittedMethods.join(", ")}).`
    );
  }
  // Destructive methods (DELETE) require explicit opt-in via allowDestructiveMethods
  // or listing "DELETE" explicitly in permittedMethods.
  if (
    method === "DELETE" &&
    !allowDestructiveMethods &&
    !(permittedMethods && permittedMethods.includes("DELETE"))
  ) {
    throw new ApiAgentError(
      "DESTRUCTIVE_METHOD_BLOCKED",
      "security",
      `DELETE requests require explicit authorization: set options.allowDestructiveMethods = true or include "DELETE" in permittedMethods.`
    );
  }
}

/**
 * Resolves header values from environment variable references without storing
 * secrets in test suite JSON configs.
 */
export function resolveHeaderEnvRefs(
  refs?: Record<string, string>,
  env: Record<string, string | undefined> = process.env
): Record<string, string> {
  if (!refs) return {};
  const resolved: Record<string, string> = {};
  for (const [headerName, envVarName] of Object.entries(refs)) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(envVarName)) {
      throw new ApiAgentError(
        "INVALID_SECRET_ENV_REF",
        "validation",
        `Invalid environment variable name "${sanitizeText(envVarName, 60)}" for header "${sanitizeText(headerName, 60)}".`
      );
    }
    const value = env[envVarName];
    if (!value || value.trim().length === 0) {
      throw new ApiAgentError(
        "MISSING_SECRET_ENV",
        "validation",
        `Required environment variable "${envVarName}" for header "${sanitizeText(headerName, 60)}" is not set.`
      );
    }
    resolved[headerName] = value;
  }
  return resolved;
}

/**
 * Resolves a relative path or full URL with optional query parameters safely.
 */
export function buildEndpointUrl(
  baseTargetUrl: string,
  pathOrUrl: string,
  query?: Record<string, string | number | boolean>
): string {
  let resolved: URL;
  try {
    resolved = new URL(pathOrUrl, baseTargetUrl);
  } catch {
    throw new ApiAgentError(
      "INVALID_URL",
      "validation",
      `Invalid endpoint path or URL: "${sanitizeUrl(pathOrUrl)}".`
    );
  }

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      resolved.searchParams.set(key, String(value));
    }
  }
  return resolved.toString();
}

/**
 * Validates an API target or redirect hop using Agent 1's SSRF/DNS/authorization rules.
 */
export async function validateApiTargetUrl(
  rawUrl: string,
  params: {
    authorization: TargetAuthorization;
    primaryOrigin?: string;
    enforceOriginScope?: boolean;
    allowLoopbackForLocalTesting?: boolean;
    skipDnsLookup?: boolean;
    contextLabel?: string;
  }
): Promise<ValidatedUrlResult> {
  return validateTargetUrl(rawUrl, {
    authorization: params.authorization,
    primaryOrigin: params.primaryOrigin,
    enforceOriginScope: params.enforceOriginScope,
    allowLoopbackForLocalTesting: params.allowLoopbackForLocalTesting,
    skipDnsLookup: params.skipDnsLookup,
    contextLabel: params.contextLabel ?? "API endpoint URL",
  });
}

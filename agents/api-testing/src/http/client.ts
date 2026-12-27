/**
 * Bounded, SSRF-safe HTTP request executor for Agent 2.
 *
 * Security guarantees:
 * - Uses Node's native `fetch` with TLS verification strictly ENABLED by default.
 * - Uses `redirect: "manual"` and validates EVERY redirect hop via `validateApiTargetUrl`.
 * - Strips Authorization / Cookie headers on cross-origin check (already blocked by origin scope).
 * - Enforces per-request timeouts (`AbortController`), request budget, redirect cap,
 *   and streaming response-size limit (`maxResponseBytes`).
 */

import {
  sanitizeText,
  sanitizeUrl,
  type TargetAuthorization,
} from "../../../browser-testing/src/index.js";
import type { HttpMethod, ResolvedApiRunnerLimits } from "../types.js";
import { ApiAgentError } from "../errors/handler.js";
import { sanitizeHeaders, validateApiTargetUrl } from "../security/target-guard.js";

export interface HttpExecutionResult {
  status: number;
  finalUrl: string;
  contentType?: string;
  headers: Headers;
  sanitizedHeaders: Record<string, string>;
  bodyText: string;
  bytesRead: number;
  redirectsFollowed: number;
  durationMs: number;
}

const DEFAULT_USER_AGENT = "AI-WebTesting-ApiAgent/0.1 (+authorized-api-testing)";

async function readBoundedBody(
  response: Response,
  maxBytes: number
): Promise<{ text: string; bytes: number }> {
  if (!response.body) {
    return { text: "", bytes: 0 };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      if (total + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ApiAgentError(
          "RESPONSE_TOO_LARGE",
          "execution",
          `Response body exceeded maximum allowed size of ${maxBytes} bytes.`,
          { details: { maxResponseBytes: maxBytes } }
        );
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(merged),
    bytes: total,
  };
}

export interface ExecuteHttpRequestParams {
  url: string;
  method: HttpMethod;
  headers: Record<string, string>;
  body?: unknown;
  primaryOrigin: string;
  authorization: TargetAuthorization;
  limits: ResolvedApiRunnerLimits;
  timeoutMs: number;
  maxResponseBytes: number;
  allowLoopbackForLocalTesting: boolean;
  skipDnsLookup: boolean;
  userAgent?: string;
  counters: { requestsSent: number; blockedRequests: number };
}

export async function executeHttpRequestSafely(
  params: ExecuteHttpRequestParams
): Promise<HttpExecutionResult> {
  const {
    method,
    headers,
    body,
    primaryOrigin,
    authorization,
    limits,
    timeoutMs,
    maxResponseBytes,
    allowLoopbackForLocalTesting,
    skipDnsLookup,
    userAgent,
    counters,
  } = params;

  const startMs = Date.now();
  let currentUrl = params.url;
  let currentMethod: HttpMethod = method;
  let currentBody = method === "GET" ? undefined : body;

  const requestHeaders: Record<string, string> = {
    "User-Agent": userAgent ?? DEFAULT_USER_AGENT,
    Accept: "application/json, text/plain;q=0.8, */*;q=0.5",
    ...headers,
  };

  let serializedBody: string | undefined;
  if (currentBody !== undefined) {
    const hasContentType = Object.keys(requestHeaders).some(
      (k) => k.toLowerCase() === "content-type"
    );
    if (!hasContentType) {
      requestHeaders["Content-Type"] = "application/json";
    }
    try {
      serializedBody = JSON.stringify(currentBody);
    } catch (err) {
      throw new ApiAgentError(
        "INVALID_REQUEST_BODY",
        "validation",
        "Request body could not be serialized to JSON.",
        { cause: err }
      );
    }
  }

  for (let hop = 0; hop <= limits.maxRedirects; hop++) {
    try {
      await validateApiTargetUrl(currentUrl, {
        authorization,
        primaryOrigin,
        enforceOriginScope: true,
        allowLoopbackForLocalTesting,
        skipDnsLookup,
        contextLabel: hop === 0 ? "API endpoint URL" : "redirect target",
      });
    } catch (err) {
      counters.blockedRequests += 1;
      throw err;
    }

    if (counters.requestsSent >= limits.maxRequestsPerRun) {
      counters.blockedRequests += 1;
      throw new ApiAgentError(
        "REQUEST_LIMIT_EXCEEDED",
        "security",
        `API request limit exceeded for run (max ${limits.maxRequestsPerRun}).`,
        { details: { maxRequestsPerRun: limits.maxRequestsPerRun } }
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    counters.requestsSent += 1;

    let response: Response;
    try {
      response = await fetch(currentUrl, {
        method: currentMethod,
        headers: requestHeaders,
        body: serializedBody,
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "AbortError" || /abort|timeout/i.test(err.message))) {
        throw new ApiAgentError(
          "REQUEST_TIMEOUT",
          "timeout",
          `API request to "${sanitizeUrl(currentUrl)}" timed out after ${timeoutMs}ms.`,
          { retryable: true, cause: err, details: { timeoutMs } }
        );
      }
      throw new ApiAgentError(
        "NETWORK_ERROR",
        "network",
        `Network request to "${sanitizeUrl(currentUrl)}" failed: ${sanitizeText(
          err instanceof Error ? err.message : String(err),
          250
        )}`,
        { retryable: true, cause: err }
      );
    } finally {
      clearTimeout(timer);
    }

    const status = response.status;
    if (status >= 300 && status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) {
        return {
          status,
          finalUrl: currentUrl,
          contentType: response.headers.get("content-type")?.trim() ?? undefined,
          headers: response.headers,
          sanitizedHeaders: sanitizeHeaders(response.headers),
          bodyText: "",
          bytesRead: 0,
          redirectsFollowed: hop,
          durationMs: Math.max(0, Date.now() - startMs),
        };
      }
      if (hop === limits.maxRedirects) {
        counters.blockedRequests += 1;
        throw new ApiAgentError(
          "REDIRECT_BLOCKED",
          "security",
          `Redirect limit exceeded (max ${limits.maxRedirects}).`
        );
      }
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        throw new ApiAgentError(
          "INVALID_URL",
          "validation",
          `Invalid redirect Location header received from "${sanitizeUrl(currentUrl)}".`
        );
      }
      if (status === 303 || ((status === 301 || status === 302) && currentMethod === "POST")) {
        currentMethod = "GET";
        currentBody = undefined;
        serializedBody = undefined;
      }
      continue;
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new ApiAgentError(
          "RESPONSE_TOO_LARGE",
          "execution",
          `Declared Content-Length (${declaredLength} bytes) exceeds limit of ${maxResponseBytes} bytes.`,
          { details: { contentLength: declaredLength, maxResponseBytes } }
        );
      }
    }

    const bodyResult = await readBoundedBody(response, maxResponseBytes);

    return {
      status,
      finalUrl: currentUrl,
      contentType: response.headers.get("content-type")?.trim() ?? undefined,
      headers: response.headers,
      sanitizedHeaders: sanitizeHeaders(response.headers),
      bodyText: bodyResult.text,
      bytesRead: bodyResult.bytes,
      redirectsFollowed: hop,
      durationMs: Math.max(0, Date.now() - startMs),
    };
  }

  throw new ApiAgentError(
    "REDIRECT_BLOCKED",
    "security",
    `Redirect limit exceeded (max ${limits.maxRedirects}).`
  );
}

/**
 * Bounded, SSRF-safe `multipart/form-data` HTTP uploader for Agent 3.
 *
 * Uses Node's native `FormData`, `Blob`, and `fetch` (zero external deps):
 * - TLS certificate validation stays strictly ENABLED.
 * - Pre-validates every URL and manual 3xx redirect hop via Agent 2's `validateApiTargetUrl`.
 * - Enforces per-file size limits, total upload byte cap, request budget, redirect cap,
 *   per-request AbortController timeout, and streaming response size cap.
 * - Never includes raw uploaded bytes or sensitive headers in results.
 */

import {
  sanitizeText,
  sanitizeUrl,
  type TargetAuthorization,
} from "../../../browser-testing/src/index.js";
import {
  ApiAgentError,
  sanitizeHeaders,
  validateApiTargetUrl,
} from "../../../api-testing/src/index.js";
import type {
  ResolvedUploadRunnerLimits,
  UploadedFileMetadata,
  UploadFileSpec,
  UploadHttpMethod,
} from "../types.js";
import {
  assertSafeFilename,
  checkMimeMatchesExtension,
  detectFormatFromBytes,
  getLowerExtension,
  validateContentTypeHeader,
} from "../security/filename-guard.js";

const DEFAULT_USER_AGENT = "AI-WebTesting-UploadAgent/0.1 (+authorized-media-testing)";

export interface MultipartExecutionResult {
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

export function prepareUploadFiles(
  files: UploadFileSpec[] | undefined,
  limits: ResolvedUploadRunnerLimits
): { metadata: UploadedFileMetadata[]; prepared: Array<{ fieldName: string; sanitizedFilename: string; contentType: string; content: Uint8Array }> } {
  if (!files || files.length === 0) {
    return { metadata: [], prepared: [] };
  }

  if (files.length > limits.maxFilesPerTest) {
    throw new ApiAgentError(
      "TOO_MANY_FILES",
      "validation",
      `Too many files attached (${files.length}); max is ${limits.maxFilesPerTest}.`
    );
  }

  let totalBytes = 0;
  const metadata: UploadedFileMetadata[] = [];
  const prepared: Array<{ fieldName: string; sanitizedFilename: string; contentType: string; content: Uint8Array }> = [];

  for (const file of files) {
    if (!file.fieldName || !file.fieldName.trim()) {
      throw new ApiAgentError("INVALID_FIELD_NAME", "validation", "Upload file fieldName must be non-empty.");
    }
    const sanitizedFilename = assertSafeFilename(file.filename, file.allowTraversalForSecurityTest);
    const contentType = validateContentTypeHeader(file.contentType);

    if (file.content.byteLength > limits.maxFileSizeBytes) {
      throw new ApiAgentError(
        "UPLOAD_FILE_TOO_LARGE",
        "security",
        `File "${sanitizedFilename}" (${file.content.byteLength} bytes) exceeds maxFileSizeBytes (${limits.maxFileSizeBytes}).`,
        { details: { sizeBytes: file.content.byteLength, maxFileSizeBytes: limits.maxFileSizeBytes } }
      );
    }

    totalBytes += file.content.byteLength;
    if (totalBytes > limits.maxTotalUploadBytesPerTest) {
      throw new ApiAgentError(
        "UPLOAD_TOTAL_TOO_LARGE",
        "security",
        `Total upload payload (${totalBytes} bytes) exceeds maxTotalUploadBytesPerTest (${limits.maxTotalUploadBytesPerTest}).`,
        { details: { totalBytes, maxTotalUploadBytesPerTest: limits.maxTotalUploadBytesPerTest } }
      );
    }

    const extension = getLowerExtension(sanitizedFilename);
    const detectedFormat = detectFormatFromBytes(file.content);
    const mimeMatchesExtension = checkMimeMatchesExtension(sanitizedFilename, contentType);

    metadata.push({
      fieldName: sanitizeText(file.fieldName, 64),
      sanitizedFilename,
      declaredContentType: contentType,
      sizeBytes: file.content.byteLength,
      extension,
      detectedFormat,
      mimeMatchesExtension,
    });

    prepared.push({
      fieldName: file.fieldName,
      sanitizedFilename,
      contentType,
      content: file.content,
    });
  }

  return { metadata, prepared };
}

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

export async function executeMultipartUploadSafely(params: {
  url: string;
  method: UploadHttpMethod;
  headers: Record<string, string>;
  fields?: Record<string, string>;
  preparedFiles: Array<{ fieldName: string; sanitizedFilename: string; contentType: string; content: Uint8Array }>;
  primaryOrigin: string;
  authorization: TargetAuthorization;
  limits: ResolvedUploadRunnerLimits;
  timeoutMs: number;
  maxResponseBytes: number;
  allowLoopbackForLocalTesting: boolean;
  skipDnsLookup: boolean;
  userAgent?: string;
  counters: { requestsSent: number; blockedRequests: number };
}): Promise<MultipartExecutionResult> {
  const {
    method,
    headers,
    fields,
    preparedFiles,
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
  let currentMethod: "POST" | "PUT" | "PATCH" | "GET" = method;

  // Strip caller Content-Type so fetch sets the exact multipart boundary automatically.
  const requestHeaders: Record<string, string> = {
    "User-Agent": userAgent ?? DEFAULT_USER_AGENT,
    Accept: "application/json, text/plain;q=0.8, */*;q=0.5",
  };
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "content-type") continue;
    requestHeaders[key] = value;
  }

  const buildFormData = (): FormData => {
    const fd = new FormData();
    if (fields) {
      for (const [k, v] of Object.entries(fields)) {
        fd.append(k, v);
      }
    }
    for (const file of preparedFiles) {
      const copy = new Uint8Array(file.content.byteLength);
      copy.set(file.content);
      const blob = new Blob([copy], { type: file.contentType });
      fd.append(file.fieldName, blob, file.sanitizedFilename);
    }
    return fd;
  };

  for (let hop = 0; hop <= limits.maxRedirects; hop++) {
    try {
      await validateApiTargetUrl(currentUrl, {
        authorization,
        primaryOrigin,
        enforceOriginScope: true,
        allowLoopbackForLocalTesting,
        skipDnsLookup,
        contextLabel: hop === 0 ? "upload endpoint URL" : "redirect target",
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
        `Upload test request limit exceeded (max ${limits.maxRequestsPerRun}).`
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
        body: currentMethod === "GET" ? undefined : buildFormData(),
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "AbortError" || /abort|timeout/i.test(err.message))) {
        throw new ApiAgentError(
          "REQUEST_TIMEOUT",
          "timeout",
          `Upload request to "${sanitizeUrl(currentUrl)}" timed out after ${timeoutMs}ms.`,
          { retryable: true, cause: err, details: { timeoutMs } }
        );
      }
      throw new ApiAgentError(
        "NETWORK_ERROR",
        "network",
        `Network error uploading to "${sanitizeUrl(currentUrl)}": ${sanitizeText(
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
          `Invalid redirect Location header from "${sanitizeUrl(currentUrl)}".`
        );
      }
      if (status === 303 || ((status === 301 || status === 302) && currentMethod === "POST")) {
        currentMethod = "GET";
      }
      continue;
    }

    const declaredLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ApiAgentError(
        "RESPONSE_TOO_LARGE",
        "execution",
        `Declared Content-Length (${declaredLength}) exceeds limit of ${maxResponseBytes} bytes.`
      );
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

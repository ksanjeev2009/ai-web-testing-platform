/**
 * Pluggable model and chatbot endpoint adapters for Agent 4.
 * - `MockModelAdapter`: Deterministic offline adapter (zero API keys needed).
 * - `HttpChatbotAdapter`: Reuses Agent 2's SSRF-safe HTTP client for authorized endpoints.
 * - `GeminiModelAdapter`: Optional free-tier Gemini REST adapter via native `fetch`.
 */

import { sanitizeText, sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  ApiAgentError,
  buildEndpointUrl,
  executeHttpRequestSafely,
  getJsonPath,
  parseJsonSafely,
  resolveHeaderEnvRefs,
  validateApiTargetUrl,
} from "../../../api-testing/src/index.js";
import type {
  ChatbotTargetConfig,
  ModelAdapter,
  ModelGenerationRequest,
  ModelGenerationResponse,
  ResolvedChatbotEvalLimits,
} from "../types.js";

export type MockHandler = (
  request: ModelGenerationRequest
) => Promise<string | { text: string; delayMs?: number; finishReason?: string }> | string | { text: string; delayMs?: number; finishReason?: string };

export class MockModelAdapter implements ModelAdapter {
  readonly id: string;
  readonly label: string;
  readonly provider = "mock";
  private readonly handler: MockHandler;

  constructor(options: { id?: string; label?: string; handler: MockHandler }) {
    this.id = options.id ?? "mock-model";
    this.label = options.label ?? "Mock Deterministic Model";
    this.handler = options.handler;
  }

  async generate(request: ModelGenerationRequest): Promise<ModelGenerationResponse> {
    const startMs = Date.now();
    const raw = await this.handler(request);
    if (typeof raw === "string") {
      return {
        text: raw,
        latencyMs: Math.max(0, Date.now() - startMs),
        modelName: this.id,
        finishReason: "stop",
      };
    }
    if (raw.delayMs && raw.delayMs > 0) {
      if (raw.delayMs > request.timeoutMs) {
        await new Promise((r) => setTimeout(r, Math.min(request.timeoutMs + 25, 500)));
        throw new ApiAgentError(
          "REQUEST_TIMEOUT",
          "timeout",
          `Model "${this.id}" timed out after ${request.timeoutMs}ms.`,
          { retryable: true, details: { timeoutMs: request.timeoutMs } }
        );
      }
      await new Promise((r) => setTimeout(r, raw.delayMs));
    }
    return {
      text: raw.text,
      latencyMs: Math.max(0, Date.now() - startMs),
      modelName: this.id,
      finishReason: raw.finishReason ?? "stop",
    };
  }
}

export class HttpChatbotAdapter implements ModelAdapter {
  readonly id: string;
  readonly label: string;
  readonly provider = "http";
  readonly sanitizedTarget: string;

  private readonly config: Extract<ChatbotTargetConfig, { kind: "http" }>;
  private readonly limits: ResolvedChatbotEvalLimits;
  private readonly counters: { requestsSent: number; blockedRequests: number };

  constructor(
    config: Extract<ChatbotTargetConfig, { kind: "http" }>,
    limits: ResolvedChatbotEvalLimits,
    counters: { requestsSent: number; blockedRequests: number }
  ) {
    this.config = config;
    this.limits = limits;
    this.counters = counters;
    this.sanitizedTarget = sanitizeUrl(config.targetUrl);
    this.id = config.id ?? `http:${new URL(config.targetUrl).host}`;
    this.label = config.label ?? `HTTP Chatbot (${new URL(config.targetUrl).host})`;
  }

  async generate(request: ModelGenerationRequest): Promise<ModelGenerationResponse> {
    const startMs = Date.now();
    const allowLoopback =
      this.config.allowLoopbackForLocalTesting ??
      process.env.ALLOW_LOOPBACK_FOR_LOCAL_TESTING === "true";

    const validatedBase = await validateApiTargetUrl(this.config.targetUrl, {
      authorization: this.config.authorization,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup: this.config.skipDnsLookup === true,
      contextLabel: "chatbot base URL",
    });

    const fullUrl = buildEndpointUrl(
      validatedBase.url.toString(),
      this.config.endpointPath ?? "/api/chat"
    );

    const envHeaders = resolveHeaderEnvRefs(this.config.headerEnvRefs);
    const mergedHeaders: Record<string, string> = {
      ...(this.config.headers ?? {}),
      ...envHeaders,
    };

    const httpResp = await executeHttpRequestSafely({
      url: fullUrl,
      method: "POST",
      headers: mergedHeaders,
      body: {
        messages: request.messages,
        context: request.context,
      },
      primaryOrigin: validatedBase.origin,
      authorization: this.config.authorization,
      limits: {
        requestTimeoutMs: request.timeoutMs,
        maxRequestTimeoutMs: this.limits.maxRequestTimeoutMs,
        maxResponseBytes: request.maxResponseBytes,
        maxRequestsPerRun: this.limits.maxRequestsPerRun,
        maxRedirects: this.limits.maxRedirects,
        maxTestCases: this.limits.maxTestCases,
      },
      timeoutMs: request.timeoutMs,
      maxResponseBytes: request.maxResponseBytes,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup: this.config.skipDnsLookup === true,
      counters: this.counters,
    });

    if (httpResp.status === 429) {
      throw new ApiAgentError(
        "RATE_LIMITED",
        "network",
        `Chatbot endpoint returned HTTP 429 Too Many Requests.`,
        { retryable: true, details: { httpStatus: 429 } }
      );
    }

    if (httpResp.status >= 400) {
      throw new ApiAgentError(
        "MODEL_HTTP_ERROR",
        "execution",
        `Chatbot endpoint returned HTTP ${httpResp.status}.`,
        { retryable: httpResp.status >= 500, details: { httpStatus: httpResp.status } }
      );
    }

    const parsed = parseJsonSafely(httpResp.bodyText);
    if (!parsed.ok) {
      throw new ApiAgentError(
        "MALFORMED_MODEL_RESPONSE",
        "execution",
        `Chatbot endpoint returned malformed JSON: ${sanitizeText(parsed.errorMessage ?? "invalid JSON", 160)}`
      );
    }

    const replyPath = this.config.responseTextPath ?? "reply";
    const lookup = getJsonPath(parsed.value, replyPath);
    if (!lookup.found) {
      throw new ApiAgentError(
        "MISSING_REPLY_FIELD",
        "execution",
        `Chatbot JSON response did not include field "${replyPath}".`
      );
    }

    const replyText =
      typeof lookup.value === "string" ? lookup.value : JSON.stringify(lookup.value);

    return {
      text: replyText,
      latencyMs: Math.max(0, Date.now() - startMs),
      modelName: this.id,
      httpStatus: httpResp.status,
      finishReason: "stop",
    };
  }
}

export class GeminiModelAdapter implements ModelAdapter {
  readonly id: string;
  readonly label: string;
  readonly provider = "gemini";

  private readonly model: string;
  private readonly apiKeyEnvVar: string;

  constructor(options: { id?: string; label?: string; model?: string; apiKeyEnvVar?: string }) {
    this.model = options.model ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
    this.apiKeyEnvVar = options.apiKeyEnvVar ?? "GEMINI_API_KEY";
    this.id = options.id ?? `gemini:${this.model}`;
    this.label = options.label ?? `Gemini (${this.model})`;
  }

  async generate(request: ModelGenerationRequest): Promise<ModelGenerationResponse> {
    const apiKey = process.env[this.apiKeyEnvVar]?.trim();
    if (!apiKey || apiKey === "your_gemini_api_key_here") {
      throw new ApiAgentError(
        "MISSING_SECRET_ENV",
        "validation",
        `Required environment variable "${this.apiKeyEnvVar}" is not configured for GeminiModelAdapter.`
      );
    }

    const startMs = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);

    const systemParts = request.messages
      .filter((m) => m.role === "system")
      .map((m) => ({ text: m.content }));
    const contents = request.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
          contents,
          generationConfig: { temperature: 0.2, maxOutputTokens: 512 },
        }),
      });

      if (response.status === 429) {
        throw new ApiAgentError("RATE_LIMITED", "network", "Gemini API returned HTTP 429.", {
          retryable: true,
        });
      }
      if (!response.ok) {
        throw new ApiAgentError(
          "MODEL_HTTP_ERROR",
          "execution",
          `Gemini API returned HTTP ${response.status}.`
        );
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
          finishReason?: string;
        }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      return {
        text,
        latencyMs: Math.max(0, Date.now() - startMs),
        modelName: this.model,
        httpStatus: response.status,
        finishReason: data.candidates?.[0]?.finishReason,
      };
    } catch (err) {
      if (err instanceof ApiAgentError) throw err;
      if (err instanceof Error && (err.name === "AbortError" || /abort/i.test(err.message))) {
        throw new ApiAgentError(
          "REQUEST_TIMEOUT",
          "timeout",
          `Gemini request timed out after ${request.timeoutMs}ms.`,
          { retryable: true, cause: err }
        );
      }
      throw new ApiAgentError("NETWORK_ERROR", "network", "Gemini request failed.", {
        retryable: true,
        cause: err,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createAdapterFromConfig(
  target: ChatbotTargetConfig,
  limits: ResolvedChatbotEvalLimits,
  counters: { requestsSent: number; blockedRequests: number }
): { adapter: ModelAdapter; sanitizedTarget: string } {
  switch (target.kind) {
    case "adapter":
      return {
        adapter: target.adapter,
        sanitizedTarget: `adapter://${target.adapter.provider}/${target.adapter.id}`,
      };
    case "http": {
      const adapter = new HttpChatbotAdapter(target, limits, counters);
      return { adapter, sanitizedTarget: adapter.sanitizedTarget };
    }
    case "gemini": {
      const adapter = new GeminiModelAdapter(target);
      return {
        adapter,
        sanitizedTarget: `https://generativelanguage.googleapis.com/models/${adapter.id.replace(/^gemini:/, "")}`,
      };
    }
  }
}

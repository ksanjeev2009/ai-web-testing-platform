/**
 * Agent 21 — AI Rate-Limit & Cache Header Audit Agent.
 * Tiny bounded safe GET check (max 5 requests, NEVER load testing!) for cache/rate-limit headers.
 */

import {
  ApiAgentError,
  executeHttpRequestSafely,
  serializeApiError,
  validateApiTargetUrl,
} from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface RateLimitCacheInput {
  targetUrl: string;
  authorization: TargetAuthorization;
  /** Safe probe count capped hard at 5 (default: 2). */
  probeCount?: number;
  expectRateLimitHeaders?: boolean;
  options?: { allowLoopbackForLocalTesting?: boolean; skipDnsLookup?: boolean; timeoutMs?: number };
}

export interface RateLimitCacheResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  probesSent: number;
  cacheControlPresent: boolean;
  etagPresent: boolean;
  conditional304Supported: boolean;
  rateLimitHeadersFound: string[];
  hit429: boolean;
  notes: string[];
  runError?: ApiSerializedError;
}

export const RATE_LIMIT_CACHE_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-21-rate-limit-check",
  name: "AI Rate-Limit & Cache Header Audit Agent",
  version: "0.1.0",
  slot: 21,
  description: "Checks Cache-Control, ETag/304 conditional validation, and RateLimit headers using at most 5 safe GET probes.",
  capabilities: ["cache-header-audit", "etag-304-check", "rate-limit-header-check"],
};

export class RateLimitCacheAgent implements SpecialistAgent<RateLimitCacheInput, RateLimitCacheResult> {
  readonly descriptor = RATE_LIMIT_CACHE_AGENT_DESCRIPTOR;

  async run(input: RateLimitCacheInput): Promise<RateLimitCacheResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        probesSent: 0,
        cacheControlPresent: false,
        etagPresent: false,
        conditional304Supported: false,
        rateLimitHeadersFound: [],
        hit429: false,
        notes: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    let validated;
    try {
      validated = await validateApiTargetUrl(input.targetUrl, {
        authorization: input.authorization,
        allowLoopbackForLocalTesting: input.options?.allowLoopbackForLocalTesting,
        skipDnsLookup: input.options?.skipDnsLookup,
      });
    } catch (err) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        probesSent: 0,
        cacheControlPresent: false,
        etagPresent: false,
        conditional304Supported: false,
        rateLimitHeadersFound: [],
        hit429: false,
        notes: [],
        runError: serializeApiError(err),
      };
    }

    const probes = Math.min(Math.max(input.probeCount ?? 2, 1), 5);
    const counters = { requestsSent: 0, blockedRequests: 0 };
    const apiLimits = {
      requestTimeoutMs: input.options?.timeoutMs ?? 6000,
      maxRequestTimeoutMs: 30000,
      maxResponseBytes: 64 * 1024,
      maxRequestsPerRun: probes + 2,
      maxRedirects: 3,
      maxTestCases: 1,
    };

    const rateHeaders = new Set<string>();
    let cacheControlPresent = false;
    let etag: string | null = null;
    let conditional304Supported = false;
    let hit429 = false;
    const notes: string[] = [];

    try {
      for (let i = 0; i < probes; i++) {
        const headers: Record<string, string> = {};
        if (i === 1 && etag) headers["If-None-Match"] = etag;
        const res = await executeHttpRequestSafely({
          url: validated.url.toString(),
          method: "GET",
          headers,
          primaryOrigin: validated.url.origin,
          authorization: input.authorization,
          limits: apiLimits,
          timeoutMs: apiLimits.requestTimeoutMs,
          maxResponseBytes: apiLimits.maxResponseBytes,
          allowLoopbackForLocalTesting: Boolean(input.options?.allowLoopbackForLocalTesting),
          skipDnsLookup: Boolean(input.options?.skipDnsLookup),
          counters,
        });
        if (res.status === 429) hit429 = true;
        if (i === 1 && etag && res.status === 304) conditional304Supported = true;
        if (res.headers.get("cache-control")) cacheControlPresent = true;
        if (!etag) etag = res.headers.get("etag");
        for (const h of ["ratelimit-limit", "ratelimit-remaining", "x-ratelimit-limit", "x-ratelimit-remaining", "retry-after"]) {
          if (res.headers.get(h)) rateHeaders.add(h);
        }
      }
    } catch (err) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        probesSent: counters.requestsSent,
        cacheControlPresent,
        etagPresent: Boolean(etag),
        conditional304Supported,
        rateLimitHeadersFound: Array.from(rateHeaders),
        hit429,
        notes,
        runError: serializeApiError(err),
      };
    }

    if (!cacheControlPresent) notes.push("Cache-Control header absent.");
    if (input.expectRateLimitHeaders && rateHeaders.size === 0) notes.push("Expected RateLimit headers were not returned.");

    const failed = Boolean(input.expectRateLimitHeaders && rateHeaders.size === 0);
    return {
      agent: this.descriptor,
      overallStatus: failed ? "FAIL" : "PASS",
      probesSent: counters.requestsSent,
      cacheControlPresent,
      etagPresent: Boolean(etag),
      conditional304Supported,
      rateLimitHeadersFound: Array.from(rateHeaders),
      hit429,
      notes,
    };
  }
}

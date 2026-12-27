/**
 * Agent 13 — AI Broken Link & Asset Checker Agent.
 * Bounded same-origin link verification via Agent 2's SSRF-safe HTTP client.
 */

import { sanitizeText, sanitizeUrl } from "../../browser-testing/src/index.js";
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

export interface LinkCheckEntry {
  url: string;
  status: number | null;
  outcome: "ok" | "broken" | "blocked_external" | "error";
  detail: string;
}

export interface LinkCheckerInput {
  targetUrl: string;
  authorization: TargetAuthorization;
  html?: string;
  maxLinks?: number;
  options?: { allowLoopbackForLocalTesting?: boolean; skipDnsLookup?: boolean; timeoutMs?: number };
}

export interface LinkCheckerResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  totalChecked: number;
  brokenCount: number;
  externalSkippedCount: number;
  links: LinkCheckEntry[];
  runError?: ApiSerializedError;
}

export const LINK_CHECKER_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-13-link-checker",
  name: "AI Broken Link & Asset Checker Agent",
  version: "0.1.0",
  slot: 13,
  description: "Extracts HTML href/src links and validates same-origin reachability safely within strict request budgets.",
  capabilities: ["html-link-extraction", "bounded-same-origin-check", "ssrf-safe-link-audit"],
};

export function extractLinksFromHtml(html: string, baseUrl: string): string[] {
  const urls = new Set<string>();
  for (const m of html.matchAll(/\b(?:href|src)\s*=\s*["']([^"'#]+)["']/gi)) {
    const raw = m[1]?.trim();
    if (!raw || /^(?:mailto:|tel:|javascript:|data:)/i.test(raw)) continue;
    try {
      urls.add(new URL(raw, baseUrl).toString());
    } catch {
      // Ignore malformed relative references.
    }
  }
  return Array.from(urls);
}

export class BrokenLinkCheckerAgent implements SpecialistAgent<LinkCheckerInput, LinkCheckerResult> {
  readonly descriptor = LINK_CHECKER_AGENT_DESCRIPTOR;

  async run(input: LinkCheckerInput): Promise<LinkCheckerResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        totalChecked: 0,
        brokenCount: 0,
        externalSkippedCount: 0,
        links: [],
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
        totalChecked: 0,
        brokenCount: 0,
        externalSkippedCount: 0,
        links: [],
        runError: serializeApiError(err),
      };
    }

    const maxLinks = Math.min(Math.max(input.maxLinks ?? 15, 1), 30);
    const counters = { requestsSent: 0, blockedRequests: 0 };
    const apiLimits = {
      requestTimeoutMs: input.options?.timeoutMs ?? 6000,
      maxRequestTimeoutMs: 30000,
      maxResponseBytes: 256 * 1024,
      maxRequestsPerRun: maxLinks + 5,
      maxRedirects: 3,
      maxTestCases: 1,
    };

    let html = input.html;
    if (!html) {
      try {
        const page = await executeHttpRequestSafely({
          url: validated.url.toString(),
          method: "GET",
          headers: {},
          primaryOrigin: validated.url.origin,
          authorization: input.authorization,
          limits: apiLimits,
          timeoutMs: apiLimits.requestTimeoutMs,
          maxResponseBytes: apiLimits.maxResponseBytes,
          allowLoopbackForLocalTesting: Boolean(input.options?.allowLoopbackForLocalTesting),
          skipDnsLookup: Boolean(input.options?.skipDnsLookup),
          counters,
        });
        html = page.bodyText;
      } catch (err) {
        return {
          agent: this.descriptor,
          overallStatus: "ERROR",
          totalChecked: 0,
          brokenCount: 0,
          externalSkippedCount: 0,
          links: [],
          runError: serializeApiError(err),
        };
      }
    }

    const extracted = extractLinksFromHtml(html, validated.url.toString()).slice(0, maxLinks);
    const links: LinkCheckEntry[] = new Array(extracted.length);
    const concurrency = Math.min(6, Math.max(1, extracted.length));
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (cursor < extracted.length) {
        const idx = cursor++;
        const target = extracted[idx]!;
        const parsed = new URL(target);
        if (parsed.origin !== validated.url.origin) {
          links[idx] = { url: sanitizeUrl(target), status: null, outcome: "blocked_external", detail: "Cross-origin skipped by scope policy." };
          continue;
        }
        try {
          const res = await executeHttpRequestSafely({
            url: target,
            method: "GET",
            headers: {},
            primaryOrigin: validated.url.origin,
            authorization: input.authorization,
            limits: apiLimits,
            timeoutMs: apiLimits.requestTimeoutMs,
            maxResponseBytes: 64 * 1024,
            allowLoopbackForLocalTesting: Boolean(input.options?.allowLoopbackForLocalTesting),
            skipDnsLookup: Boolean(input.options?.skipDnsLookup),
            counters,
          });
          links[idx] = {
            url: sanitizeUrl(target),
            status: res.status,
            outcome: res.status >= 400 ? "broken" : "ok",
            detail: `HTTP ${res.status}`,
          };
        } catch (err) {
          links[idx] = { url: sanitizeUrl(target), status: null, outcome: "error", detail: sanitizeText(serializeApiError(err).message, 120) };
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    const brokenCount = links.filter((l) => l.outcome === "broken").length;
    const externalSkippedCount = links.filter((l) => l.outcome === "blocked_external").length;
    return {
      agent: this.descriptor,
      overallStatus: brokenCount > 0 ? "FAIL" : links.some((l) => l.outcome === "error") ? "ERROR" : "PASS",
      totalChecked: links.length - externalSkippedCount,
      brokenCount,
      externalSkippedCount,
      links,
    };
  }
}

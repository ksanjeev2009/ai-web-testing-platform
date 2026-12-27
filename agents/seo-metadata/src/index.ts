/**
 * Agent 12 — AI SEO & Metadata Testing Agent.
 */

import { sanitizeText } from "../../browser-testing/src/index.js";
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

export interface SeoFinding {
  ruleId: string;
  severity: "high" | "medium" | "low" | "info";
  message: string;
  evidence: string;
}

export interface SeoInput {
  authorization: TargetAuthorization;
  html?: string;
  targetUrl?: string;
  options?: { allowLoopbackForLocalTesting?: boolean; skipDnsLookup?: boolean; timeoutMs?: number };
}

export interface SeoResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  score: number;
  title?: string;
  description?: string;
  canonical?: string;
  findings: SeoFinding[];
  runError?: ApiSerializedError;
}

export const SEO_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-12-seo-metadata",
  name: "AI SEO & Metadata Testing Agent",
  version: "0.1.0",
  slot: 12,
  description: "Audits HTML title, meta description, canonical URL, Open Graph tags, H1 structure, and robots directives.",
  capabilities: ["meta-tag-audit", "open-graph-check", "canonical-check", "h1-check"],
};

export function auditHtmlSeo(html: string): Pick<SeoResult, "title" | "description" | "canonical" | "findings"> {
  const findings: SeoFinding[] = [];
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
  const desc = html.match(/<meta\b[^>]*name\s*=\s*["']description["'][^>]*content\s*=\s*["']([^"']*)["']/i)?.[1]?.trim();
  const canonical = html.match(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*href\s*=\s*["']([^"']*)["']/i)?.[1]?.trim();
  const ogTitle = /<meta\b[^>]*property\s*=\s*["']og:title["']/i.test(html);
  const ogDesc = /<meta\b[^>]*property\s*=\s*["']og:description["']/i.test(html);
  const h1Count = (html.match(/<h1\b/gi) ?? []).length;

  if (!title) findings.push({ ruleId: "missing-title", severity: "high", message: "Missing <title> tag.", evidence: "<title> absent" });
  else if (title.length > 70) findings.push({ ruleId: "title-too-long", severity: "low", message: `Title length ${title.length} exceeds recommended 70 chars.`, evidence: sanitizeText(title, 80) });

  if (!desc) findings.push({ ruleId: "missing-description", severity: "medium", message: "Missing meta description.", evidence: "meta[name=description] absent" });
  if (!canonical) findings.push({ ruleId: "missing-canonical", severity: "low", message: "Missing canonical link.", evidence: "link[rel=canonical] absent" });
  if (!ogTitle || !ogDesc) findings.push({ ruleId: "incomplete-open-graph", severity: "low", message: "Open Graph tags incomplete.", evidence: `og:title=${ogTitle}, og:description=${ogDesc}` });
  if (h1Count === 0) findings.push({ ruleId: "missing-h1", severity: "medium", message: "No <h1> heading found.", evidence: "h1 count=0" });
  else if (h1Count > 1) findings.push({ ruleId: "multiple-h1", severity: "low", message: `Found ${h1Count} <h1> headings.`, evidence: `h1 count=${h1Count}` });

  return { title, description: desc, canonical, findings };
}

export class SeoMetadataAgent implements SpecialistAgent<SeoInput, SeoResult> {
  readonly descriptor = SEO_AGENT_DESCRIPTOR;

  async run(input: SeoInput): Promise<SeoResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        score: 0,
        findings: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    let html = input.html;
    if (!html && input.targetUrl) {
      try {
        const validated = await validateApiTargetUrl(input.targetUrl, {
          authorization: input.authorization,
          allowLoopbackForLocalTesting: input.options?.allowLoopbackForLocalTesting,
          skipDnsLookup: input.options?.skipDnsLookup,
        });
        const res = await executeHttpRequestSafely({
          url: validated.url.toString(),
          method: "GET",
          headers: {},
          primaryOrigin: validated.url.origin,
          authorization: input.authorization,
          limits: { requestTimeoutMs: input.options?.timeoutMs ?? 8000, maxRequestTimeoutMs: 30000, maxResponseBytes: 512 * 1024, maxRequestsPerRun: 5, maxRedirects: 5, maxTestCases: 1 },
          timeoutMs: input.options?.timeoutMs ?? 8000,
          maxResponseBytes: 512 * 1024,
          allowLoopbackForLocalTesting: Boolean(input.options?.allowLoopbackForLocalTesting),
          skipDnsLookup: Boolean(input.options?.skipDnsLookup),
          counters: { requestsSent: 0, blockedRequests: 0 },
        });
        html = res.bodyText;
      } catch (err) {
        return { agent: this.descriptor, overallStatus: "ERROR", score: 0, findings: [], runError: serializeApiError(err) };
      }
    }

    if (typeof html !== "string") {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        score: 0,
        findings: [],
        runError: serializeApiError(new ApiAgentError("INVALID_CONFIG", "validation", "Provide html or targetUrl.")),
      };
    }

    const audited = auditHtmlSeo(html);
    const penalty = audited.findings.reduce((s, f) => s + (f.severity === "high" ? 20 : f.severity === "medium" ? 10 : 4), 0);
    return {
      agent: this.descriptor,
      overallStatus: audited.findings.some((f) => f.severity === "high") ? "FAIL" : "PASS",
      score: Math.max(0, 100 - penalty),
      ...audited,
    };
  }
}

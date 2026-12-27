/**
 * Agent 11 — AI Accessibility (WCAG) Testing Agent.
 * Static HTML accessibility checks with optional SSRF-safe GET fetch via Agent 2.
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

export interface AccessibilityFinding {
  id: string;
  ruleId: string;
  wcagRef: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  message: string;
  evidence: string;
  remediation: string;
}

export interface AccessibilityInput {
  authorization: TargetAuthorization;
  /** Either provide raw HTML directly or an authorized targetUrl to fetch safely. */
  html?: string;
  targetUrl?: string;
  options?: { allowLoopbackForLocalTesting?: boolean; skipDnsLookup?: boolean; timeoutMs?: number };
}

export interface AccessibilityResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  score: number;
  totalIssues: number;
  findings: AccessibilityFinding[];
  limitations: string[];
  runError?: ApiSerializedError;
}

export const ACCESSIBILITY_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-11-accessibility",
  name: "AI Accessibility (WCAG) Testing Agent",
  version: "0.1.0",
  slot: 11,
  description: "Checks HTML accessibility (alt text, lang, labels, headings, accessible names, duplicate IDs, viewport zoom).",
  capabilities: ["wcag-static-html-audit", "heading-hierarchy", "form-label-check", "duplicate-id-check"],
};

export function auditHtmlAccessibility(html: string): AccessibilityFinding[] {
  const findings: AccessibilityFinding[] = [];
  const add = (ruleId: string, wcagRef: string, severity: AccessibilityFinding["severity"], message: string, evidence: string, remediation: string) => {
    findings.push({ id: `a11y-${findings.length + 1}`, ruleId, wcagRef, severity, message, evidence: sanitizeText(evidence, 140), remediation });
  };

  if (!/<html\b[^>]*\blang\s*=\s*["'][a-zA-Z-]+["']/i.test(html)) {
    add("missing-html-lang", "WCAG 3.1.1", "medium", "Document missing valid <html lang> attribute.", "<html> without lang", "Add lang=\"en\" (or appropriate BCP-47 tag) to <html>.");
  }

  const metaViewport = html.match(/<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/i)?.[0];
  if (metaViewport && (/user-scalable\s*=\s*no/i.test(metaViewport) || /maximum-scale\s*=\s*1(\.0)?\b/i.test(metaViewport))) {
    add("viewport-zoom-disabled", "WCAG 1.4.4", "high", "Viewport disables pinch-to-zoom.", metaViewport, "Remove user-scalable=no and maximum-scale=1.");
  }

  const imgs = html.match(/<img\b[^>]*>/gi) ?? [];
  for (const tag of imgs) {
    if (!/\balt\s*=/i.test(tag)) {
      add("img-missing-alt", "WCAG 1.1.1", "high", "Image element missing alt attribute.", tag, "Provide descriptive alt text or alt=\"\" for decorative images.");
    }
  }

  // Heading hierarchy skip check
  const headings = Array.from(html.matchAll(/<h([1-6])\b/gi)).map((m) => Number(m[1]));
  for (let i = 1; i < headings.length; i++) {
    if (headings[i]! - headings[i - 1]! > 1) {
      add("heading-level-skip", "WCAG 1.3.1", "low", `Heading jumps from h${headings[i - 1]} to h${headings[i]}.`, `h${headings[i - 1]} -> h${headings[i]}`, "Use sequential heading levels without skipping.");
    }
  }

  // Duplicate ID check
  const idCounts = new Map<string, number>();
  for (const m of html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)) {
    const id = m[1]!;
    idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  }
  for (const [id, count] of idCounts.entries()) {
    if (count > 1) {
      add("duplicate-id", "WCAG 4.1.1", "medium", `Duplicate id="${id}" found ${count} times.`, `id="${id}" x${count}`, "Ensure every DOM id attribute is unique.");
    }
  }

  // Empty buttons
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const attrs = m[1] ?? "";
    const text = (m[2] ?? "").replace(/<[^>]+>/g, "").trim();
    if (!text && !/\baria-label\s*=\s*["'][^"']+["']/i.test(attrs) && !/\btitle\s*=\s*["'][^"']+["']/i.test(attrs)) {
      add("button-empty-name", "WCAG 4.1.2", "high", "Button has no accessible text or aria-label.", m[0], "Add visible text or an aria-label attribute.");
    }
  }

  // Inputs without id+label or aria-label
  const labelFors = new Set(Array.from(html.matchAll(/<label\b[^>]*\bfor\s*=\s*["']([^"']+)["']/gi)).map((m) => m[1]!));
  for (const tag of html.match(/<input\b[^>]*>/gi) ?? []) {
    if (/\btype\s*=\s*["'](?:hidden|submit|button|reset)["']/i.test(tag)) continue;
    const id = tag.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
    const hasAria = /\baria-label\s*=\s*["'][^"']+["']/i.test(tag) || /\baria-labelledby\s*=/i.test(tag);
    if (!hasAria && (!id || !labelFors.has(id))) {
      add("input-missing-label", "WCAG 1.3.1", "high", "Form input missing associated <label> or aria-label.", tag, "Associate a <label for=\"...\"> or add aria-label.");
    }
  }

  return findings;
}

export class AccessibilityTestingAgent implements SpecialistAgent<AccessibilityInput, AccessibilityResult> {
  readonly descriptor = ACCESSIBILITY_AGENT_DESCRIPTOR;

  async run(input: AccessibilityInput): Promise<AccessibilityResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        score: 0,
        totalIssues: 0,
        findings: [],
        limitations: [],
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
        return {
          agent: this.descriptor,
          overallStatus: "ERROR",
          score: 0,
          totalIssues: 0,
          findings: [],
          limitations: [],
          runError: serializeApiError(err),
        };
      }
    }

    if (typeof html !== "string") {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        score: 0,
        totalIssues: 0,
        findings: [],
        limitations: [],
        runError: serializeApiError(new ApiAgentError("INVALID_CONFIG", "validation", "Provide html or targetUrl.")),
      };
    }

    const findings = auditHtmlAccessibility(html);
    const penalty = findings.reduce((s, f) => s + (f.severity === "critical" ? 25 : f.severity === "high" ? 15 : f.severity === "medium" ? 8 : 3), 0);
    const score = Math.max(0, 100 - penalty);
    const hasBlocking = findings.some((f) => f.severity === "critical" || f.severity === "high");

    return {
      agent: this.descriptor,
      overallStatus: hasBlocking ? "FAIL" : "PASS",
      score,
      totalIssues: findings.length,
      findings,
      limitations: ["Static HTML audit only; computed color contrast, focus rings, and screen-reader announcements require a live browser."],
    };
  }
}

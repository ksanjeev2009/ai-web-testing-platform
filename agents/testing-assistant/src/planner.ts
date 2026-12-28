/**
 * Converts natural-language testing goals into a structured ProposedTestPlan
 * validated against REAL registered agent capabilities.
 */

import type { AgentDescriptor, ProposedTestPlan } from "./types.js";

export function buildValidatedTestPlan(
  message: string,
  targetUrl: string | undefined,
  agents: readonly AgentDescriptor[]
): ProposedTestPlan {
  const lower = message.toLowerCase();
  const availableIds = new Set(agents.map((a) => a.id));
  const proposed: string[] = [];
  const unavailable: string[] = [];
  const scenarios: string[] = [];

  const pick = (id: string, scenario: string): void => {
    if (availableIds.has(id)) {
      if (!proposed.includes(id)) proposed.push(id);
      scenarios.push(scenario);
    }
  };

  if (/browser|ui|click|form|page|spa|website|smoke/.test(lower)) {
    pick("agent-01-browser-testing", "Verify navigation, page title, DOM assertions, and zero console errors.");
  }
  if (/api|endpoint|backend|json|rest/.test(lower)) {
    pick("agent-02-api-testing", "Validate authorized HTTP status codes, headers, and JSON response fields.");
  }
  if (/upload|file|image|media/.test(lower)) {
    pick("agent-03-media-upload-testing", "Test multipart upload validation, size/MIME limits, and preview rendering.");
  }
  if (/chat|llm|ai|prompt|injection|model/.test(lower)) {
    pick("agent-04-chatbot-eval", "Evaluate chatbot prompt responses, formatting, and repeatability.");
    pick("agent-ext-ai-security-eval", "Evaluate prompt-injection resistance, secret redaction, and tool permissions.");
  }
  if (/slow|perf|speed|latency|ttfb|lcp|bottleneck/.test(lower)) {
    pick("agent-38-website-performance-intel", "Capture full NavigationTiming (DNS/TCP/TLS/TTFB), LCP/FCP/CLS, long tasks, and resource bottlenecks.");
  }
  if (/sec|privacy|csp|hsts|xss|cors|auth|login/.test(lower)) {
    pick("agent-06-security-privacy", "Run passive security headers, cookie flags, CORS reflection, and privacy checks.");
  }
  if (/a11y|accessib|wcag|screen reader/.test(lower)) {
    pick("agent-11-accessibility", "Audit WCAG landmarks, alt text, labels, heading hierarchy, and duplicate IDs.");
  }
  if (/seo|meta|sitemap/.test(lower)) {
    pick("agent-12-seo-metadata", "Audit title, meta description, canonical, Open Graph, and H1 structure.");
  }
  if (/native android|ios device|physical phone|iphone|appium/.test(lower)) {
    unavailable.push("Native physical Android/iOS testing requires Appium/device-farm integration (not configured).");
  }
  if (/ddos|10000 rps|stress flood|pentest exploit|brute force/.test(lower)) {
    unavailable.push("High-volume stress/DDoS floods, active exploitation, and brute-forcing are strictly prohibited by platform safety policy.");
  }

  if (proposed.length === 0) {
    pick("agent-01-browser-testing", "Default smoke navigation & console-error check.");
    pick("agent-06-security-privacy", "Default passive security header check.");
  }
  if (availableIds.has("agent-08-bug-verification")) proposed.push("agent-08-bug-verification");
  if (availableIds.has("agent-09-reporting")) proposed.push("agent-09-reporting");

  return {
    objective: message.slice(0, 200),
    target: targetUrl ?? "(target URL required before execution)",
    preconditions: [
      "Explicit target ownership/authorization confirmation required.",
      "Authenticated flows require test-account env vars (never hardcoded secrets).",
    ],
    scenarios,
    expectedOutcomes: ["All selected agents execute within safety limits and produce structured evidence."],
    proposedAgentIds: proposed,
    unavailableRequests: unavailable,
    executionLimits: ["Bounded request counts, strict SSRF/redirect guards, per-agent timeouts."],
    successCriteria: ["Zero confirmed critical/high defects and truthful reporting of any skipped/unavailable checks."],
  };
}

/**
 * Agent 17 — AI CSS & Responsive Layout Audit Agent.
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface CssLayoutIssue {
  ruleId: string;
  severity: "medium" | "low" | "info";
  detail: string;
}

export interface CssLayoutInput {
  authorization: TargetAuthorization;
  html?: string;
  css?: string;
}

export interface CssLayoutResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  importantCount: number;
  mediaQueryCount: number;
  issues: CssLayoutIssue[];
  runError?: ApiSerializedError;
}

export const CSS_LAYOUT_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-17-css-layout-audit",
  name: "AI CSS & Responsive Layout Audit Agent",
  version: "0.1.0",
  slot: 17,
  description: "Checks viewport meta, hardcoded wide pixel widths, !important overuse, inline style sprawl, and responsive media queries.",
  capabilities: ["responsive-css-audit", "viewport-meta-check", "important-overuse-check"],
};

export class CssLayoutAuditAgent implements SpecialistAgent<CssLayoutInput, CssLayoutResult> {
  readonly descriptor = CSS_LAYOUT_AGENT_DESCRIPTOR;

  async run(input: CssLayoutInput): Promise<CssLayoutResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        importantCount: 0,
        mediaQueryCount: 0,
        issues: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const html = input.html ?? "";
    const css = input.css ?? "";
    const issues: CssLayoutIssue[] = [];

    if (html && !/<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html)) {
      issues.push({ ruleId: "missing-viewport-meta", severity: "medium", detail: "HTML omits <meta name=\"viewport\"> for mobile responsiveness." });
    }
    const inlineCount = (html.match(/\bstyle\s*=\s*["'][^"']+["']/gi) ?? []).length;
    if (inlineCount >= 10) {
      issues.push({ ruleId: "inline-style-sprawl", severity: "low", detail: `Detected ${inlineCount} inline style attributes.` });
    }

    const importantCount = (css.match(/!important\b/gi) ?? []).length;
    if (importantCount >= 5) {
      issues.push({ ruleId: "important-overuse", severity: "medium", detail: `Detected ${importantCount} !important overrides.` });
    }

    const mediaQueryCount = (css.match(/@media\b/gi) ?? []).length;
    if (css.length > 500 && mediaQueryCount === 0) {
      issues.push({ ruleId: "no-media-queries", severity: "low", detail: "Stylesheet has no @media breakpoints for responsive layouts." });
    }

    for (const m of css.matchAll(/\b(?:min-width|width)\s*:\s*(\d{3,5})px/gi)) {
      const px = Number(m[1]);
      if (px > 768) {
        issues.push({ ruleId: "hardcoded-wide-width", severity: "medium", detail: `Hardcoded pixel width ${px}px may overflow mobile viewports.` });
      }
    }

    return {
      agent: this.descriptor,
      overallStatus: issues.some((i) => i.severity === "medium") ? "FAIL" : "PASS",
      importantCount,
      mediaQueryCount,
      issues,
    };
  }
}

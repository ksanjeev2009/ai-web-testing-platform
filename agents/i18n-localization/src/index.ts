/**
 * Agent 15 — AI Internationalization (i18n) Testing Agent.
 * Compares locale dictionaries for missing keys, extra keys, empty values, and placeholder mismatches.
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface I18nIssue {
  locale: string;
  key: string;
  type: "missing_key" | "extra_key" | "empty_value" | "placeholder_mismatch";
  detail: string;
}

export interface I18nInput {
  authorization: TargetAuthorization;
  baseLocale: string;
  catalogs: Record<string, Record<string, string>>;
}

export interface I18nResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  localesChecked: number;
  baseKeyCount: number;
  issues: I18nIssue[];
  runError?: ApiSerializedError;
}

export const I18N_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-15-i18n-localization",
  name: "AI Internationalization (i18n) Testing Agent",
  version: "0.1.0",
  slot: 15,
  description: "Validates localization dictionaries for missing keys, extra keys, blank strings, and {placeholder} mismatches.",
  capabilities: ["missing-translation-detection", "placeholder-consistency", "empty-value-check"],
};

function placeholders(str: string): string[] {
  return Array.from(new Set(Array.from(str.matchAll(/\{\{?([a-zA-Z0-9_]+)\}?\}/g)).map((m) => m[1]!))).sort();
}

export class I18nLocalizationAgent implements SpecialistAgent<I18nInput, I18nResult> {
  readonly descriptor = I18N_AGENT_DESCRIPTOR;

  async run(input: I18nInput): Promise<I18nResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        localesChecked: 0,
        baseKeyCount: 0,
        issues: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }
    const base = input.catalogs[input.baseLocale];
    if (!base) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        localesChecked: 0,
        baseKeyCount: 0,
        issues: [],
        runError: serializeApiError(new ApiAgentError("INVALID_CONFIG", "validation", `Base locale "${input.baseLocale}" not found.`)),
      };
    }

    const baseKeys = Object.keys(base);
    const issues: I18nIssue[] = [];
    for (const [locale, dict] of Object.entries(input.catalogs)) {
      if (locale === input.baseLocale) continue;
      for (const key of baseKeys) {
        if (!(key in dict)) {
          issues.push({ locale, key, type: "missing_key", detail: `Missing translation key present in ${input.baseLocale}.` });
          continue;
        }
        const val = dict[key] ?? "";
        if (!val.trim()) {
          issues.push({ locale, key, type: "empty_value", detail: "Translation value is empty." });
          continue;
        }
        const bp = placeholders(base[key] ?? "");
        const lp = placeholders(val);
        if (bp.join(",") !== lp.join(",")) {
          issues.push({ locale, key, type: "placeholder_mismatch", detail: `Expected placeholders [${bp.join(", ")}], got [${lp.join(", ")}].` });
        }
      }
      for (const key of Object.keys(dict)) {
        if (!(key in base)) {
          issues.push({ locale, key, type: "extra_key", detail: `Orphan key not present in ${input.baseLocale}.` });
        }
      }
    }

    const hasBlocking = issues.some((i) => i.type !== "extra_key");
    return {
      agent: this.descriptor,
      overallStatus: hasBlocking ? "FAIL" : "PASS",
      localesChecked: Object.keys(input.catalogs).length,
      baseKeyCount: baseKeys.length,
      issues,
    };
  }
}

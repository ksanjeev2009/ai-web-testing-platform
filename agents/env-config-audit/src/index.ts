/**
 * Agent 20 — AI Environment & Config Hygiene Agent.
 * Compares `.env.example` keys against declared/referenced env var names.
 * NEVER reads real `.env` files or logs env var values!
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface EnvConfigInput {
  authorization: TargetAuthorization;
  /** Either provide rootDir (reads ONLY `.env.example`) or templateText directly. */
  rootDir?: string;
  templateText?: string;
  /** Env var names referenced in source code (e.g. ["GEMINI_API_KEY"]). */
  referencedKeys: string[];
}

export interface EnvConfigResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  documentedKeys: string[];
  undocumentedKeys: string[];
  unusedTemplateKeys: string[];
  riskyDefaults: string[];
  runError?: ApiSerializedError;
}

export const ENV_CONFIG_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-20-env-config-audit",
  name: "AI Environment & Config Hygiene Agent",
  version: "0.1.0",
  slot: 20,
  description: "Audits .env.example template coverage and risky defaults WITHOUT ever reading real .env secrets.",
  capabilities: ["env-template-coverage", "risky-default-check", "secret-safe-config-audit"],
};

export class EnvConfigAuditAgent implements SpecialistAgent<EnvConfigInput, EnvConfigResult> {
  readonly descriptor = ENV_CONFIG_AGENT_DESCRIPTOR;

  async run(input: EnvConfigInput): Promise<EnvConfigResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        documentedKeys: [],
        undocumentedKeys: [],
        unusedTemplateKeys: [],
        riskyDefaults: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    let text = input.templateText;
    if (text === undefined && input.rootDir) {
      try {
        text = await readFile(path.join(path.resolve(input.rootDir), ".env.example"), "utf8");
      } catch (err) {
        return {
          agent: this.descriptor,
          overallStatus: "ERROR",
          documentedKeys: [],
          undocumentedKeys: [],
          unusedTemplateKeys: [],
          riskyDefaults: [],
          runError: serializeApiError(err),
        };
      }
    }
    if (typeof text !== "string") {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        documentedKeys: [],
        undocumentedKeys: [],
        unusedTemplateKeys: [],
        riskyDefaults: [],
        runError: serializeApiError(new ApiAgentError("INVALID_CONFIG", "validation", "Provide templateText or rootDir.")),
      };
    }

    const documentedSet = new Set<string>();
    const riskyDefaults: string[] = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      documentedSet.add(key);
      if (/^ALLOW_LOOPBACK_FOR_LOCAL_TESTING$/i.test(key) && val.toLowerCase() === "true") {
        riskyDefaults.push(`${key} defaults to true in template.`);
      }
      if (/^DEBUG$/i.test(key) && val.toLowerCase() === "true") {
        riskyDefaults.push(`${key} defaults to true in template.`);
      }
    }

    const refSet = new Set(input.referencedKeys);
    const undocumentedKeys = Array.from(refSet).filter((k) => !documentedSet.has(k));
    const unusedTemplateKeys = Array.from(documentedSet).filter((k) => !refSet.has(k));

    return {
      agent: this.descriptor,
      overallStatus: undocumentedKeys.length > 0 || riskyDefaults.length > 0 ? "FAIL" : "PASS",
      documentedKeys: Array.from(documentedSet),
      undocumentedKeys,
      unusedTemplateKeys,
      riskyDefaults,
    };
  }
}

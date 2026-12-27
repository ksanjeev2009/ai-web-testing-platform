/**
 * Agent 16 — AI Dependency & License Audit Agent.
 * Reads package.json / package-lock.json strictly as JSON (zero script execution).
 */

import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface DependencyIssue {
  pkg: string;
  ruleId: "unpinned-version" | "http-git-source" | "missing-lockfile" | "disallowed-license";
  severity: "high" | "medium" | "low";
  detail: string;
}

export interface DependencyAuditInput {
  authorization: TargetAuthorization;
  rootDir: string;
  allowedLicenses?: string[];
}

export interface DependencyAuditResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  dependencyCount: number;
  hasLockfile: boolean;
  issues: DependencyIssue[];
  runError?: ApiSerializedError;
}

export const DEPENDENCY_AUDIT_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-16-dependency-audit",
  name: "AI Dependency & License Audit Agent",
  version: "0.1.0",
  slot: 16,
  description: "Audits package.json & lockfile hygiene (unpinned ranges, insecure sources, lockfile presence, license policy).",
  capabilities: ["lockfile-check", "version-pinning-audit", "license-policy-check"],
};

export class DependencyAuditAgent implements SpecialistAgent<DependencyAuditInput, DependencyAuditResult> {
  readonly descriptor = DEPENDENCY_AUDIT_AGENT_DESCRIPTOR;

  async run(input: DependencyAuditInput): Promise<DependencyAuditResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        dependencyCount: 0,
        hasLockfile: false,
        issues: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; license?: string };
    try {
      const raw = await readFile(path.join(path.resolve(input.rootDir), "package.json"), "utf8");
      pkg = JSON.parse(raw);
    } catch (err) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        dependencyCount: 0,
        hasLockfile: false,
        issues: [],
        runError: serializeApiError(err),
      };
    }

    let hasLockfile = false;
    for (const lf of ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"]) {
      try {
        await access(path.join(path.resolve(input.rootDir), lf));
        hasLockfile = true;
        break;
      } catch {
        // Keep checking.
      }
    }

    const issues: DependencyIssue[] = [];
    if (!hasLockfile) {
      issues.push({ pkg: "(project)", ruleId: "missing-lockfile", severity: "medium", detail: "No package lockfile detected for reproducible installs." });
    }

    const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    for (const [name, range] of Object.entries(allDeps)) {
      const r = range.trim();
      if (r === "*" || r.toLowerCase() === "latest" || r.startsWith(">=")) {
        issues.push({ pkg: name, ruleId: "unpinned-version", severity: "medium", detail: `Unpinned version range "${r}".` });
      }
      if (/^http:\/\//i.test(r) || /^git\+http:\/\//i.test(r)) {
        issues.push({ pkg: name, ruleId: "http-git-source", severity: "high", detail: `Insecure non-TLS dependency source "${r}".` });
      }
    }

    if (input.allowedLicenses && pkg.license && !input.allowedLicenses.includes(pkg.license)) {
      issues.push({ pkg: "(project)", ruleId: "disallowed-license", severity: "high", detail: `License "${pkg.license}" is not in allowedLicenses.` });
    }

    return {
      agent: this.descriptor,
      overallStatus: issues.some((i) => i.severity === "high") ? "FAIL" : "PASS",
      dependencyCount: Object.keys(allDeps).length,
      hasLockfile,
      issues,
    };
  }
}

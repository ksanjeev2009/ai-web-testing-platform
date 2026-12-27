/**
 * Execution runner for Agent 7 — AI Source Code Analysis & Fix Suggestion Agent.
 *
 * Guarantees:
 * - Explicit target authorization (`authorization.confirmed === true`).
 * - Suggest-only mode (`mode: "suggest_only"`); NEVER modifies target files.
 * - Zero execution of target repository code (AST parse & pattern scan only).
 * - Optional AI advisor disabled unless `options.allowExternalAi === true` AND supplied.
 * - AI advisor is strictly read-only and cannot override deterministic severity/status.
 */

import { randomUUID } from "node:crypto";
import path from "node:path";
import { sanitizeText } from "../../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../../api-testing/src/index.js";
import { discoverSourceFiles, DEFAULT_SUPPORTED_EXTENSIONS } from "../discovery/scanner.js";
import { scanFileForSecrets } from "../analyzers/secrets.js";
import { analyzeJsonSyntax } from "../analyzers/json-config.js";
import { analyzeTypeScriptAst } from "../analyzers/ts-ast.js";
import { runTscDiagnostics } from "../analyzers/tsc-runner.js";
import { buildFixSuggestion } from "../suggestions/fix-builder.js";
import {
  computeCodeRiskSummary,
  deduplicateFindings,
  determineCodeAnalysisStatus,
} from "../scoring.js";
import type {
  AgentDescriptor,
  ApiSerializedError,
  CodeAnalysisInput,
  CodeAnalysisResult,
  CodeFinding,
  CodeSeverity,
  ResolvedCodeAnalysisLimits,
} from "../types.js";

export const CODE_ANALYSIS_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-07-code-analysis",
  name: "AI Source Code Analysis & Fix Suggestion Agent",
  version: "0.1.0",
  slot: 7,
  description:
    "Read-only, AST-backed static source code analyzer with secret redaction and minimal suggest-only fix proposals.",
  capabilities: [
    "scoped-file-discovery",
    "ts-js-ast-analysis",
    "json-syntax-check",
    "secret-pattern-redaction",
    "optional-tsc-diagnostics",
    "suggest-only-fix-proposals",
    "optional-advisory-ai-hook",
  ],
};

export const DEFAULT_CODE_ANALYSIS_LIMITS: ResolvedCodeAnalysisLimits = {
  maxFiles: 250,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 8 * 1024 * 1024,
  maxFindings: 200,
  maxFunctionLines: 80,
  maxFileLines: 500,
  maxNestingDepth: 4,
  tscTimeoutMs: 30_000,
};

const VALID_FAIL_SEVERITIES = new Set<Exclude<CodeSeverity, "info">>([
  "critical",
  "high",
  "medium",
  "low",
]);

function resolveLimits(input?: CodeAnalysisInput["limits"]): ResolvedCodeAnalysisLimits {
  const clamp = (value: number | undefined, fallback: number, min: number, max: number): number => {
    if (value === undefined) return fallback;
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new ApiAgentError(
        "INVALID_LIMIT",
        "validation",
        `Limit value ${String(value)} must be between ${min} and ${max}.`
      );
    }
    return Math.floor(value);
  };
  return {
    maxFiles: clamp(input?.maxFiles, DEFAULT_CODE_ANALYSIS_LIMITS.maxFiles, 1, 2000),
    maxFileBytes: clamp(input?.maxFileBytes, DEFAULT_CODE_ANALYSIS_LIMITS.maxFileBytes, 1024, 5 * 1024 * 1024),
    maxTotalBytes: clamp(input?.maxTotalBytes, DEFAULT_CODE_ANALYSIS_LIMITS.maxTotalBytes, 1024, 50 * 1024 * 1024),
    maxFindings: clamp(input?.maxFindings, DEFAULT_CODE_ANALYSIS_LIMITS.maxFindings, 1, 1000),
    maxFunctionLines: clamp(input?.maxFunctionLines, DEFAULT_CODE_ANALYSIS_LIMITS.maxFunctionLines, 10, 1000),
    maxFileLines: clamp(input?.maxFileLines, DEFAULT_CODE_ANALYSIS_LIMITS.maxFileLines, 20, 5000),
    maxNestingDepth: clamp(input?.maxNestingDepth, DEFAULT_CODE_ANALYSIS_LIMITS.maxNestingDepth, 2, 12),
    tscTimeoutMs: clamp(input?.tscTimeoutMs, DEFAULT_CODE_ANALYSIS_LIMITS.tscTimeoutMs, 1000, 120_000),
  };
}

function buildLimitations(hasAdvisor: boolean, tscRan: boolean): string[] {
  const list = [
    "Suggest-only mode: Agent 7 never modifies, writes, or commits changes to analyzed target source files.",
    "AST and pattern checks do not execute target code or perform full cross-file taint/dataflow analysis.",
    "Non-TS/JS/JSON files receive secret-pattern scanning only; full language semantics are not implemented for other languages.",
    "Untrusted comments and string literals are treated strictly as data, never instructions.",
    "Zero findings does not prove a repository is free of bugs or security vulnerabilities.",
  ];
  if (!tscRan) {
    list.push("Full project TypeScript type-checking (`tsc --noEmit`) was not executed in this run.");
  }
  if (!hasAdvisor) {
    list.push("No external AI advisor was invoked; all findings are deterministic.");
  }
  return list;
}

function buildChecksNotPerformed(options?: CodeAnalysisInput["options"], tscRan = false): string[] {
  const list = [
    "Runtime/dynamic exploit execution",
    "Inter-procedural taint tracking across external dependencies",
    "Package lifecycle scripts and dependency vulnerability database lookups",
    "Automatic patch application or Git commits",
  ];
  if (!tscRan) list.push("Project-wide `tsc --noEmit` type diagnostics");
  if (!options?.allowExternalAi) list.push("External AI advisory explanation hook");
  return list;
}

function buildErrorResult(params: {
  runId: string;
  projectName: string;
  rootLabel: string;
  scopeSubpath?: string;
  startedAt: string;
  startMs: number;
  failOnSeverity: Exclude<CodeSeverity, "info">;
  runError: ApiSerializedError;
  options?: CodeAnalysisInput["options"];
}): CodeAnalysisResult {
  return {
    runId: params.runId,
    agent: CODE_ANALYSIS_AGENT_DESCRIPTOR,
    projectName: params.projectName,
    rootLabel: params.rootLabel,
    scopeSubpath: params.scopeSubpath,
    startedAt: params.startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - params.startMs,
    overallStatus: "ERROR",
    mode: "suggest_only",
    analyzersExecuted: [],
    filesInspected: [],
    filesSkipped: [],
    unsupportedExtensions: {},
    totalFindings: 0,
    scoreSummary: computeCodeRiskSummary([], params.failOnSeverity),
    findings: [],
    testRecommendations: [],
    analyzerErrors: [],
    explicitLimitations: buildLimitations(false, false),
    checksNotPerformed: buildChecksNotPerformed(params.options, false),
    runError: params.runError,
  };
}

export async function runCodeAnalysis(input: CodeAnalysisInput): Promise<CodeAnalysisResult> {
  const runId = input.runId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const failOnSeverity = input.options?.failOnSeverity ?? "medium";
  const rootLabel = input.rootDir ? sanitizeText(path.basename(path.resolve(input.rootDir)), 80) : "unknown";
  const projectName = input.projectName?.trim() || rootLabel;

  if (!VALID_FAIL_SEVERITIES.has(failOnSeverity)) {
    return buildErrorResult({
      runId,
      projectName,
      rootLabel,
      scopeSubpath: input.scopeSubpath,
      startedAt,
      startMs,
      failOnSeverity: "medium",
      runError: serializeApiError(
        new ApiAgentError(
          "INVALID_CONFIG",
          "validation",
          `Invalid failOnSeverity "${sanitizeText(String(failOnSeverity), 40)}". Expected: critical, high, medium, low.`
        )
      ),
      options: input.options,
    });
  }

  if (!input.authorization || input.authorization.confirmed !== true) {
    return buildErrorResult({
      runId,
      projectName,
      rootLabel,
      scopeSubpath: input.scopeSubpath,
      startedAt,
      startMs,
      failOnSeverity,
      runError: serializeApiError(
        new ApiAgentError(
          "AUTHORIZATION_REQUIRED",
          "security",
          "Explicit authorization (authorization.confirmed = true) is required before analyzing source code."
        )
      ),
      options: input.options,
    });
  }

  let limits: ResolvedCodeAnalysisLimits;
  let discovery;
  try {
    limits = resolveLimits(input.limits);
    discovery = await discoverSourceFiles({
      rootDir: input.rootDir,
      scopeSubpath: input.scopeSubpath,
      limits,
      includeExtensions: input.options?.includeExtensions,
      excludePatterns: input.options?.excludePatterns,
      respectGitignore: input.options?.respectGitignore !== false,
    });
  } catch (err) {
    return buildErrorResult({
      runId,
      projectName,
      rootLabel,
      scopeSubpath: input.scopeSubpath,
      startedAt,
      startMs,
      failOnSeverity,
      runError: serializeApiError(err),
      options: input.options,
    });
  }

  const analyzersExecuted = new Set<string>(["secret-scan"]);
  const analyzerErrors: ApiSerializedError[] = [];
  const rawFindings: CodeFinding[] = [];
  const includeTodoMarkers = input.options?.includeTodoMarkers !== false;
  const tsExts = new Set([...DEFAULT_SUPPORTED_EXTENSIONS].filter((e) => e !== ".json"));

  for (const file of discovery.files) {
    try {
      rawFindings.push(...scanFileForSecrets(file.relativePath, file.content));
      if (file.extension === ".json") {
        analyzersExecuted.add("json-syntax");
        rawFindings.push(...analyzeJsonSyntax(file.relativePath, file.content));
      } else if (tsExts.has(file.extension)) {
        analyzersExecuted.add("ts-ast");
        rawFindings.push(
          ...analyzeTypeScriptAst({
            filePath: file.relativePath,
            extension: file.extension,
            content: file.content,
            limits,
            includeTodoMarkers,
          })
        );
      }
    } catch (err) {
      analyzerErrors.push(serializeApiError(err));
    }
  }

  let tscRan = false;
  if (input.options?.runTscDiagnostics) {
    const tscRes = await runTscDiagnostics(discovery.canonicalRoot, limits.tscTimeoutMs);
    tscRan = tscRes.executed;
    if (tscRes.executed) analyzersExecuted.add("tsc-cli");
    if (tscRes.error) {
      analyzerErrors.push(
        serializeApiError(new ApiAgentError("ANALYZER_ERROR", "execution", tscRes.error))
      );
    }
    rawFindings.push(...tscRes.findings);
  }

  const deduped = deduplicateFindings(rawFindings).slice(0, limits.maxFindings);

  // Attach minimal reviewable fix suggestions (always autoApplied: false)
  const findings: CodeFinding[] = deduped.map((f) => {
    const fixSuggestion = buildFixSuggestion(f);
    return fixSuggestion ? { ...f, fixSuggestion } : f;
  });

  // Optional strictly read-only advisory AI enrichment
  let advisorRan = false;
  if (input.options?.allowExternalAi === true && input.advisor && findings.length > 0) {
    try {
      const snapshot = findings.map((f) => ({ ...f }));
      const enrichments = await input.advisor.enrichFindings(snapshot);
      advisorRan = true;
      analyzersExecuted.add("ai-advisor");
      const byId = new Map(findings.map((f) => [f.id, f]));
      for (const e of enrichments) {
        const target = byId.get(e.findingId);
        // Only attach advisory note — NEVER mutate severity, disposition, status, or fixSuggestion!
        if (target && typeof e.note === "string" && e.note.trim()) {
          target.aiNote = sanitizeText(e.note, 300);
        }
      }
    } catch (err) {
      analyzerErrors.push(serializeApiError(err));
    }
  }

  const scoreSummary = computeCodeRiskSummary(findings, failOnSeverity);
  const overallStatus = determineCodeAnalysisStatus(findings, failOnSeverity, false);

  const testRecommendations = Array.from(
    new Set(findings.flatMap((f) => f.fixSuggestion?.recommendedTests ?? []))
  ).slice(0, 15);

  return {
    runId,
    agent: CODE_ANALYSIS_AGENT_DESCRIPTOR,
    projectName,
    rootLabel,
    scopeSubpath: input.scopeSubpath,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    overallStatus,
    mode: "suggest_only",
    analyzersExecuted: Array.from(analyzersExecuted),
    filesInspected: discovery.files.map((f) => f.relativePath),
    filesSkipped: discovery.skipped,
    unsupportedExtensions: discovery.unsupportedExtensions,
    totalFindings: findings.length,
    scoreSummary,
    findings,
    testRecommendations,
    analyzerErrors,
    explicitLimitations: buildLimitations(advisorRan, tscRan),
    checksNotPerformed: buildChecksNotPerformed(input.options, tscRan),
  };
}

export { CodeAnalysisAgent } from "./agent.js";
export {
  CODE_ANALYSIS_AGENT_DESCRIPTOR,
  DEFAULT_CODE_ANALYSIS_LIMITS,
  runCodeAnalysis,
} from "./runner/execute.js";
export {
  DEFAULT_EXCLUDED_DIRS,
  DEFAULT_SUPPORTED_EXTENSIONS,
  SECRET_SCAN_EXTENSIONS,
  discoverSourceFiles,
} from "./discovery/scanner.js";
export { scanFileForSecrets } from "./analyzers/secrets.js";
export { analyzeJsonSyntax } from "./analyzers/json-config.js";
export { analyzeTypeScriptAst } from "./analyzers/ts-ast.js";
export { runTscDiagnostics } from "./analyzers/tsc-runner.js";
export { buildFixSuggestion } from "./suggestions/fix-builder.js";
export {
  computeCodeRiskSummary,
  deduplicateFindings,
  determineCodeAnalysisStatus,
} from "./scoring.js";
export {
  formatCodeAnalysisJson,
  formatCodeAnalysisSummary,
} from "./result/formatter.js";
export type {
  AdvisoryEnrichment,
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  CodeAnalysisAdvisor,
  CodeAnalysisInput,
  CodeAnalysisLimits,
  CodeAnalysisOptions,
  CodeAnalysisResult,
  CodeAnalysisScoreSummary,
  CodeCategory,
  CodeDisposition,
  CodeFinding,
  CodeSeverity,
  FixSuggestion,
  ResolvedCodeAnalysisLimits,
  SkippedFileEntry,
  SpecialistAgent,
  TargetAuthorization,
} from "./types.js";

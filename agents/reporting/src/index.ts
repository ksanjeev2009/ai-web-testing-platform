export { ReportingAgent } from "./agent.js";
export { REPORTING_AGENT_DESCRIPTOR, generateReport } from "./runner/execute.js";
export { compareHistoricalRuns } from "./compare.js";
export { buildRecommendations } from "./recommendations.js";
export {
  escapeHtml,
  renderReportJson,
  renderReportMarkdown,
  renderSafeHtmlSummary,
} from "./renderers.js";
export type {
  AgentDescriptor,
  AgentRunInputSummary,
  ApiOverallStatus,
  ApiSerializedError,
  ExecutiveSummaryReport,
  HistoricalComparisonSummary,
  HistoricalRunSnapshot,
  ReportFindingRecord,
  ReportInput,
  ReportNarrativeAdvisor,
  ReportOptions,
  ReportOverallStatus,
  ReportRecommendation,
  ReportResult,
  SeverityGroupSummary,
  SpecialistAgent,
  TargetAuthorization,
  TechnicalFindingEntry,
} from "./types.js";

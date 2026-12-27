export { SecurityPrivacyAgent } from "./agent.js";
export {
  DEFAULT_SECURITY_PRIVACY_LIMITS,
  SECURITY_PRIVACY_AGENT_DESCRIPTOR,
  runSecurityPrivacyAudit,
} from "./runner/execute.js";
export { checkHeadersDisclosureAndCache } from "./checks/headers.js";
export { checkCookieAttributes } from "./checks/cookies.js";
export { CORS_PROBE_ORIGIN, analyzeCorsConfiguration } from "./checks/cors.js";
export { checkContentAndPrivacy } from "./checks/content-privacy.js";
export { runAccessControlChecks } from "./checks/authz.js";
export { DEFAULT_HARMLESS_CANARY, runInputCanaryChecks } from "./checks/input-canary.js";
export {
  computeSecurityScore,
  deduplicateFindings,
  determineSecurityStatus,
} from "./scoring.js";
export {
  formatSecurityPrivacyJson,
  formatSecurityPrivacySummary,
} from "./result/formatter.js";
export type {
  AccessControlCheckDefinition,
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  FindingDisposition,
  InputCanaryCheckDefinition,
  ResolvedSecurityPrivacyLimits,
  ScannedPageSummary,
  SecurityCategory,
  SecurityFinding,
  SecurityPrivacyHooks,
  SecurityPrivacyInput,
  SecurityPrivacyLimits,
  SecurityPrivacyOptions,
  SecurityPrivacyResult,
  SecurityScoreSummary,
  SecuritySeverity,
  SpecialistAgent,
  TargetAuthorization,
  TestAccountConfig,
} from "./types.js";

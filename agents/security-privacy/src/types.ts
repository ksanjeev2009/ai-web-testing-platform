/**
 * Typed contracts for Agent 6 — AI Security & Privacy Testing Agent.
 * Reuses shared platform contracts from Agents 1 & 2 without modifying them.
 */

import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  SpecialistAgent,
  TargetAuthorization,
};

export type SecuritySeverity = "critical" | "high" | "medium" | "low" | "info";

export type FindingDisposition =
  | "confirmed"
  | "suspected"
  | "inconclusive"
  | "passed"
  | "not_tested";

export type SecurityCategory =
  | "transport"
  | "headers"
  | "cookies"
  | "cors"
  | "disclosure"
  | "caching"
  | "authz"
  | "input"
  | "privacy";

export interface SecurityFinding {
  id: string;
  checkId: string;
  title: string;
  target: string;
  category: SecurityCategory;
  severity: SecuritySeverity;
  disposition: FindingDisposition;
  status: ApiTestStatus;
  confidence: "high" | "medium" | "low";
  evidence: string;
  reproductionSteps: string;
  impact: string;
  remediation: string;
  error?: ApiSerializedError;
}

export interface TestAccountConfig {
  label: string;
  /** Header-to-env-var references (e.g. `{ Authorization: "TEST_USER_A_TOKEN" }`). Never hardcode secrets. */
  headerEnvRefs?: Record<string, string>;
  /** Optional non-sensitive test headers. Sensitive values are redacted in reports. */
  headers?: Record<string, string>;
}

export interface AccessControlCheckDefinition {
  id: string;
  name: string;
  pathOrUrl: string;
  /** Expected unauthenticated status codes (default: [401, 403]). */
  unauthenticatedExpectedStatus?: number[];
  /** Authorized test account expected to access this resource. */
  authorizedAccount?: TestAccountConfig;
  authorizedExpectedStatus?: number[];
  /** Lower-privileged test account expected to be denied. */
  forbiddenAccount?: TestAccountConfig;
  forbiddenExpectedStatus?: number[];
  /** Optional cross-user isolation check (User B attempts to read User A's synthetic resource). */
  crossUserIsolation?: {
    ownerAccount: TestAccountConfig;
    otherUserAccount: TestAccountConfig;
    ownerExpectedStatus?: number[];
    otherUserExpectedStatus?: number[];
  };
  skip?: boolean;
  skipReason?: string;
}

export interface InputCanaryCheckDefinition {
  id: string;
  name: string;
  pathOrUrl: string;
  queryParam: string;
  /** Harmless benign canary token (defaults to safe angle-bracket tag marker). */
  canaryValue?: string;
  skip?: boolean;
  skipReason?: string;
}

export interface SecurityPrivacyLimits {
  requestTimeoutMs?: number;
  maxRequests?: number;
  maxRedirects?: number;
  maxBodyBytes?: number;
  maxPaths?: number;
}

export interface ResolvedSecurityPrivacyLimits {
  requestTimeoutMs: number;
  maxRequests: number;
  maxRedirects: number;
  maxBodyBytes: number;
  maxPaths: number;
}

export interface SecurityPrivacyOptions {
  checkCorsReflection?: boolean;
  checkSensitiveConfigPaths?: boolean;
  failOnSeverity?: Exclude<SecuritySeverity, "info">;
  allowLoopbackForLocalTesting?: boolean;
  skipDnsLookup?: boolean;
  userAgent?: string;
}

export interface SecurityPrivacyHooks {
  onFindingRecorded?: (finding: SecurityFinding) => void;
}

export interface SecurityPrivacyInput {
  targetUrl: string;
  serviceName?: string;
  authorization: TargetAuthorization;
  paths?: string[];
  accessControlChecks?: AccessControlCheckDefinition[];
  inputCanaryChecks?: InputCanaryCheckDefinition[];
  /** Harmless synthetic PII/secret markers to scan for accidental exposure (never echoed). */
  syntheticPrivacyMarkers?: string[];
  limits?: SecurityPrivacyLimits;
  options?: SecurityPrivacyOptions;
  runId?: string;
  hooks?: SecurityPrivacyHooks;
}

export interface SecurityScoreSummary {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  failOnSeverity: Exclude<SecuritySeverity, "info">;
  failedBySeverity: Record<SecuritySeverity, number>;
  byDisposition: Record<FindingDisposition, number>;
}

export interface ScannedPageSummary {
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number;
  redirectsFollowed: number;
  contentType?: string;
  bodyBytesRead: number;
}

export interface SecurityPrivacyResult {
  runId: string;
  agent: AgentDescriptor;
  targetService: string;
  sanitizedTarget: string;
  scope?: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: ApiOverallStatus;
  totalChecks: number;
  passedChecks: number;
  failedChecks: number;
  skippedChecks: number;
  errorChecks: number;
  requestsSent: number;
  blockedRequests: number;
  scoreSummary: SecurityScoreSummary;
  pagesScanned: ScannedPageSummary[];
  findings: SecurityFinding[];
  explicitLimitations: string[];
  checksNotPerformed: string[];
  runError?: ApiSerializedError;
}

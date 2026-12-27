/**
 * Typed contracts for Agent 2 — AI API & Backend Testing Agent.
 * Reuses shared platform interfaces from Agent 1 without modifying Agent 1.
 */

import type {
  AgentDescriptor,
  OverallStatus,
  SpecialistAgent,
  TargetAuthorization,
  TestStatus,
} from "../../browser-testing/src/types.js";

export type {
  AgentDescriptor,
  OverallStatus,
  SpecialistAgent,
  TargetAuthorization,
  TestStatus,
};

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type ApiTestStatus = TestStatus | "SKIPPED";
export type ApiOverallStatus = OverallStatus | "SKIPPED";

export type ApiErrorCategory =
  | "assertion"
  | "network"
  | "timeout"
  | "security"
  | "validation"
  | "execution";

export type JsonValueType = "string" | "number" | "boolean" | "object" | "array" | "null";

export interface ApiSerializedError {
  code: string;
  category: ApiErrorCategory;
  message: string;
  retryable: boolean;
  details?: Record<string, string | number | boolean | null>;
}

export interface ApiRunnerLimits {
  /** Per-request timeout in ms (default: 10000). */
  requestTimeoutMs?: number;
  /** Hard upper bound for any single request timeout in ms (default: 30000). */
  maxRequestTimeoutMs?: number;
  /** Maximum response body bytes read per request (default: 1_048_576 = 1 MB). */
  maxResponseBytes?: number;
  /** Maximum total HTTP requests allowed in a single run (default: 50). */
  maxRequestsPerRun?: number;
  /** Maximum redirect hops allowed per request (default: 5). */
  maxRedirects?: number;
  /** Maximum test cases allowed in a single run (default: 50). */
  maxTestCases?: number;
}

export interface ResolvedApiRunnerLimits {
  requestTimeoutMs: number;
  maxRequestTimeoutMs: number;
  maxResponseBytes: number;
  maxRequestsPerRun: number;
  maxRedirects: number;
  maxTestCases: number;
}

export interface ApiRunnerOptions {
  /** Allow loopback targets (`127.0.0.1` / `localhost`) ONLY for local test fixtures. Default: false. */
  allowLoopbackForLocalTesting?: boolean;
  /** Skip DNS resolution ONLY for offline unit tests. Default: false. */
  skipDnsLookup?: boolean;
  /** Explicitly allow destructive methods like DELETE when not already listed in permittedMethods. Default: false. */
  allowDestructiveMethods?: boolean;
  /** Custom User-Agent header identifying authorized testing traffic. */
  userAgent?: string;
}

export type JsonValueAssertion =
  | { type: "equals"; path: string; expected: string | number | boolean | null; description?: string }
  | { type: "contains"; path: string; expected: string; description?: string }
  | { type: "exists"; path: string; description?: string }
  | { type: "notExists"; path: string; description?: string }
  | { type: "typeIs"; path: string; expectedType: JsonValueType; description?: string }
  | { type: "arrayMinLength"; path: string; min: number; description?: string }
  | { type: "arrayLength"; path: string; length: number; description?: string };

export interface ApiTestCaseDefinition {
  id: string;
  name: string;
  description: string;
  /** HTTP method (must be allowed by input.permittedMethods if specified). */
  method: HttpMethod;
  /** Relative path (e.g., "/api/users") or full authorized URL on target origin. */
  pathOrUrl: string;
  /** Optional query parameters appended safely to the URL. */
  query?: Record<string, string | number | boolean>;
  /** Optional request headers (sensitive values are redacted in logs/results). */
  headers?: Record<string, string>;
  /**
   * Optional header-to-environment-variable references (e.g. `{ "Authorization": "API_AUTH_TOKEN" }`).
   * Values are resolved from process.env at runtime so secrets never live in config files.
   */
  headerEnvRefs?: Record<string, string>;
  /** Skip this test case without executing an HTTP request (reported as SKIPPED, never PASS). */
  skip?: boolean;
  /** Optional reason recorded when skip is true. */
  skipReason?: string;
  /** Optional JSON-serializable request body (only sent on POST/PUT/PATCH/DELETE). */
  body?: unknown;
  /** Optional test-specific timeout in ms (capped by limits.maxRequestTimeoutMs). */
  timeoutMs?: number;
  /** Optional per-test max response bytes (capped by limits.maxResponseBytes). */
  maxResponseBytes?: number;
  /** Expected HTTP status code or list of acceptable status codes. */
  expectedStatus: number | number[];
  /** Optional expected response Content-Type substring (case-insensitive). */
  expectedContentType?: string;
  /** Optional expected response headers (name -> expected substring, case-insensitive). */
  expectedHeaders?: Record<string, string>;
  /** Optional required JSON field paths (dot notation, e.g. ["id", "user.email"]). */
  requiredJsonFields?: string[];
  /** Optional configurable JSON value assertions. */
  jsonAssertions?: JsonValueAssertion[];
  /** Require response body to parse as valid JSON (automatically true if JSON field/value checks are set). */
  expectJson?: boolean;
}

export interface ApiTestRunInput {
  /** Base URL of the authorized target API service (http:// or https://). */
  targetUrl: string;
  /** Optional friendly name for the target service (e.g., "users-api"). */
  serviceName?: string;
  /** Explicit authorization confirmation. */
  authorization: TargetAuthorization;
  /** Optional allowlist of permitted HTTP methods (defaults to all 5: GET, POST, PUT, PATCH, DELETE). */
  permittedMethods?: HttpMethod[];
  /** Optional default headers merged beneath per-test headers (sensitive values redacted in output). */
  defaultHeaders?: Record<string, string>;
  /** One or more reusable API test case definitions. */
  testCases: ApiTestCaseDefinition[];
  /** Timeout and resource limits. */
  limits?: ApiRunnerLimits;
  /** Target-safety and runtime options. */
  options?: ApiRunnerOptions;
  /** Optional caller-supplied run ID (UUID generated when omitted). */
  runId?: string;
  /** Optional lifecycle hooks for orchestrator/dashboard streaming. */
  hooks?: ApiRunHooks;
}

export interface ApiRunHooks {
  onTestStarted?: (testId: string) => void;
  onTestCompleted?: (result: ApiTestCaseResult) => void;
}

export interface ApiAssertionResult {
  name: string;
  status: TestStatus;
  expected: string;
  actual: string;
  explanation?: string;
  recommendation?: string;
}

export interface ApiResponseMetadata {
  finalUrl?: string;
  contentType?: string;
  bytesRead: number;
  redirectsFollowed: number;
  /** Sanitized response headers with all sensitive headers/cookies/tokens redacted. */
  sanitizedHeaders: Record<string, string>;
}

export interface ApiTestCaseResult {
  id: string;
  name: string;
  description: string;
  endpoint: string;
  method: HttpMethod;
  expectedStatus: number[];
  actualStatus: number | null;
  status: ApiTestStatus;
  durationMs: number;
  startedAt: string;
  completedAt: string;
  expectedBehavior: string;
  actualBehavior: string;
  assertions: ApiAssertionResult[];
  responseMeta: ApiResponseMetadata;
  /** Present when an assertion failed or an error occurred. */
  failureExplanation?: string;
  /** Actionable recommendation for resolving the failure or error. */
  recommendation?: string;
  error?: ApiSerializedError;
}

export interface ApiTestRunResult {
  runId: string;
  agent: AgentDescriptor;
  targetService: string;
  targetUrl: string;
  authorizationScope?: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: ApiOverallStatus;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  errorTests: number;
  requestsSent: number;
  blockedRequests: number;
  tests: ApiTestCaseResult[];
  runError?: ApiSerializedError;
}

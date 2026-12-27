/**
 * Typed contracts for Agent 3 — AI File Upload & Media Testing Agent.
 * Directly reuses shared contracts from Agents 1 & 2 without modifying them.
 */

import type {
  AgentDescriptor,
  ApiAssertionResult,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  JsonValueAssertion,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export type {
  AgentDescriptor,
  ApiAssertionResult,
  ApiOverallStatus,
  ApiSerializedError,
  ApiTestStatus,
  JsonValueAssertion,
  SpecialistAgent,
  TargetAuthorization,
};

export type UploadHttpMethod = "POST" | "PUT" | "PATCH";

export type UploadTestCategory =
  | "single-upload"
  | "multi-upload"
  | "validation"
  | "boundary"
  | "media-processing"
  | "media-retrieval"
  | "duplicate"
  | "filename"
  | "resilience"
  | "security";

export interface UploadFileSpec {
  /** Multipart form field name (e.g., "file", "files", "avatar"). */
  fieldName: string;
  /** Original filename supplied in the multipart part (sanitized before reporting). */
  filename: string;
  /** Declared MIME Content-Type (e.g., "image/png", "application/pdf"). */
  contentType: string;
  /** File bytes generated in-memory or loaded from harmless fixtures. Never logged in reports. */
  content: Uint8Array;
  /** Optional override to omit filename checks for security tests. */
  allowTraversalForSecurityTest?: boolean;
}

export interface MediaRetrievalCheck {
  /** Dot-path in JSON response pointing to a media/thumbnail/preview URL (e.g., "mediaUrl" or "data.thumbnailUrl"). */
  urlJsonPath: string;
  /** Human-readable label (e.g., "uploaded image", "thumbnail"). */
  label?: string;
  /** Expected HTTP status code(s) for GET retrieval (default: [200]). */
  expectedStatus?: number | number[];
  /** Optional expected Content-Type substring (e.g., "image/png"). */
  expectedContentType?: string;
  /** Require non-empty response body bytes (default: true). */
  requireNonEmpty?: boolean;
}

export interface BrowserPreviewCheck {
  /** Dot-path in JSON response pointing to an HTML preview page URL on the authorized origin. */
  previewUrlJsonPath?: string;
  /** Explicit preview page URL on the authorized origin. */
  previewUrl?: string;
  /** CSS selector expected to be visible on the rendered preview page (e.g., "img.preview", "video"). */
  mediaSelector: string;
  /** Optional attribute check on the media element (e.g., attribute "src" containing "/media/"). */
  requireAttribute?: { attribute: string; valueContains?: string };
  /** Fail if browser console/page errors occur on preview page (default: true). */
  failOnConsoleErrors?: boolean;
}

export interface UploadTestCaseDefinition {
  id: string;
  name: string;
  description: string;
  category: UploadTestCategory;
  /** HTTP method used for multipart upload (default: "POST"). */
  method?: UploadHttpMethod;
  /** Relative path or full authorized URL on the target origin. */
  pathOrUrl: string;
  /** Optional query parameters appended safely to the upload URL. */
  query?: Record<string, string | number | boolean>;
  /** Optional request headers (sensitive values redacted in reports). */
  headers?: Record<string, string>;
  /** Optional header-to-env-var references so secrets stay out of config files. */
  headerEnvRefs?: Record<string, string>;
  /** Additional non-file multipart form fields (e.g., `{ folder: "avatars" }`). */
  fields?: Record<string, string>;
  /** Zero, one, or multiple files attached to the multipart request. */
  files?: UploadFileSpec[];
  /** Optional expected HTTP status code or list of acceptable status codes. */
  expectedStatus: number | number[];
  /** Optional expected response Content-Type substring (case-insensitive). */
  expectedContentType?: string;
  /** Optional expected response headers (sensitive values redacted). */
  expectedHeaders?: Record<string, string>;
  /** Require JSON response body (automatically true when JSON/media checks are configured). */
  expectJson?: boolean;
  /** Required dot-path JSON fields in upload response. */
  requiredJsonFields?: string[];
  /** Configurable JSON value assertions. */
  jsonAssertions?: JsonValueAssertion[];
  /** Check declared MIME type matches file extension (fails if mismatched when set true). */
  expectMimeMatchesExtension?: boolean;
  /** Optional follow-up media/thumbnail retrieval checks (reuses Agent 2 GET executor). */
  mediaRetrievalChecks?: MediaRetrievalCheck[];
  /** Optional follow-up browser preview verification (reuses Agent 1 BrowserTestingAgent). */
  browserPreviewCheck?: BrowserPreviewCheck;
  /** Optional per-test timeout override in ms. */
  timeoutMs?: number;
  /** Optional per-test max response bytes cap. */
  maxResponseBytes?: number;
  /** Skip this test without executing requests (reported as SKIPPED, never PASS). */
  skip?: boolean;
  /** Optional skip reason. */
  skipReason?: string;
}

export interface UploadRunnerLimits {
  requestTimeoutMs?: number;
  maxRequestTimeoutMs?: number;
  maxFileSizeBytes?: number;
  maxTotalUploadBytesPerTest?: number;
  maxFilesPerTest?: number;
  maxResponseBytes?: number;
  maxRequestsPerRun?: number;
  maxRedirects?: number;
  maxTestCases?: number;
}

export interface ResolvedUploadRunnerLimits {
  requestTimeoutMs: number;
  maxRequestTimeoutMs: number;
  maxFileSizeBytes: number;
  maxTotalUploadBytesPerTest: number;
  maxFilesPerTest: number;
  maxResponseBytes: number;
  maxRequestsPerRun: number;
  maxRedirects: number;
  maxTestCases: number;
}

export interface UploadRunnerOptions {
  /** Allow loopback targets ONLY for controlled local test fixtures. Default: false. */
  allowLoopbackForLocalTesting?: boolean;
  /** Skip DNS lookup ONLY for offline unit tests. Default: false. */
  skipDnsLookup?: boolean;
  /** Optional custom root directory for isolated per-run temporary files (defaults to os.tmpdir()). */
  tempRootDir?: string;
  /** Run Agent 1 browser preview checks headless (default: true). */
  browserHeadless?: boolean;
  /** Custom User-Agent identifying authorized upload test traffic. */
  userAgent?: string;
}

export interface UploadRunHooks {
  onTestStarted?: (testId: string) => void;
  onTestCompleted?: (result: UploadTestCaseResult) => void;
}

export interface UploadTestRunInput {
  targetUrl: string;
  serviceName?: string;
  authorization: TargetAuthorization;
  defaultHeaders?: Record<string, string>;
  testCases: UploadTestCaseDefinition[];
  limits?: UploadRunnerLimits;
  options?: UploadRunnerOptions;
  runId?: string;
  hooks?: UploadRunHooks;
}

export interface UploadedFileMetadata {
  fieldName: string;
  /** Strictly sanitized filename (traversal sequences stripped). */
  sanitizedFilename: string;
  declaredContentType: string;
  sizeBytes: number;
  extension: string;
  detectedFormat: string;
  mimeMatchesExtension: boolean;
}

export interface UploadEvidenceRef {
  kind: "media-retrieval" | "browser-preview" | "browser-screenshot";
  label: string;
  reference: string;
  status: ApiTestStatus;
}

export interface UploadTestCaseResult {
  id: string;
  name: string;
  description: string;
  category: UploadTestCategory;
  endpoint: string;
  method: UploadHttpMethod;
  expectedStatus: number[];
  actualStatus: number | null;
  status: ApiTestStatus;
  durationMs: number;
  startedAt: string;
  completedAt: string;
  files: UploadedFileMetadata[];
  expectedBehavior: string;
  actualBehavior: string;
  assertions: ApiAssertionResult[];
  evidence: UploadEvidenceRef[];
  responseMeta: {
    finalUrl?: string;
    contentType?: string;
    bytesRead: number;
    redirectsFollowed: number;
    sanitizedHeaders: Record<string, string>;
  };
  failureExplanation?: string;
  recommendation?: string;
  error?: ApiSerializedError;
}

export interface UploadTestRunResult {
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
  tests: UploadTestCaseResult[];
  tempCleanup: {
    tempDirCreated: boolean;
    tempDirRemoved: boolean;
  };
  runError?: ApiSerializedError;
}

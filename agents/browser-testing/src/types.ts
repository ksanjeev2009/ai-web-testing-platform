/**
 * Shared contract types for the AI Web App Testing Platform
 * and specific types for Agent 1 (AI Browser Testing Agent).
 *
 * Agents 2-10, the master orchestrator, API, and dashboard can
 * adopt `AgentDescriptor` and `SpecialistAgent` directly.
 */

export type TestStatus = "PASS" | "FAIL" | "ERROR";
export type OverallStatus = "PASS" | "FAIL" | "ERROR";

export type AgentErrorCode =
  | "AUTHORIZATION_REQUIRED"
  | "INVALID_URL"
  | "TARGET_BLOCKED"
  | "REDIRECT_BLOCKED"
  | "DNS_RESOLUTION_FAILED"
  | "BROWSER_LAUNCH_FAILED"
  | "NAVIGATION_TIMEOUT"
  | "NAVIGATION_FAILED"
  | "TEST_TIMEOUT"
  | "ACTION_FAILED"
  | "REQUEST_LIMIT_EXCEEDED"
  | "INVALID_TEST_CONFIG"
  | "UNEXPECTED_ERROR";

export interface AgentDescriptor {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly slot: number;
  readonly description: string;
  readonly capabilities: readonly string[];
}

export interface SpecialistAgent<TInput, TOutput> {
  readonly descriptor: AgentDescriptor;
  run(input: TInput): Promise<TOutput>;
}

/**
 * Structured error used across Agent 1 without leaking sensitive details.
 */
export class BrowserAgentError extends Error {
  readonly code: AgentErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, string | number | boolean | null>;

  constructor(
    code: AgentErrorCode,
    message: string,
    options?: {
      retryable?: boolean;
      details?: Record<string, string | number | boolean | null>;
      cause?: unknown;
    }
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = "BrowserAgentError";
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.details = options?.details;
  }
}

export interface SerializedAgentError {
  code: AgentErrorCode;
  message: string;
  retryable: boolean;
  stack?: string;
  details?: Record<string, string | number | boolean | null>;
}

export interface TargetAuthorization {
  /** Must be explicitly true to confirm ownership or testing permission. */
  confirmed: boolean;
  /** Optional description of authorization source (e.g., "owner", "staging-qa"). */
  scopeNote?: string;
  /** Optional allowlist of exact hostnames (e.g. ["app.example.com"]). */
  allowedHosts?: string[];
  /** Optional allowlist of exact origins (e.g. ["https://app.example.com"]). */
  allowedOrigins?: string[];
}

export interface RunnerLimits {
  /** Default per-test execution timeout in ms. */
  testTimeoutMs?: number;
  /** Hard upper bound for any single test timeout in ms. */
  maxTestTimeoutMs?: number;
  /** Default navigation timeout in ms. */
  navigationTimeoutMs?: number;
  /** Action/locator wait timeout in ms. */
  actionTimeoutMs?: number;
  /** Maximum HTTP requests permitted per test case. */
  maxRequestsPerTest?: number;
  /** Maximum links checked by a `noBrokenLinks` assertion. */
  maxLinksToCheck?: number;
  /** Maximum redirects allowed per navigation chain. */
  maxRedirects?: number;
  /** Maximum screenshots saved per test run. */
  maxScreenshotsPerRun?: number;
  /** Maximum console errors captured per test case. */
  maxConsoleEntriesPerTest?: number;
  /** Maximum characters stored per untrusted page text/log snippet. */
  maxTextSnippetLength?: number;
}

export interface ResolvedRunnerLimits {
  testTimeoutMs: number;
  maxTestTimeoutMs: number;
  navigationTimeoutMs: number;
  actionTimeoutMs: number;
  maxRequestsPerTest: number;
  maxLinksToCheck: number;
  maxRedirects: number;
  maxScreenshotsPerRun: number;
  maxConsoleEntriesPerTest: number;
  maxTextSnippetLength: number;
}

export interface BrowserOptions {
  /** Run browser headless (default: true). */
  headless?: boolean;
  /** Installed browser channel (default: "chrome" when available, else undefined). */
  channel?: "chrome" | "msedge" | "chromium";
  /** Explicit browser binary path override. */
  executablePath?: string;
  /** Viewport size (default: 1280x720). */
  viewport?: { width: number; height: number };
  /** Custom User-Agent identifier for transparency. */
  userAgent?: string;
  /** Allow TLS errors (default: false; avoid enabling outside controlled local tests). */
  ignoreHTTPSErrors?: boolean;
  /** Directory to store failure screenshots (default: "./artifacts"). */
  artifactsDir?: string;
  /** Save screenshots for passing tests too (default: false). */
  captureScreenshotsOnPass?: boolean;
  /** Allow loopback hosts (127.0.0.1 / [::1]) ONLY for explicit local test fixtures. Default: false. */
  allowLoopbackForLocalTesting?: boolean;
  /** Allow DNS lookup bypass ONLY when testing mocked/offline targets. Default: false. */
  skipDnsLookup?: boolean;
  /**
   * Optional allowlist for cross-origin sub-resources (fonts, CDNs, scripts).
   * If omitted, sub-resources are still validated against SSRF/private-network rules
   * while document navigations remain restricted to `allowedOrigins` (or target origin).
   */
  allowCrossOriginSubresources?: boolean;
}

export type TestAction =
  | { type: "navigate"; pathOrUrl: string }
  | { type: "click"; selector: string; description?: string }
  | { type: "fill"; selector: string; value: string; description?: string }
  | { type: "select"; selector: string; value: string; description?: string }
  | { type: "press"; selector: string; key: string; description?: string }
  | { type: "waitForSelector"; selector: string; state?: "visible" | "attached" | "hidden" }
  | { type: "hover"; selector: string; description?: string };

export type TestAssertion =
  | { type: "httpStatus"; equals?: number; min?: number; max?: number; description?: string }
  | { type: "urlContains"; value: string; description?: string }
  | { type: "urlEquals"; value: string; description?: string }
  | { type: "titleContains"; value: string; description?: string }
  | { type: "titleEquals"; value: string; description?: string }
  | { type: "elementVisible"; selector: string; description?: string }
  | { type: "elementExists"; selector: string; description?: string }
  | { type: "elementHidden"; selector: string; description?: string }
  | { type: "elementTextContains"; selector: string; value: string; description?: string }
  | { type: "elementTextEquals"; selector: string; value: string; description?: string }
  | { type: "elementCountAtLeast"; selector: string; count: number; description?: string }
  | { type: "elementCountEquals"; selector: string; count: number; description?: string }
  | { type: "elementEnabled"; selector: string; description?: string }
  | { type: "elementDisabled"; selector: string; description?: string }
  | {
      type: "elementHasAttribute";
      selector: string;
      attribute: string;
      valueContains?: string;
      description?: string;
    }
  | { type: "noConsoleErrors"; description?: string }
  | { type: "noBrokenLinks"; selector?: string; maxLinks?: number; description?: string }
  | { type: "formPresent"; formSelector?: string; requireSubmitButton?: boolean; description?: string };

export interface TestCaseDefinition {
  id: string;
  name: string;
  description: string;
  /** Optional relative path (e.g. "/about") or full authorized URL. Defaults to targetUrl. */
  pathOrUrl?: string;
  /** Optional test-specific timeout in ms (capped by limits.maxTestTimeoutMs). */
  timeoutMs?: number;
  /** Optional ordered declarative actions executed after initial page load. */
  actions?: TestAction[];
  /** Explicit assertions determining PASS/FAIL. At least one assertion is required. */
  assertions: TestAssertion[];
}

export interface BrowserTestRunInput {
  /** Target website URL (must be http:// or https:// and authorized). */
  targetUrl: string;
  /** Explicit confirmation that the user owns or has permission to test the target. */
  authorization: TargetAuthorization;
  /** Optional custom test cases. When omitted, a safe default smoke suite runs. */
  testCases?: TestCaseDefinition[];
  /** Timeout and resource limits. */
  limits?: RunnerLimits;
  /** Browser launch and safety options. */
  browser?: BrowserOptions;
  /** Optional caller-supplied run ID (UUID generated when omitted). */
  runId?: string;
  /** Enable optional AI explanations for failed/errored tests (default: false unless provider enabled). */
  enableAiAnalysis?: boolean;
  /** Optional lifecycle observer hook (useful for dashboards, streaming, and cleanup tests). */
  hooks?: BrowserRunHooks;
}

export interface BrowserRunHooks {
  onBrowserLaunched?: () => void;
  onBrowserClosed?: () => void;
  onContextOpened?: (testId: string) => void;
  onContextClosed?: (testId: string) => void;
  onTestCompleted?: (result: TestCaseResult) => void;
}

export interface AssertionResult {
  type: TestAssertion["type"];
  description: string;
  status: TestStatus;
  expected: string;
  actual: string;
  errorSummary?: string;
}

export interface ConsoleErrorEntry {
  level: "error" | "pageerror" | "warning";
  text: string;
  sourceUrl?: string;
  timestamp: string;
}

export interface NetworkEventSummary {
  url: string;
  method: string;
  resourceType: string;
  status?: number;
  outcome: "failed" | "http_error" | "blocked_security" | "blocked_limit";
  reason: string;
}

export interface ScreenshotReference {
  relativePath: string;
  bytes: number;
  reason: "failure" | "error" | "pass";
  capturedAt: string;
}

export interface DiagnosticInfo {
  finalUrl?: string;
  pageTitle?: string;
  httpStatus?: number | null;
  requestsSent: number;
  redirectsFollowed: number;
  blockedRequests: number;
  consoleErrors: ConsoleErrorEntry[];
  networkIssues: NetworkEventSummary[];
  screenshots: ScreenshotReference[];
}

export interface AiFailureAnalysis {
  provider: string;
  model: string;
  /** Always true — AI output is advisory only and never changes PASS/FAIL/ERROR. */
  readonly advisoryOnly: true;
  summary: string;
  likelyCauses: string[];
  suggestedChecks: string[];
  generatedAt: string;
}

export interface TestCaseResult {
  id: string;
  name: string;
  description: string;
  targetUrl: string;
  status: TestStatus;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  expectedBehavior?: string;
  actualBehavior?: string;
  assertions: AssertionResult[];
  error?: SerializedAgentError;
  diagnostics: DiagnosticInfo;
  aiAnalysis?: AiFailureAnalysis;
}

export interface BrowserTestRunResult {
  runId: string;
  agent: AgentDescriptor;
  targetUrl: string;
  authorizationScope?: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: OverallStatus;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  errorTests: number;
  aiAnalysisEnabled: boolean;
  tests: TestCaseResult[];
  runError?: SerializedAgentError;
  /** Metadata about cleanup so callers/orchestrators can verify resource teardown. */
  cleanup: {
    browserLaunched: boolean;
    browserClosed: boolean;
    contextsOpened: number;
    contextsClosed: number;
  };
}

export interface AiAnalysisContext {
  testId: string;
  testName: string;
  testDescription: string;
  status: Exclude<TestStatus, "PASS">;
  sanitizedTargetUrl: string;
  errorSummary: string;
  failedAssertions: Array<{
    type: string;
    expected: string;
    actual: string;
    errorSummary?: string;
  }>;
  consoleErrors: string[];
  networkIssues: string[];
}

export interface FailureAnalysisProvider {
  readonly name: string;
  readonly model: string;
  readonly enabled: boolean;
  analyzeFailure(context: AiAnalysisContext): Promise<AiFailureAnalysis | null>;
}

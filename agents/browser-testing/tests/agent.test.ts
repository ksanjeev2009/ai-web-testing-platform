/**
 * Comprehensive automated tests for Agent 1 (AI Browser Testing Agent).
 * Uses Node's built-in test runner (`node:test` + `node:assert/strict`).
 *
 * Covers all required acceptance criteria:
 *  1. Successful page navigation
 *  2. Passing assertions (text, visibility, button click, form submit, navigation, links)
 *  3. Deliberately failing assertion reported accurately as FAIL + screenshot captured
 *  4. Navigation timeout handled gracefully as ERROR without crashing subsequent tests
 *  5. Missing element detected and explained clearly
 *  6. Structured result schema generated for every run
 *  7. Browser and context resources cleaned up after execution (including failures/timeouts)
 *  8. URL validation rejecting prohibited targets (schemes, private/loopback/metadata IPs, creds, missing auth)
 *  9. Redirect SSRF protection (metadata redirect + disallowed external origin redirect)
 * 10. Secret redaction in URLs, console errors, and logs
 * 11. Optional AI failure analysis cannot override deterministic status and failures don't crash the run
 * 12. Broken link & console error detection
 */

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  BrowserAgentError,
  BrowserTestingAgent,
  formatRunResultJson,
  formatRunResultSummary,
  redactSecrets,
  sanitizeUrl,
  validateTargetUrl,
  type AiAnalysisContext,
  type AiFailureAnalysis,
  type FailureAnalysisProvider,
} from "../src/index.js";
import { startDemoServer, type DemoServerHandle } from "./fixture/demo-server.js";

let demo: DemoServerHandle;
let tempArtifactsDir: string;

before(async () => {
  demo = await startDemoServer();
  tempArtifactsDir = await fs.mkdtemp(path.join(os.tmpdir(), "agent1-browser-tests-"));
});

after(async () => {
  await demo.close();
  await fs.rm(tempArtifactsDir, { recursive: true, force: true });
});

function localAuth(scopeNote = "unit-test-local-fixture") {
  return { confirmed: true, scopeNote };
}

test("URL validator rejects unsupported schemes, creds, metadata, private, and loopback targets by default", async () => {
  const prohibitedUrls = [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,<h1>Hi</h1>",
    "ftp://example.com/resource",
    "http://user:pass@example.com/",
    "http://localhost:3000/",
    "http://sub.localhost/",
    "http://127.0.0.1:8080/",
    "http://127.0.0.2/",
    "http://0.0.0.0/",
    "http://10.0.0.1/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://[::1]:3000/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fd00:ec2::254]/",
    "http://app.internal/",
    "http://printer.local/",
  ];

  for (const url of prohibitedUrls) {
    await assert.rejects(
      () =>
        validateTargetUrl(url, {
          authorization: { confirmed: true },
          skipDnsLookup: true,
        }),
      (err: unknown) => err instanceof BrowserAgentError,
      `Expected URL to be rejected: ${url}`
    );
  }

  // Missing explicit authorization confirmation must be rejected.
  await assert.rejects(
    () =>
      validateTargetUrl("https://example.com", {
        authorization: { confirmed: false },
        skipDnsLookup: true,
      }),
    (err: unknown) =>
      err instanceof BrowserAgentError && err.code === "AUTHORIZATION_REQUIRED"
  );

  // Even when loopback opt-in is enabled for local tests, metadata and RFC1918 stay blocked.
  await assert.rejects(
    () =>
      validateTargetUrl("http://169.254.169.254/latest/meta-data/", {
        authorization: { confirmed: true },
        allowLoopbackForLocalTesting: true,
        skipDnsLookup: true,
      }),
    (err: unknown) => err instanceof BrowserAgentError && err.code === "TARGET_BLOCKED"
  );
  await assert.rejects(
    () =>
      validateTargetUrl("http://10.0.0.5/", {
        authorization: { confirmed: true },
        allowLoopbackForLocalTesting: true,
        skipDnsLookup: true,
      }),
    (err: unknown) => err instanceof BrowserAgentError && err.code === "TARGET_BLOCKED"
  );
});

test("Agent rejects unauthorized run early without launching browser", async () => {
  let launched = false;
  const agent = new BrowserTestingAgent();
  const result = await agent.run({
    targetUrl: demo.baseUrl,
    authorization: { confirmed: false },
    browser: { allowLoopbackForLocalTesting: true, artifactsDir: tempArtifactsDir },
    hooks: { onBrowserLaunched: () => { launched = true; } },
  });

  assert.equal(launched, false);
  assert.equal(result.overallStatus, "ERROR");
  assert.equal(result.runError?.code, "AUTHORIZATION_REQUIRED");
  assert.equal(result.totalTests, 0);
  assert.equal(result.cleanup.browserLaunched, false);
});

test("Agent executes passing navigation, interaction, form, and link checks with full cleanup", async () => {
  let browserLaunched = 0;
  let browserClosed = 0;
  let contextsOpened = 0;
  let contextsClosed = 0;

  const agent = new BrowserTestingAgent();
  const result = await agent.run({
    targetUrl: demo.baseUrl,
    authorization: localAuth(),
    browser: {
      headless: true,
      allowLoopbackForLocalTesting: true,
      artifactsDir: tempArtifactsDir,
    },
    hooks: {
      onBrowserLaunched: () => { browserLaunched += 1; },
      onBrowserClosed: () => { browserClosed += 1; },
      onContextOpened: () => { contextsOpened += 1; },
      onContextClosed: () => { contextsClosed += 1; },
    },
    testCases: [
      {
        id: "home-load-and-button",
        name: "Home page loads and button updates status",
        description: "Checks initial heading, HTTP 200, no console errors, and button click state change.",
        actions: [
          { type: "click", selector: "#action-btn" },
        ],
        assertions: [
          { type: "httpStatus", equals: 200 },
          { type: "titleContains", value: "Demo App — Home" },
          { type: "elementVisible", selector: "#hero-title" },
          { type: "elementTextEquals", selector: "#action-status", value: "Check Completed" },
          { type: "noConsoleErrors" },
          { type: "noBrokenLinks", maxLinks: 5 },
        ],
      },
      {
        id: "navigate-to-about",
        name: "Navigation link opens About page",
        description: "Clicks the About nav link and asserts destination URL and heading.",
        actions: [
          { type: "click", selector: "#nav-about" },
          { type: "waitForSelector", selector: "h1" },
        ],
        assertions: [
          { type: "urlContains", value: "/about" },
          { type: "elementTextContains", selector: "h1", value: "About Demo App" },
        ],
      },
      {
        id: "contact-form-submit",
        name: "Contact form validates and submits",
        description: "Verifies form inputs/button exist and submits a test message.",
        pathOrUrl: "/form",
        actions: [
          { type: "fill", selector: "#email", value: "qa@example.com" },
          { type: "fill", selector: "#message", value: "Hello from Agent 1" },
          { type: "click", selector: "#submit-btn" },
        ],
        assertions: [
          { type: "formPresent", formSelector: "#contact-form", requireSubmitButton: true },
          { type: "elementVisible", selector: "#form-result" },
          { type: "elementTextContains", selector: "#form-result", value: "Thanks, qa@example.com" },
        ],
      },
      {
        id: "safe-same-origin-redirect",
        name: "Same-origin redirect succeeds",
        description: "Follows an authorized same-origin 302 redirect to /about.",
        pathOrUrl: "/redirect-to-about",
        assertions: [
          { type: "httpStatus", equals: 200 },
          { type: "urlContains", value: "/about" },
        ],
      },
    ],
  });

  // Overall structured result checks
  assert.ok(result.runId.length > 0);
  assert.equal(result.targetUrl, `${demo.baseUrl}/`);
  assert.equal(result.overallStatus, "PASS");
  assert.equal(result.totalTests, 4);
  assert.equal(result.passedTests, 4);
  assert.equal(result.failedTests, 0);
  assert.equal(result.errorTests, 0);
  assert.ok(Date.parse(result.completedAt) >= Date.parse(result.startedAt));

  // Verify cleanup happened strictly once per resource
  assert.equal(browserLaunched, 1);
  assert.equal(browserClosed, 1);
  assert.equal(contextsOpened, 4);
  assert.equal(contextsClosed, 4);
  assert.equal(result.cleanup.browserClosed, true);
  assert.equal(result.cleanup.contextsClosed, 4);

  // Formatters produce valid JSON and readable Markdown
  const json = JSON.parse(formatRunResultJson(result)) as { overallStatus: string };
  assert.equal(json.overallStatus, "PASS");
  const summary = formatRunResultSummary(result);
  assert.match(summary, /Overall Status:\*\* \*\*PASS\*\*/);
});

test("Agent reports deliberate failure, missing element, broken link, console error redaction, and timeout without crashing", async () => {
  const agent = new BrowserTestingAgent();
  const result = await agent.run({
    targetUrl: demo.baseUrl,
    authorization: localAuth(),
    limits: {
      navigationTimeoutMs: 1500,
      testTimeoutMs: 6000,
    },
    browser: {
      headless: true,
      allowLoopbackForLocalTesting: true,
      artifactsDir: tempArtifactsDir,
    },
    testCases: [
      {
        id: "deliberate-fail",
        name: "Deliberate failing assertion",
        description: "Expects a wrong title so failure reporting and screenshot capture are verified.",
        assertions: [
          { type: "titleEquals", value: "Definitely Wrong Title" },
        ],
      },
      {
        id: "missing-element",
        name: "Missing element detection",
        description: "Checks a selector that does not exist on the home page.",
        assertions: [
          { type: "elementVisible", selector: "#non-existent-widget" },
        ],
      },
      {
        id: "broken-link-check",
        name: "Broken link detection",
        description: "Detects 404 link on the broken-links fixture page.",
        pathOrUrl: "/broken-links",
        assertions: [
          { type: "noBrokenLinks", maxLinks: 5 },
        ],
      },
      {
        id: "console-error-redaction",
        name: "Console error detected and secrets redacted",
        description: "Detects console error and strips Bearer token from report.",
        pathOrUrl: "/console-error",
        assertions: [
          { type: "noConsoleErrors" },
        ],
      },
      {
        id: "navigation-timeout",
        name: "Slow route triggers timeout safely",
        description: "Verifies slow response times out as ERROR without crashing later tests.",
        pathOrUrl: "/slow?ms=4000",
        assertions: [
          { type: "httpStatus", equals: 200 },
        ],
      },
      {
        id: "recovery-after-timeout",
        name: "Subsequent test still passes after prior failures and timeout",
        description: "Confirms fault isolation across test cases.",
        pathOrUrl: "/about",
        assertions: [
          { type: "httpStatus", equals: 200 },
          { type: "elementTextContains", selector: "h1", value: "About Demo App" },
        ],
      },
    ],
  });

  assert.equal(result.totalTests, 6);
  assert.equal(result.overallStatus, "ERROR");
  assert.equal(result.cleanup.browserClosed, true);
  assert.equal(result.cleanup.contextsOpened, 6);
  assert.equal(result.cleanup.contextsClosed, 6);

  const byId = new Map(result.tests.map((t) => [t.id, t]));

  // Deliberate failure + screenshot captured
  const deliberate = byId.get("deliberate-fail")!;
  assert.equal(deliberate.status, "FAIL");
  assert.equal(deliberate.expectedBehavior, "Definitely Wrong Title");
  assert.match(deliberate.actualBehavior ?? "", /Demo App — Home/);
  assert.ok(deliberate.diagnostics.screenshots.length >= 1, "Expected failure screenshot");

  // Missing element clearly explained
  const missing = byId.get("missing-element")!;
  assert.equal(missing.status, "FAIL");
  assert.match(missing.assertions[0]?.errorSummary ?? "", /Missing element/);
  assert.match(missing.assertions[0]?.errorSummary ?? "", /#non-existent-widget/);

  // Broken link detected
  const brokenLinks = byId.get("broken-link-check")!;
  assert.equal(brokenLinks.status, "FAIL");
  assert.match(brokenLinks.assertions[0]?.actual ?? "", /\/does-not-exist/);

  // Console error detected AND token redacted
  const consoleErr = byId.get("console-error-redaction")!;
  assert.equal(consoleErr.status, "FAIL");
  const serializedConsole = JSON.stringify(consoleErr);
  assert.ok(!serializedConsole.includes("superSecretToken12345"), "Secret token leaked into result!");
  assert.match(serializedConsole, /REDACTED/);

  // Timeout handled as ERROR cleanly
  const timedOut = byId.get("navigation-timeout")!;
  assert.equal(timedOut.status, "ERROR");
  assert.equal(timedOut.error?.code, "NAVIGATION_TIMEOUT");

  // Subsequent test still executed and passed
  const recovered = byId.get("recovery-after-timeout")!;
  assert.equal(recovered.status, "PASS");
});

test("Agent blocks redirects to cloud metadata and unauthorized external origins", async () => {
  const agent = new BrowserTestingAgent();
  const result = await agent.run({
    targetUrl: demo.baseUrl,
    authorization: localAuth(),
    browser: {
      headless: true,
      allowLoopbackForLocalTesting: true,
      artifactsDir: tempArtifactsDir,
    },
    testCases: [
      {
        id: "block-metadata-redirect",
        name: "Block 302 redirect to metadata IP",
        description: "Ensures server-side redirect to 169.254.169.254 is blocked.",
        pathOrUrl: "/redirect-to-metadata",
        assertions: [{ type: "httpStatus", equals: 200 }],
      },
      {
        id: "block-chained-metadata-redirect",
        name: "Block chained 302 redirect to metadata IP",
        description: "Ensures multi-hop redirect (/redirect-chain-to-metadata -> /redirect-to-metadata -> metadata) is blocked.",
        pathOrUrl: "/redirect-chain-to-metadata",
        assertions: [{ type: "httpStatus", equals: 200 }],
      },
      {
        id: "block-external-redirect",
        name: "Block 302 redirect to disallowed external origin",
        description: "Ensures server-side redirect to example.com is blocked.",
        pathOrUrl: "/redirect-external",
        assertions: [{ type: "httpStatus", equals: 200 }],
      },
    ],
  });

  const metadataTest = result.tests.find((t) => t.id === "block-metadata-redirect")!;
  assert.equal(metadataTest.status, "ERROR");
  assert.equal(metadataTest.error?.code, "TARGET_BLOCKED");
  assert.ok(metadataTest.diagnostics.blockedRequests >= 1);

  const chainedTest = result.tests.find((t) => t.id === "block-chained-metadata-redirect")!;
  assert.equal(chainedTest.status, "ERROR");
  assert.equal(chainedTest.error?.code, "TARGET_BLOCKED");
  assert.ok(chainedTest.diagnostics.blockedRequests >= 1);

  const externalTest = result.tests.find((t) => t.id === "block-external-redirect")!;
  assert.equal(externalTest.status, "ERROR");
  assert.equal(externalTest.error?.code, "REDIRECT_BLOCKED");
  assert.ok(externalTest.diagnostics.blockedRequests >= 1);

  assert.equal(result.cleanup.browserClosed, true);
  assert.equal(result.cleanup.contextsClosed, 3);
});

test("Optional AI analyzer is strictly advisory and failures never crash or override results", async () => {
  const stubProvider: FailureAnalysisProvider = {
    name: "stub-ai",
    model: "stub-v1",
    enabled: true,
    async analyzeFailure(_ctx: AiAnalysisContext): Promise<AiFailureAnalysis> {
      return {
        provider: "stub-ai",
        model: "stub-v1",
        advisoryOnly: true,
        summary: "Title mismatch detected (even if an LLM speculated it might be acceptable).",
        likelyCauses: ["Wrong expected title configured"],
        suggestedChecks: ["Verify document <title>"],
        generatedAt: new Date().toISOString(),
      };
    },
  };

  const agent = new BrowserTestingAgent({ aiProvider: stubProvider });
  const result = await agent.run({
    targetUrl: demo.baseUrl,
    authorization: localAuth(),
    enableAiAnalysis: true,
    browser: {
      headless: true,
      allowLoopbackForLocalTesting: true,
      artifactsDir: tempArtifactsDir,
    },
    testCases: [
      {
        id: "ai-advisory-check",
        name: "AI explanation attached without changing FAIL status",
        description: "Ensures FAIL status remains immutable.",
        assertions: [{ type: "titleEquals", value: "Wrong Title" }],
      },
    ],
  });

  const testResult = result.tests[0]!;
  assert.equal(testResult.status, "FAIL");
  assert.equal(testResult.aiAnalysis?.advisoryOnly, true);
  assert.equal(testResult.aiAnalysis?.provider, "stub-ai");

  // Throwing AI provider must not crash the test run.
  const throwingProvider: FailureAnalysisProvider = {
    name: "broken-ai",
    model: "broken-v1",
    enabled: true,
    async analyzeFailure() {
      throw new Error("Simulated AI API outage");
    },
  };
  const resilientAgent = new BrowserTestingAgent({ aiProvider: throwingProvider });
  const resilientResult = await resilientAgent.run({
    targetUrl: demo.baseUrl,
    authorization: localAuth(),
    enableAiAnalysis: true,
    browser: {
      headless: true,
      allowLoopbackForLocalTesting: true,
      artifactsDir: tempArtifactsDir,
    },
    testCases: [
      {
        id: "ai-outage-resilience",
        name: "Run survives AI outage",
        description: "Confirms FAIL result stays intact when AI provider throws.",
        assertions: [{ type: "titleEquals", value: "Wrong Title" }],
      },
    ],
  });
  assert.equal(resilientResult.tests[0]?.status, "FAIL");
  assert.equal(resilientResult.tests[0]?.aiAnalysis, undefined);
});

test("Secret redaction strips tokens, API keys, JWTs, cookies, and sensitive query params", () => {
  const sample =
    "Bearer abc123SECRET token=inlineTok987 api_key=sk_test_1234567890abcdef123456 Cookie: sid=xyz " +
    "AIzaSyDummyKeyValue12345678901234567890 ghp_1234567890abcdefghij123456 " +
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
  const redacted = redactSecrets(sample);
  assert.ok(!redacted.includes("abc123SECRET"));
  assert.ok(!redacted.includes("inlineTok987"));
  assert.ok(!redacted.includes("sk_test_1234567890abcdef123456"));
  assert.ok(!redacted.includes("sid=xyz"));
  assert.ok(!redacted.includes("AIzaSyDummyKeyValue12345678901234567890"));
  assert.ok(!redacted.includes("ghp_1234567890abcdefghij123456"));
  assert.ok(!redacted.includes("dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"));

  const cleanUrl = sanitizeUrl("https://example.com/callback?token=secret123&page=1&api_key=abc#access_token=xyz");
  assert.ok(!cleanUrl.includes("secret123"));
  assert.ok(!cleanUrl.includes("api_key=abc"));
  assert.ok(!cleanUrl.includes("access_token=xyz"));
  assert.ok(cleanUrl.includes("page=1"));
});

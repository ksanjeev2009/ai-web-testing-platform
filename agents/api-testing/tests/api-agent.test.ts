/**
 * Comprehensive automated tests for Agent 2 (AI API & Backend Testing Agent).
 * Uses Node's built-in test runner (`node:test` + `node:assert/strict`).
 *
 * Covers all 10 required verification scenarios plus extra security & CLI checks.
 */

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { spawn } from "node:child_process";
import {
  ApiTestingAgent,
  formatApiResultJson,
  formatApiResultSummary,
  getJsonPath,
  sanitizeHeaders,
  validateApiTargetUrl,
  type ApiTestRunResult,
  type SpecialistAgent,
} from "../src/index.js";
import {
  FAKE_API_KEY,
  FAKE_BEARER,
  FAKE_COOKIE,
  startApiFixtureServer,
  type ApiFixtureHandle,
} from "./fixture/api-server.js";

let api: ApiFixtureHandle;

before(async () => {
  api = await startApiFixtureServer();
});

after(async () => {
  await api.close();
});

test("1 & 2. Successful GET, POST (JSON body), PUT, PATCH, and DELETE conform to shared SpecialistAgent contract", async () => {
  const agent: SpecialistAgent<any, ApiTestRunResult> = new ApiTestingAgent();
  assert.equal(agent.descriptor.slot, 2);
  assert.equal(agent.descriptor.id, "agent-02-api-testing");

  const result = await agent.run({
    targetUrl: api.baseUrl,
    serviceName: "demo-api",
    authorization: { confirmed: true, scopeNote: "unit-test-local-api" },
    defaultHeaders: {
      Authorization: `Bearer ${FAKE_BEARER}`,
    },
    options: { allowLoopbackForLocalTesting: true, allowDestructiveMethods: true },
    testCases: [
      {
        id: "get-health",
        name: "GET health returns ok",
        description: "Checks status, Content-Type, header, query param, and nested JSON assertions.",
        method: "GET",
        pathOrUrl: "/api/health",
        query: { tag: "smoke" },
        expectedStatus: 200,
        expectedContentType: "application/json",
        expectedHeaders: { "x-request-id": "req-health" },
        requiredJsonFields: ["status", "items.0.id"],
        jsonAssertions: [
          { type: "equals", path: "status", expected: "ok" },
          { type: "equals", path: "tag", expected: "smoke" },
          { type: "arrayMinLength", path: "items", min: 1 },
          { type: "arrayLength", path: "items", length: 1 },
        ],
      },
      {
        id: "post-create-item",
        name: "POST creates item with JSON body",
        description: "Sends JSON payload and validates 201 response and fields.",
        method: "POST",
        pathOrUrl: "/api/items",
        headers: { "X-Api-Key": FAKE_API_KEY },
        body: { name: "Widget", active: true },
        expectedStatus: [200, 201],
        expectedContentType: "application/json",
        requiredJsonFields: ["data.id", "data.name", "data.active"],
        jsonAssertions: [
          { type: "equals", path: "data.name", expected: "Widget" },
          { type: "typeIs", path: "data.active", expectedType: "boolean" },
          { type: "contains", path: "data.id", expected: "item-" },
          { type: "notExists", path: "data.secret" },
        ],
      },
      {
        id: "put-item",
        name: "PUT updates item",
        description: "Verifies PUT method support.",
        method: "PUT",
        pathOrUrl: "/api/items/101",
        body: { name: "Widget V2" },
        expectedStatus: 200,
        jsonAssertions: [{ type: "equals", path: "method", expected: "PUT" }],
      },
      {
        id: "patch-item",
        name: "PATCH updates item",
        description: "Verifies PATCH method support.",
        method: "PATCH",
        pathOrUrl: "/api/items/101",
        body: { active: false },
        expectedStatus: 200,
        jsonAssertions: [{ type: "equals", path: "method", expected: "PATCH" }],
      },
      {
        id: "delete-item",
        name: "DELETE removes item",
        description: "Verifies DELETE method support.",
        method: "DELETE",
        pathOrUrl: "/api/items/101",
        expectedStatus: 200,
        jsonAssertions: [{ type: "equals", path: "deleted", expected: true }],
      },
      {
        id: "safe-same-origin-redirect",
        name: "Same-origin redirect follows cleanly",
        description: "Follows authorized /api/redirect-health -> /api/health.",
        method: "GET",
        pathOrUrl: "/api/redirect-health",
        expectedStatus: 200,
        jsonAssertions: [{ type: "equals", path: "status", expected: "ok" }],
      },
    ],
  });

  // Verify shared typed output interface fields
  assert.ok(result.runId.length > 0);
  assert.equal(result.targetService, "demo-api");
  assert.equal(result.overallStatus, "PASS");
  assert.equal(result.totalTests, 6);
  assert.equal(result.passedTests, 6);
  assert.equal(result.failedTests, 0);
  assert.equal(result.errorTests, 0);
  assert.ok(Date.parse(result.completedAt) >= Date.parse(result.startedAt));
  assert.ok(result.durationMs >= 0);

  // Confirm sensitive headers/cookies/tokens NEVER appear in serialized output!
  const serialized = formatApiResultJson(result);
  assert.ok(!serialized.includes(FAKE_API_KEY), "API key leaked!");
  assert.ok(!serialized.includes(FAKE_BEARER), "Bearer token leaked!");
  assert.ok(!serialized.includes(FAKE_COOKIE), "Cookie leaked!");

  const healthMeta = result.tests[0]!.responseMeta.sanitizedHeaders;
  assert.equal(healthMeta["set-cookie"], "[REDACTED]");
  assert.equal(healthMeta["x-auth-token"], "[REDACTED]");

  const summary = formatApiResultSummary(result);
  assert.match(summary, /Overall Status:\*\* \*\*PASS\*\*/);
});

test("3, 4 & 5. Unexpected status, malformed JSON, and missing required field reported as FAIL", async () => {
  const agent = new ApiTestingAgent();
  const result = await agent.run({
    targetUrl: api.baseUrl,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true, allowDestructiveMethods: true },
    testCases: [
      {
        id: "unexpected-status",
        name: "Server 500 fails status assertion",
        description: "Expects 200 but receives 500.",
        method: "GET",
        pathOrUrl: "/api/server-error",
        expectedStatus: 200,
      },
      {
        id: "malformed-json",
        name: "Malformed JSON detected",
        description: "Expects valid JSON but receives broken syntax.",
        method: "GET",
        pathOrUrl: "/api/invalid-json",
        expectedStatus: 200,
        expectJson: true,
      },
      {
        id: "missing-required-field",
        name: "Missing required JSON field detected",
        description: "Checks missing data.email field.",
        method: "GET",
        pathOrUrl: "/api/missing-field",
        expectedStatus: 200,
        requiredJsonFields: ["data.id", "data.email"],
      },
      {
        id: "oversized-response",
        name: "Oversized response blocked safely",
        description: "Enforces maxResponseBytes cap.",
        method: "GET",
        pathOrUrl: "/api/oversized",
        expectedStatus: 200,
        maxResponseBytes: 1024,
      },
    ],
  });

  const byId = new Map(result.tests.map((t) => [t.id, t]));

  const statusFail = byId.get("unexpected-status")!;
  assert.equal(statusFail.status, "FAIL");
  assert.equal(statusFail.actualStatus, 500);
  assert.deepEqual(statusFail.expectedStatus, [200]);
  assert.match(statusFail.failureExplanation ?? "", /Expected HTTP 200/);

  const jsonFail = byId.get("malformed-json")!;
  assert.equal(jsonFail.status, "FAIL");
  assert.match(jsonFail.failureExplanation ?? "", /parse response body as JSON/i);

  const missingField = byId.get("missing-required-field")!;
  assert.equal(missingField.status, "FAIL");
  assert.match(missingField.failureExplanation ?? "", /data\.email/);

  const oversized = byId.get("oversized-response")!;
  assert.equal(oversized.status, "ERROR");
  assert.equal(oversized.error?.code, "RESPONSE_TOO_LARGE");
  assert.equal(oversized.error?.category, "execution");
});

test("6 & 7. Network failure and timeout reported as ERROR without crashing subsequent tests", async () => {
  // Reserve and immediately close a local port to trigger a guaranteed connection error.
  const closedServer = http.createServer();
  await new Promise<void>((resolve) => closedServer.listen(0, "127.0.0.1", () => resolve()));
  const closedPort = (closedServer.address() as AddressInfo).port;
  await new Promise<void>((resolve) => closedServer.close(() => resolve()));

  const agent = new ApiTestingAgent();

  // Network error test
  const netResult = await agent.run({
    targetUrl: `http://127.0.0.1:${closedPort}`,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true, allowDestructiveMethods: true },
    testCases: [
      {
        id: "unreachable-endpoint",
        name: "Closed port triggers network error safely",
        description: "Confirms connection refused becomes ERROR (network).",
        method: "GET",
        pathOrUrl: "/api/health",
        expectedStatus: 200,
      },
    ],
  });
  assert.equal(netResult.overallStatus, "ERROR");
  assert.equal(netResult.tests[0]?.status, "ERROR");
  assert.equal(netResult.tests[0]?.error?.category, "network");

  // Timeout test + recovery test in the same run
  const timeoutResult = await agent.run({
    targetUrl: api.baseUrl,
    authorization: { confirmed: true },
    limits: { requestTimeoutMs: 350 },
    options: { allowLoopbackForLocalTesting: true, allowDestructiveMethods: true },
    testCases: [
      {
        id: "slow-timeout",
        name: "Slow endpoint times out",
        description: "Verifies AbortController timeout handling.",
        method: "GET",
        pathOrUrl: "/api/slow?ms=3000",
        expectedStatus: 200,
      },
      {
        id: "after-timeout-recovery",
        name: "Subsequent test still passes",
        description: "Verifies fault isolation across tests.",
        method: "GET",
        pathOrUrl: "/api/health",
        expectedStatus: 200,
      },
    ],
  });

  const timedOut = timeoutResult.tests.find((t) => t.id === "slow-timeout")!;
  assert.equal(timedOut.status, "ERROR");
  assert.equal(timedOut.error?.code, "REQUEST_TIMEOUT");
  assert.equal(timedOut.error?.category, "timeout");

  const recovered = timeoutResult.tests.find((t) => t.id === "after-timeout-recovery")!;
  assert.equal(recovered.status, "PASS");
});

test("8. Prohibited URLs, missing authorization, disallowed methods, and SSRF redirects rejected", async () => {
  const agent = new ApiTestingAgent();

  // Direct metadata IP blocked before sending any request
  const metadata = await agent.run({
    targetUrl: "http://169.254.169.254/latest/meta-data/",
    authorization: { confirmed: true },
    testCases: [
      { id: "m", name: "m", description: "m", method: "GET", pathOrUrl: "/", expectedStatus: 200 },
    ],
  });
  assert.equal(metadata.overallStatus, "ERROR");
  assert.equal(metadata.runError?.code, "TARGET_BLOCKED");
  assert.equal(metadata.runError?.category, "security");
  assert.equal(metadata.requestsSent, 0);

  // Missing authorization rejected early
  const unauth = await agent.run({
    targetUrl: api.baseUrl,
    authorization: { confirmed: false },
    options: { allowLoopbackForLocalTesting: true, allowDestructiveMethods: true },
    testCases: [
      { id: "u", name: "u", description: "u", method: "GET", pathOrUrl: "/api/health", expectedStatus: 200 },
    ],
  });
  assert.equal(unauth.overallStatus, "ERROR");
  assert.equal(unauth.runError?.code, "AUTHORIZATION_REQUIRED");
  assert.equal(unauth.requestsSent, 0);

  // Prohibited loopback/private/scheme checks via validator
  for (const badUrl of [
    "http://localhost:3000/api",
    "http://127.0.0.1:8080/api",
    "http://10.0.0.5/api",
    "http://192.168.1.1/api",
    "http://[::ffff:127.0.0.1]/api",
    "file:///etc/passwd",
  ]) {
    await assert.rejects(() =>
      validateApiTargetUrl(badUrl, { authorization: { confirmed: true }, skipDnsLookup: true })
    );
  }

  // Redirects + disallowed HTTP method guard
  const guarded = await agent.run({
    targetUrl: api.baseUrl,
    authorization: { confirmed: true },
    permittedMethods: ["GET"],
    options: { allowLoopbackForLocalTesting: true, allowDestructiveMethods: true },
    testCases: [
      {
        id: "block-delete-method",
        name: "DELETE blocked by permittedMethods",
        description: "Ensures disallowed HTTP methods are rejected.",
        method: "DELETE",
        pathOrUrl: "/api/items/101",
        expectedStatus: 200,
      },
      {
        id: "redirect-metadata",
        name: "Block 302 to metadata IP",
        description: "Blocks SSRF redirect to 169.254.169.254.",
        method: "GET",
        pathOrUrl: "/api/redirect-metadata",
        expectedStatus: 200,
      },
      {
        id: "redirect-external",
        name: "Block 302 to external origin",
        description: "Blocks redirect outside authorized target origin.",
        method: "GET",
        pathOrUrl: "/api/redirect-external",
        expectedStatus: 200,
      },
    ],
  });

  const byId = new Map(guarded.tests.map((t) => [t.id, t]));
  assert.equal(byId.get("block-delete-method")?.error?.code, "METHOD_NOT_PERMITTED");
  assert.equal(byId.get("redirect-metadata")?.error?.code, "TARGET_BLOCKED");
  assert.equal(byId.get("redirect-external")?.error?.code, "REDIRECT_BLOCKED");
  assert.ok(guarded.blockedRequests >= 2);
});

test("9 & 10. Sensitive headers redacted and prototype-pollution JSON paths blocked", () => {
  const sanitized = sanitizeHeaders({
    Authorization: `Bearer ${FAKE_BEARER}`,
    "X-API-Key": FAKE_API_KEY,
    Cookie: `sid=${FAKE_COOKIE}`,
    "Set-Cookie": `sid=${FAKE_COOKIE}; HttpOnly`,
    "X-Custom-Token": "abc",
    "Content-Type": "application/json",
  });

  assert.equal(sanitized.Authorization, "[REDACTED]");
  assert.equal(sanitized["X-API-Key"], "[REDACTED]");
  assert.equal(sanitized.Cookie, "[REDACTED]");
  assert.equal(sanitized["Set-Cookie"], "[REDACTED]");
  assert.equal(sanitized["X-Custom-Token"], "[REDACTED]");
  assert.equal(sanitized["Content-Type"], "application/json");

  assert.equal(getJsonPath({ a: { b: 1 } }, "__proto__.polluted").found, false);
  assert.equal(getJsonPath({ a: { b: 1 } }, "constructor.prototype").found, false);
});

test("Agent 2 CLI executes sample suite cleanly against local mock API", async () => {
  const run = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "agents/api-testing/src/cli.ts",
        "--url",
        api.baseUrl,
        "--authorized",
        "--allow-loopback",
        "--config",
        "agents/api-testing/examples/sample-api-suite.json",
        "--json",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });

  assert.equal(run.status, 0, run.stderr);
  const parsed = JSON.parse(run.stdout) as ApiTestRunResult;
  assert.equal(parsed.overallStatus, "PASS");
  assert.equal(parsed.totalTests, 2);
  assert.equal(parsed.passedTests, 2);
});

test("Task 2 extra checks: incorrect values, malformed configs, skipped tests, mixed outcomes, query redaction, headerEnvRefs, and DELETE safeguard", async () => {
  const agent = new ApiTestingAgent();

  // 1. Malformed test configurations rejected early without sending requests
  const emptySuite = await agent.run({
    targetUrl: api.baseUrl,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [],
  });
  assert.equal(emptySuite.overallStatus, "ERROR");
  assert.equal(emptySuite.runError?.code, "INVALID_TEST_CONFIG");
  assert.equal(emptySuite.requestsSent, 0);

  const dupIds = await agent.run({
    targetUrl: api.baseUrl,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [
      { id: "dup", name: "a", description: "a", method: "GET", pathOrUrl: "/api/health", expectedStatus: 200 },
      { id: "dup", name: "b", description: "b", method: "GET", pathOrUrl: "/api/health", expectedStatus: 200 },
    ],
  });
  assert.equal(dupIds.runError?.code, "INVALID_TEST_CONFIG");

  const badStatus = await agent.run({
    targetUrl: api.baseUrl,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [
      { id: "bad-code", name: "bad", description: "bad", method: "GET", pathOrUrl: "/api/health", expectedStatus: 999 },
    ],
  });
  assert.equal(badStatus.runError?.code, "INVALID_TEST_CONFIG");

  // 2. All-skipped run returns SKIPPED (never PASS) with 0 requests sent
  const allSkipped = await agent.run({
    targetUrl: api.baseUrl,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [
      {
        id: "skip-only",
        name: "Explicitly skipped",
        description: "Must not claim PASS.",
        method: "GET",
        pathOrUrl: "/api/health",
        expectedStatus: 200,
        skip: true,
        skipReason: "Disabled for smoke check",
      },
    ],
  });
  assert.equal(allSkipped.overallStatus, "SKIPPED");
  assert.equal(allSkipped.skippedTests, 1);
  assert.equal(allSkipped.passedTests, 0);
  assert.equal(allSkipped.requestsSent, 0);

  // 3. Mixed outcomes (PASS + FAIL incorrect value + SKIPPED + ERROR destructive DELETE safeguard + missing env ref)
  process.env.AGENT2_TEST_SECRET_TOKEN = "ENV_SECRET_SHOULD_NOT_LEAK_777";
  try {
    const mixed = await agent.run({
      targetUrl: api.baseUrl,
      authorization: { confirmed: true },
      options: { allowLoopbackForLocalTesting: true },
      testCases: [
        {
          id: "pass-with-query-and-env",
          name: "PASS with redacted query param and env secret header",
          description: "Ensures query token and env header secret never appear in report.",
          method: "GET",
          pathOrUrl: "/api/health",
          query: { token: "QUERY_SECRET_888", tag: "smoke" },
          headerEnvRefs: { Authorization: "AGENT2_TEST_SECRET_TOKEN" },
          expectedStatus: 200,
          jsonAssertions: [{ type: "equals", path: "tag", expected: "smoke" }],
        },
        {
          id: "fail-wrong-value",
          name: "Incorrect JSON value fails with recommendation",
          description: "Expects wrong status string.",
          method: "GET",
          pathOrUrl: "/api/health",
          expectedStatus: 200,
          jsonAssertions: [{ type: "equals", path: "status", expected: "degraded" }],
        },
        {
          id: "skipped-case",
          name: "Skipped test case",
          description: "Not executed.",
          method: "GET",
          pathOrUrl: "/api/health",
          expectedStatus: 200,
          skip: true,
        },
        {
          id: "delete-blocked",
          name: "DELETE blocked without explicit opt-in",
          description: "Protects against accidental destructive requests.",
          method: "DELETE",
          pathOrUrl: "/api/items/101",
          expectedStatus: 200,
        },
        {
          id: "missing-env-ref",
          name: "Missing env var fails safely",
          description: "Does not send undefined header value.",
          method: "GET",
          pathOrUrl: "/api/health",
          headerEnvRefs: { Authorization: "DEFINITELY_UNSET_AGENT2_VAR" },
          expectedStatus: 200,
        },
      ],
    });

    assert.equal(mixed.totalTests, 5);
    assert.equal(mixed.passedTests, 1);
    assert.equal(mixed.failedTests, 1);
    assert.equal(mixed.skippedTests, 1);
    assert.equal(mixed.errorTests, 2);
    assert.equal(mixed.overallStatus, "ERROR");

    const serialized = JSON.stringify(mixed);
    assert.ok(!serialized.includes("QUERY_SECRET_888"), "Query token leaked!");
    assert.ok(!serialized.includes("ENV_SECRET_SHOULD_NOT_LEAK_777"), "Env secret leaked!");

    const byId = new Map(mixed.tests.map((t) => [t.id, t]));
    assert.match(byId.get("pass-with-query-and-env")!.endpoint, /token=\[?REDACTED\]?/);
    assert.equal(byId.get("fail-wrong-value")!.status, "FAIL");
    assert.ok(Boolean(byId.get("fail-wrong-value")!.recommendation));
    assert.equal(byId.get("skipped-case")!.status, "SKIPPED");
    assert.equal(byId.get("delete-blocked")!.error?.code, "DESTRUCTIVE_METHOD_BLOCKED");
    assert.ok(Boolean(byId.get("delete-blocked")!.recommendation));
    assert.equal(byId.get("missing-env-ref")!.error?.code, "MISSING_SECRET_ENV");
  } finally {
    delete process.env.AGENT2_TEST_SECRET_TOKEN;
  }
});

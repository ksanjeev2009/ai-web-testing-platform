/**
 * Phase 3 — Real-World Test Execution Engine Automated Verification Suite.
 *
 * Uses controlled local HTTP fixtures (never modifies existing datasets, zero mocks for real executors).
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { RealTestExecutionEngine } from "../execution-engine/src/index.js";
import { EvidenceArtifactStore } from "../evidence/src/index.js";
import { verifyExecutionEvidenceConsistency } from "../validator/src/index.js";
import { startPlatformServer, type PlatformServerHandle } from "../server/src/index.js";

let fixture: http.Server;
let fixtureUrl: string;
let api: PlatformServerHandle;

before(async () => {
  fixture = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.pathname === "/page") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end('<!doctype html><html lang="en"><head><title>Execution Fixture</title></head><body><h1>Engine Ready</h1><p>Deterministic content</p></body></html>');
      return;
    }
    if (u.pathname === "/api/items") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, count: 2 }));
      return;
    }
    if (u.pathname === "/api/slow") {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      }, 300);
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });
  await new Promise<void>((r) => fixture.listen(0, "127.0.0.1", r));
  const addr = fixture.address();
  if (!addr || typeof addr === "string") throw new Error("bind failed");
  fixtureUrl = `http://127.0.0.1:${addr.port}`;

  api = await startPlatformServer({
    port: 0,
    apiToken: "exec-test-token",
    allowLoopbackForLocalTesting: true,
    skipDnsLookup: true,
  });
});

after(async () => {
  await api?.close();
  await new Promise<void>((r) => fixture?.close(() => r()));
});

describe("Phase 3 — RealTestExecutionEngine & Independent Evidence Verification", () => {
  it("executes a real Playwright browser suite with verified evidence and SHA-256 artifact", async () => {
    const store = new EvidenceArtifactStore();
    const engine = new RealTestExecutionEngine(store);
    const res = await engine.executeSuite({
      tenantId: "t-browser",
      projectId: "p-browser",
      suiteName: "Real Browser Smoke",
      suiteType: "browser",
      targetUrl: `${fixtureUrl}/page`,
      authorization: { confirmed: true, scopeNote: "local-fixture" },
      sourcePlanId: "ai-plan-001",
      browserTestCases: [
        {
          id: "b-1",
          name: "Loads page title and heading",
          description: "Checks title and heading visibility.",
          assertions: [
            { type: "titleContains", value: "Execution Fixture" },
            { type: "elementTextContains", selector: "h1", value: "Engine Ready" },
          ],
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });

    assert.equal(res.state, "passed");
    assert.equal(res.executed, true);
    assert.equal(res.sourcePlanId, "ai-plan-001");
    assert.equal(res.assertionsExecuted, 2);
    assert.equal(res.assertionsPassed, 2);
    assert.equal(res.evidenceVerification.valid, true);
    assert.equal(res.evidenceArtifacts.length, 1);

    const art = store.getContentForTenant(res.evidenceArtifacts[0]!.id, "t-browser");
    assert.ok(art && art.content.toString("utf8").includes("agent-01-browser-testing"));
    assert.equal(store.getContentForTenant(res.evidenceArtifacts[0]!.id, "other-tenant"), undefined);
  });

  it("executes real API passing & negative/failing suites and bounded Agent 5 performance sampling", async () => {
    const engine = new RealTestExecutionEngine();

    const apiPass = await engine.executeSuite({
      tenantId: "t-api",
      projectId: "p-api",
      suiteName: "API Pass",
      suiteType: "api",
      targetUrl: fixtureUrl,
      authorization: { confirmed: true },
      apiTestCases: [
        {
          id: "a-ok",
          name: "Items OK",
          description: "Validates 200 and JSON count.",
          method: "GET",
          pathOrUrl: "/api/items",
          expectedStatus: 200,
          requiredJsonFields: ["ok", "count"],
          jsonAssertions: [{ type: "equals", path: "count", expected: 2 }],
        },
        {
          id: "a-404",
          name: "Negative missing route",
          description: "Validates 404 on unknown endpoint.",
          method: "GET",
          pathOrUrl: "/api/unknown",
          expectedStatus: 404,
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(apiPass.state, "passed");
    assert.equal(apiPass.evidenceVerification.valid, true);

    const apiFail = await engine.executeSuite({
      tenantId: "t-api",
      projectId: "p-api",
      suiteName: "API Deliberate Fail",
      suiteType: "api",
      targetUrl: fixtureUrl,
      authorization: { confirmed: true },
      apiTestCases: [
        {
          id: "a-fail",
          name: "Wrong status expectation",
          description: "Expects 200 on 404 route.",
          method: "GET",
          pathOrUrl: "/api/unknown",
          expectedStatus: 200,
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(apiFail.state, "failed");
    assert.ok(apiFail.assertionsFailed >= 1);

    const perf = await engine.executeSuite({
      tenantId: "t-perf",
      projectId: "p-perf",
      suiteName: "Bounded Perf Sample",
      suiteType: "performance",
      targetUrl: fixtureUrl,
      authorization: { confirmed: true },
      performanceTestCases: [
        {
          id: "perf-1",
          name: "Items sequential repeat",
          description: "Bounded 3-sample GET baseline.",
          profile: "sequential-repeat",
          pathOrUrl: "/api/items",
          sampleCount: 3,
          thresholds: { maxP50LatencyMs: 2000, maxErrorRate: 0 },
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(perf.state, "passed");
    assert.equal(perf.executorAgentId, "agent-05-performance-testing");
    assert.equal(perf.evidenceVerification.valid, true);
  });

  it("blocks malformed suites, arbitrary executable code fields, SSRF targets, cancellation, and timeouts", async () => {
    const engine = new RealTestExecutionEngine();

    // Arbitrary executable field rejected!
    const evil = await engine.executeSuite({
      tenantId: "t-sec",
      projectId: "p-sec",
      suiteName: "Injected Code",
      suiteType: "api",
      targetUrl: fixtureUrl,
      authorization: { confirmed: true },
      apiTestCases: [{ id: "x", name: "x", description: "x", method: "GET", pathOrUrl: "/", expectedStatus: 200, eval: "process.exit(1)" } as never],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(evil.state, "blocked");
    assert.equal(evil.executed, false);

    // SSRF cloud metadata blocked
    const ssrf = await engine.executeSuite({
      tenantId: "t-sec",
      projectId: "p-sec",
      suiteName: "SSRF",
      suiteType: "api",
      targetUrl: "http://169.254.169.254/latest/meta-data/",
      authorization: { confirmed: true },
      apiTestCases: [{ id: "s", name: "s", description: "s", method: "GET", pathOrUrl: "/", expectedStatus: 200 }],
      options: { skipDnsLookup: true },
    });
    assert.equal(ssrf.state, "blocked");

    // Pre-cancelled run
    const ac = new AbortController();
    ac.abort();
    const cancelled = await engine.executeSuite({
      tenantId: "t-sec",
      projectId: "p-sec",
      suiteName: "Cancelled",
      suiteType: "api",
      targetUrl: fixtureUrl,
      authorization: { confirmed: true },
      apiTestCases: [{ id: "c", name: "c", description: "c", method: "GET", pathOrUrl: "/", expectedStatus: 200 }],
      options: { signal: ac.signal, allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(cancelled.state, "cancelled");
    assert.equal(cancelled.executed, false);

    // Timeout handling
    const timedOut = await engine.executeSuite({
      tenantId: "t-sec",
      projectId: "p-sec",
      suiteName: "Timeout",
      suiteType: "api",
      targetUrl: fixtureUrl,
      authorization: { confirmed: true },
      timeoutMs: 100,
      apiTestCases: [{ id: "to", name: "slow", description: "slow", method: "GET", pathOrUrl: "/api/slow", expectedStatus: 200 }],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(timedOut.state, "timed_out");
  });

  it("independent verifier rejects AI plans or passed claims missing assertions/evidence", () => {
    const planClaim = verifyExecutionEvidenceConsistency(
      {
        runId: "r-plan",
        source: "ai_plan",
        claimedStatus: "passed",
        executed: false,
        assertionsExecuted: 0,
        assertionsFailed: 0,
        evidenceArtifactIds: [],
      },
      new Set()
    );
    assert.equal(planClaim.valid, false);
    assert.equal(planClaim.recommendedStatus, "inconclusive");

    const ghostArtifact = verifyExecutionEvidenceConsistency(
      {
        runId: "r-exec",
        source: "real_executor",
        claimedStatus: "passed",
        executed: true,
        startedAt: "2026-12-28T00:00:00Z",
        completedAt: "2026-12-28T00:00:01Z",
        assertionsExecuted: 1,
        assertionsFailed: 0,
        evidenceArtifactIds: ["missing-art-id"],
      },
      new Set()
    );
    assert.equal(ghostArtifact.valid, false);
    assert.equal(ghostArtifact.recommendedStatus, "inconclusive");
  });

  it("serves /api/suites/execute and tenant-scoped artifact downloads with RBAC enforcement", async () => {
    const headers = (tenant = "api-t1", role = "admin") => ({
      Authorization: "Bearer exec-test-token",
      "X-Tenant-Id": tenant,
      "X-User-Role": role,
      "Content-Type": "application/json",
    });

    const denied = await fetch(`${api.url}/api/suites/execute`, {
      method: "POST",
      headers: headers("api-t1", "viewer"),
      body: JSON.stringify({ suiteType: "api", targetUrl: fixtureUrl, confirmedAuthorized: true }),
    });
    assert.equal(denied.status, 403);

    const execRes = await fetch(`${api.url}/api/suites/execute`, {
      method: "POST",
      headers: headers("api-t1", "member"),
      body: JSON.stringify({
        suiteName: "HTTP Suite API",
        suiteType: "api",
        targetUrl: fixtureUrl,
        confirmedAuthorized: true,
        apiTestCases: [{ id: "h1", name: "Items", description: "GET", method: "GET", pathOrUrl: "/api/items", expectedStatus: 200 }],
      }),
    });
    assert.equal(execRes.status, 200);
    const body = (await execRes.json()) as { runId: string; state: string; evidenceArtifacts: Array<{ id: string }> };
    assert.equal(body.state, "passed");
    const artId = body.evidenceArtifacts[0]!.id;

    const artOk = await fetch(`${api.url}/api/runs/${body.runId}/artifacts/${artId}`, { headers: headers("api-t1") });
    assert.equal(artOk.status, 200);
    assert.ok(artOk.headers.get("x-artifact-sha256"));

    const artCross = await fetch(`${api.url}/api/runs/${body.runId}/artifacts/${artId}`, { headers: headers("api-t2") });
    assert.equal(artCross.status, 404);
  });
});

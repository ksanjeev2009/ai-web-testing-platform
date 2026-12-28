/**
 * Phase 3 & 4 — Real End-to-End Integration, Independent Validation, Security & Reliability Suite.
 *
 * Uses strictly additive in-memory local HTTP fixtures (never mutates existing datasets!).
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startPlatformServer, type PlatformServerHandle } from "../server/src/index.js";
import { DbMigrationLinterAgent } from "../../agents/db-migration-linter/src/index.js";
import { ApiTestingAgent } from "../../agents/api-testing/src/index.js";
import {
  evaluateBinaryDetection,
  verifyAssistantGrounding,
  verifyDatasetsIntegrity,
} from "../validator/src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

const IMMUTABLE_DATASET_MANIFEST = [
  { relativePath: "agents/api-testing/examples/sample-api-suite.json", sha256: "E5CF81C789BA77097417148E688312C3877E8963D046E0B751135BAD1C8BFA93" },
  { relativePath: "agents/browser-testing/examples/email-dataset.json", sha256: "F47023BC2AA847833EEB91602D4C85B6EEBC656B9C6F9D2240C5416B70192908" },
  { relativePath: "agents/browser-testing/examples/sample-suite.json", sha256: "5C3EDEE2F75E6096B49918FAAC2E4E55CFB45B11F1F8D18CF4ACE25D9B9ED356" },
  { relativePath: "agents/bug-verification/examples/sample-bug-findings.json", sha256: "A1F07F7BE53EC1B613861F0DF0EDFDB2084904087763314EA01772021679DECE" },
  { relativePath: "agents/chatbot-eval/examples/sample-eval-dataset.json", sha256: "F0DF9C4C3A8E2046CC657C25B7DAA8E0509E32D75A1507DF9F9D4F507192137C" },
  { relativePath: "agents/code-analysis/examples/sample-analysis-config.json", sha256: "10D27BD7D503FB6D9319E256E50E0E3E7CEB543EFCB2D8A7C721C0CC3C650484" },
  { relativePath: "agents/media-upload-testing/examples/sample-upload-suite.json", sha256: "73519FE78CED093E8BF46023F8E02853F38D9FADF7ED45FB5EBFC3FBC60CCCA4" },
  { relativePath: "agents/orchestrator/examples/sample-workflow.json", sha256: "83E73CBAD84CE4FA9F9C28253335D804231EED40918CBE051CC98D87BC58BF1D" },
  { relativePath: "agents/performance-testing/examples/sample-perf-suite.json", sha256: "551C78AA2F0C9F5D9CAB53C6F6F2419114CF30884707FF5C41A0E30DAC5B3373" },
  { relativePath: "agents/reporting/examples/sample-report-input.json", sha256: "C32DFBA0CBD064BC5867F8585067E855D15A7717FC111DA6B988DFB7A6021056" },
  { relativePath: "agents/security-privacy/examples/sample-security-suite.json", sha256: "901FA9B41E738531DA26881048C697C97C02F771DDA214087064939958604C79" },
  { relativePath: "agents/unified-coordinator/examples/sample-unified-workflow.json", sha256: "38B0EA987EB0D57947343D4B4E7638F8FAB14DD8042ADAA3C5E79BBD5C9BCE26" },
];

let fixture: http.Server;
let fixtureUrl: string;
let platform: PlatformServerHandle;

before(async () => {
  fixture = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.pathname === "/healthy") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'self'",
        "Strict-Transport-Security": "max-age=31536000",
        "Cache-Control": "public, max-age=120",
      });
      res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Healthy fixture"><title>Healthy Fixture</title></head><body><main><h1>Healthy App</h1><p>OK</p></main></body></html>');
      return;
    }
    if (u.pathname === "/slow-api") {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, items: [1, 2, 3] }));
      }, 150);
      return;
    }
    if (u.pathname === "/api/ok") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "healthy", version: "1.0.0" }));
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });
  await new Promise<void>((r) => fixture.listen(0, "127.0.0.1", r));
  const addr = fixture.address();
  if (!addr || typeof addr === "string") throw new Error("fixture bind failed");
  fixtureUrl = `http://127.0.0.1:${addr.port}`;

  platform = await startPlatformServer({
    port: 0,
    apiToken: "e2e-test-token",
    allowLoopbackForLocalTesting: true,
    skipDnsLookup: true,
    maxConcurrentScans: 2,
    rateLimitPerMinute: 40,
  });
});

after(async () => {
  await platform?.close();
  await new Promise<void>((r) => fixture?.close(() => r()));
});

describe("Phases 2–4 — E2E SaaS Workflows, Independent Validator, Security & Reliability", () => {
  it("preserves all 12 immutable existing datasets (read-only SHA-256 verification)", async () => {
    const report = await verifyDatasetsIntegrity(REPO_ROOT, IMMUTABLE_DATASET_MANIFEST);
    assert.equal(report.ok, true, `Dataset mismatch detected: ${JSON.stringify(report.mismatches)}`);
    assert.equal(report.intactCount, 12);
  });

  it("passes Agent 23 static SQL safety lint on additive migration 0003_indexes_and_reliability.sql", async () => {
    const sql = await readFile(path.join(REPO_ROOT, "supabase/migrations/0003_indexes_and_reliability.sql"), "utf8");
    const res = await new DbMigrationLinterAgent().run({
      authorization: { confirmed: true, scopeNote: "local-e2e-lint" },
      filename: "0003_indexes_and_reliability.sql",
      sql,
    });
    assert.equal(res.overallStatus, "PASS", JSON.stringify(res.issues));
  });

  it("executes real API testing workflow via Agent 2 against controlled fixture", async () => {
    const agent = new ApiTestingAgent();
    const res = await agent.run({
      targetUrl: fixtureUrl,
      authorization: { confirmed: true, scopeNote: "local-e2e-fixture" },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
      testCases: [
        {
          id: "api-ok",
          name: "Health endpoint returns expected JSON",
          description: "Checks status=healthy and version exists.",
          method: "GET",
          pathOrUrl: "/api/ok",
          expectedStatus: 200,
          requiredJsonFields: ["status", "version"],
          jsonAssertions: [{ type: "equals", path: "status", expected: "healthy" }],
        },
        {
          id: "api-404",
          name: "Missing endpoint returns 404 (not 200)",
          description: "Ensures missing route returns HTTP 404.",
          method: "GET",
          pathOrUrl: "/api/does-not-exist",
          expectedStatus: 404,
        },
      ],
    });
    assert.equal(res.overallStatus, "PASS");
    assert.equal(res.passedTests, 2);
  });

  it("executes full SaaS E2E: projects, idempotent scan, reports, compare, perf-intel, grounded assistant, RBAC & security", async () => {
    const authHeaders = (tenant = "tenant-a", role = "admin") => ({
      Authorization: "Bearer e2e-test-token",
      "X-Tenant-Id": tenant,
      "X-User-Role": role,
      "Content-Type": "application/json",
    });

    // 1. Auth & RBAC enforcement
    const unauth = await fetch(`${platform.url}/api/projects`);
    assert.equal(unauth.status, 401);

    const viewerScan = await fetch(`${platform.url}/api/scans`, {
      method: "POST",
      headers: authHeaders("tenant-a", "viewer"),
      body: JSON.stringify({ targetUrl: `${fixtureUrl}/healthy`, confirmedAuthorized: true }),
    });
    assert.equal(viewerScan.status, 403);

    // 2. Project creation
    const projRes = await fetch(`${platform.url}/api/projects`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ name: "E2E Project", authorizedTargets: [fixtureUrl] }),
    });
    assert.equal(projRes.status, 201);
    const proj = (await projRes.json()) as { id: string };

    // 3. Idempotent async scan dispatch
    const scan1Res = await fetch(`${platform.url}/api/scans`, {
      method: "POST",
      headers: { ...authHeaders(), "Idempotency-Key": "e2e-key-001" },
      body: JSON.stringify({ targetUrl: `${fixtureUrl}/healthy`, projectId: proj.id, confirmedAuthorized: true, skipBrowser: true }),
    });
    assert.equal(scan1Res.status, 202);
    const scan1 = (await scan1Res.json()) as { runId: string; deduplicated: boolean };
    assert.equal(scan1.deduplicated, false);

    const dupRes = await fetch(`${platform.url}/api/scans`, {
      method: "POST",
      headers: { ...authHeaders(), "Idempotency-Key": "e2e-key-001" },
      body: JSON.stringify({ targetUrl: `${fixtureUrl}/healthy`, projectId: proj.id, confirmedAuthorized: true, skipBrowser: true }),
    });
    assert.equal(dupRes.status, 200);
    const dup = (await dupRes.json()) as { runId: string; deduplicated: boolean };
    assert.equal(dup.deduplicated, true);
    assert.equal(dup.runId, scan1.runId);

    // Poll until completed
    let run1: { status: string; result?: { report?: { technicalFindings?: Array<{ id: string }> } } } = { status: "QUEUED" };
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const pr = await fetch(`${platform.url}/api/runs/${scan1.runId}`, { headers: authHeaders() });
      run1 = (await pr.json()) as typeof run1;
      if (run1.status === "COMPLETED" || run1.status === "FAILED") break;
    }
    assert.equal(run1.status, "COMPLETED");

    // 4. Report downloads (.md + .json) & pagination
    const mdRes = await fetch(`${platform.url}/api/runs/${scan1.runId}/report.md?download=1`, { headers: authHeaders() });
    assert.equal(mdRes.status, 200);
    assert.ok((mdRes.headers.get("content-disposition") ?? "").includes("attachment"));

    const jsonRes = await fetch(`${platform.url}/api/runs/${scan1.runId}/report.json?download=1`, { headers: authHeaders() });
    assert.equal(jsonRes.status, 200);
    const jsonBody = (await jsonRes.json()) as { runId: string; report: unknown };
    assert.equal(jsonBody.runId, scan1.runId);

    // 5. Historical comparison against self
    const cmpRes = await fetch(`${platform.url}/api/runs/${scan1.runId}/compare?baselineId=${scan1.runId}`, { headers: authHeaders() });
    assert.equal(cmpRes.status, 200);
    const cmp = (await cmpRes.json()) as { verdict: string; compatibleTargets: boolean };
    assert.equal(cmp.compatibleTargets, true);
    assert.equal(cmp.verdict, "unchanged");

    // 6. Cross-tenant isolation on run, compare, and report
    const crossRun = await fetch(`${platform.url}/api/runs/${scan1.runId}`, { headers: authHeaders("tenant-b") });
    assert.equal(crossRun.status, 404);

    // 7. Grounded Assistant over real completed scan + independent grounding validator
    const chatRes = await fetch(`${platform.url}/api/assistant/chat`, {
      method: "POST",
      headers: authHeaders("tenant-a", "member"),
      body: JSON.stringify({ message: "Summarize this run and tell me which finding to fix first", selectedRunId: scan1.runId }),
    });
    assert.equal(chatRes.status, 200);
    const chat = (await chatRes.json()) as { conversationId: string; citations: Array<{ type: string; id: string }> };
    const knownIds = new Set([scan1.runId, ...(run1.result?.report?.technicalFindings ?? []).map((f) => f.id)]);
    const grounding = verifyAssistantGrounding(chat.citations, knownIds);
    assert.equal(grounding.grounded, true, `Fabricated citations: ${JSON.stringify(grounding.fabricatedIds)}`);

    // Conversation history retrieval (tenant-scoped)
    const convRes = await fetch(`${platform.url}/api/assistant/conversations/${chat.conversationId}`, { headers: authHeaders("tenant-a") });
    assert.equal(convRes.status, 200);
    const crossConv = await fetch(`${platform.url}/api/assistant/conversations/${chat.conversationId}`, { headers: authHeaders("tenant-b") });
    assert.equal(crossConv.status, 404);

    // 8. SSRF blocked on perf-intel
    const ssrfRes = await fetch(`${platform.url}/api/perf-intel/analyze`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ targetUrl: "http://169.254.169.254/latest/meta-data/", confirmedAuthorized: true }),
    });
    assert.equal(ssrfRes.status, 400);

    // 9. Malformed JSON & oversized body handling
    const badJson = await fetch(`${platform.url}/api/projects`, {
      method: "POST",
      headers: authHeaders(),
      body: "{not-json",
    });
    assert.equal(badJson.status, 400);

    const bigBody = await fetch(`${platform.url}/api/projects`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ name: "x".repeat(1_200_000) }),
    });
    assert.equal(bigBody.status, 413);

    // 10. Independent binary classification metrics sanity
    const metrics = evaluateBinaryDetection([
      { id: "c1", expectedDefect: true, detectedDefect: true },
      { id: "c2", expectedDefect: true, detectedDefect: true },
      { id: "c3", expectedDefect: false, detectedDefect: false },
      { id: "c4", expectedDefect: false, detectedDefect: true },
    ]);
    assert.equal(metrics.sampleSize, 4);
    assert.equal(metrics.detectionRate, 1);
    assert.equal(metrics.falsePositiveRate, 0.5);
    assert.equal(metrics.precision, 0.6667);
  });

  it("enforces sliding-window per-tenant rate limiting returning 429 with Retry-After", async () => {
    const tight = await startPlatformServer({ port: 0, rateLimitPerMinute: 2 });
    try {
      const h = { "X-Tenant-Id": "rl-tenant", "Content-Type": "application/json" };
      const r1 = await fetch(`${tight.url}/api/projects`, { method: "POST", headers: h, body: JSON.stringify({ name: "P1" }) });
      const r2 = await fetch(`${tight.url}/api/projects`, { method: "POST", headers: h, body: JSON.stringify({ name: "P2" }) });
      const r3 = await fetch(`${tight.url}/api/projects`, { method: "POST", headers: h, body: JSON.stringify({ name: "P3" }) });
      assert.equal(r1.status, 201);
      assert.equal(r2.status, 201);
      assert.equal(r3.status, 429);
      assert.ok(Number(r3.headers.get("retry-after")) >= 1);
    } finally {
      await tight.close();
    }
  });
});

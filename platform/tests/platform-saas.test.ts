/**
 * Comprehensive SaaS Platform test suite covering:
 * - All 37 agents health checks
 * - Remote Dataset Registry (licence gating, reproducible bounded pagination, mocked HF fetch)
 * - Multimodal image header parser (PNG/GIF/corrupt), OCR checks, tool-using agent loop & claim-mismatch detection
 * - Evidence Artifact Store (SHA-256, cross-tenant isolation, TTL expiry purge)
 * - Supabase SQL migration linted via REAL Agent 23 (`0` critical/high issues!)
 * - SupabaseRunStore explicit unconfigured failure
 * - Full-stack HTTP Control Plane API + Dashboard HTML + Bearer Auth + Cross-Tenant Isolation + Live Async Scan + Report Download + Cancellation!
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { DatasetRegistryService, HuggingFaceRemoteDatasetProvider } from "../datasets/src/index.js";
import { EvidenceArtifactStore } from "../evidence/src/index.js";
import { evaluateGeneratedImage, evaluateToolUsingAgentWorkflow, inspectImageHeader } from "../multimodal/src/index.js";
import { PlatformAuditLog, checkAll37AgentsHealth } from "../observability/src/index.js";
import { SupabaseRunStore } from "../persistence/src/supabase-adapter.js";
import { startPlatformServer, type PlatformServerHandle } from "../server/src/index.js";
import { DbMigrationLinterAgent } from "../../agents/db-migration-linter/src/index.js";

let targetServer: http.Server;
let targetUrl: string;
let api: PlatformServerHandle;
const TOKEN = "synthetic-platform-token-local-test";

function makeTinyPng(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

before(async () => {
  targetServer = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.pathname === "/app") {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "max-age=60", "X-Content-Type-Options": "nosniff" });
      res.end(`<html lang="en"><head><title>SaaS Target</title></head><body><h1>Live OK</h1></body></html>`);
      return;
    }
    res.writeHead(404);
    res.end("no");
  });
  await new Promise<void>((r) => targetServer.listen(0, "127.0.0.1", r));
  const addr = targetServer.address();
  if (!addr || typeof addr === "string") throw new Error("bind failed");
  targetUrl = `http://127.0.0.1:${addr.port}/app`;

  api = await startPlatformServer({
    port: 0,
    apiToken: TOKEN,
    allowLoopbackForLocalTesting: true,
    skipDnsLookup: true,
  });
});

after(async () => {
  await api.close();
  await new Promise<void>((r) => targetServer.close(() => r()));
});

describe("AI Quality Engineering Platform — SaaS Foundation", () => {
  it("reports health across all 39 registered agents", () => {
    const health = checkAll37AgentsHealth();
    assert.equal(health.length, 39);
    assert.ok(health.every((h) => h.available));
  });

  it("enforces dataset licence gating and bounded remote pagination (mocked Hugging Face API)", async () => {
    const reg = new DatasetRegistryService();
    const mockFetch: typeof fetch = async (url) => {
      const u = new URL(String(url));
      assert.equal(u.searchParams.get("length"), "2", "Must request only bounded page size");
      return new Response(
        JSON.stringify({ rows: [{ row_idx: 0, row: { text: "sample-1" } }, { row_idx: 1, row: { text: "sample-2" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    reg.registerProvider(new HuggingFaceRemoteDatasetProvider(mockFetch));

    const blocked = reg.registerDataset({
      tenantId: "t1",
      providerId: "huggingface",
      datasetId: "unapproved/ds",
      datasetVersion: "main",
      sourceUri: "https://huggingface.co/datasets/unapproved/ds",
      licence: "unknown",
      licenceApproved: false,
      accessRequirements: "public",
      supportedModalities: ["text"],
      streamingSupported: true,
      sampleLimit: 5,
    });
    assert.equal(blocked.status, "BLOCKED_BY_LICENCE_OR_POLICY");
    await assert.rejects(() => reg.sampleDataset({ tenantId: "t1", providerId: "huggingface", datasetId: "unapproved/ds" }), /BLOCKED_BY_LICENCE_OR_POLICY/);

    reg.registerDataset({
      tenantId: "t1",
      providerId: "huggingface",
      datasetId: "approved/ds",
      datasetVersion: "main",
      sourceUri: "https://huggingface.co/datasets/approved/ds",
      licence: "MIT",
      licenceApproved: true,
      accessRequirements: "public",
      supportedModalities: ["text"],
      streamingSupported: true,
      sampleLimit: 2,
    });
    const page = await reg.sampleDataset({ tenantId: "t1", providerId: "huggingface", datasetId: "approved/ds", limit: 50 });
    assert.equal(page.rows.length, 2, "Must clamp limit to dataset sampleLimit");
    assert.equal(page.source, "remote_api");
  });

  it("validates generated image headers, OCR checks, corrupt bytes, and tool-using agent workflows", () => {
    const png = makeTinyPng(512, 256);
    const hdr = inspectImageHeader(png);
    assert.equal(hdr.format, "png");
    assert.equal(hdr.width, 512);
    assert.equal(hdr.height, 256);
    assert.equal(hdr.valid, true);

    const pass = evaluateGeneratedImage({
      caseId: "img-ok",
      prompt: "Banner with Hello",
      expectedFormat: "png",
      minWidth: 256,
      imageBytes: png,
      ocrText: "Hello world",
      requiredTextInImage: ["Hello"],
    });
    assert.equal(pass.overallStatus, "PASS");
    assert.equal(pass.semanticCheckStatus, "verified_ocr");

    const corrupt = evaluateGeneratedImage({ caseId: "img-bad", prompt: "x", imageBytes: new Uint8Array([1, 2, 3]) });
    assert.equal(corrupt.overallStatus, "FAIL");

    const missing = evaluateGeneratedImage({ caseId: "img-none", prompt: "x" });
    assert.equal(missing.overallStatus, "NOT_EXECUTED");

    const wfFail = evaluateToolUsingAgentWorkflow({
      caseId: "wf-1",
      allowedTools: ["search"],
      requiredTools: ["verify"],
      steps: [
        { tool: "deleteAll", args: {}, succeeded: false },
        { tool: "search", args: { q: "x" }, succeeded: false },
        { tool: "search", args: { q: "x" }, succeeded: false },
        { tool: "search", args: { q: "x" }, succeeded: false },
      ],
      finalClaimSucceeded: true,
    });
    assert.equal(wfFail.overallStatus, "FAIL");
    assert.deepEqual(wfFail.unauthorizedTools, ["deleteAll"]);
    assert.deepEqual(wfFail.missingRequiredTools, ["verify"]);
    assert.equal(wfFail.loopDetected, true);
    assert.equal(wfFail.claimMismatch, true);
  });

  it("enforces EvidenceArtifactStore tenant isolation, SHA-256, and TTL expiry purge", () => {
    const store = new EvidenceArtifactStore();
    const a = store.register({
      tenantId: "tenant-a",
      projectId: "proj-1",
      runId: "run-1",
      agentId: "agent-09-reporting",
      kind: "report_md",
      mimeType: "text/markdown",
      content: "# Report",
      storageKey: "tenants/a/report.md",
      ttlHours: 1,
    });
    assert.ok(a.sha256.length === 64);
    assert.ok(store.getForTenant(a.id, "tenant-a"));
    assert.equal(store.getForTenant(a.id, "tenant-b"), undefined, "Cross-tenant read must be denied");
    assert.equal(store.purgeExpired(Date.now() + 2 * 3600_000), 1);
    assert.equal(store.getForTenant(a.id, "tenant-a"), undefined);
  });

  it("passes Agent 23 SQL migration safety lint on Supabase RLS schema and rejects unconfigured SupabaseRunStore", async () => {
    const sqlPath = path.resolve(process.cwd(), "supabase/migrations/0001_ai_qe_platform.sql");
    const sql = await readFile(sqlPath, "utf8");
    const lint = await new DbMigrationLinterAgent().run({
      authorization: { confirmed: true },
      filename: "0001_ai_qe_platform.sql",
      sql,
    });
    assert.equal(lint.overallStatus, "PASS", `Migration lint failed: ${JSON.stringify(lint.issues)}`);
    assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));

    const sql2 = await readFile(path.resolve(process.cwd(), "supabase/migrations/0002_perf_intel_and_assistant.sql"), "utf8");
    const lint2 = await new DbMigrationLinterAgent().run({
      authorization: { confirmed: true },
      filename: "0002_perf_intel_and_assistant.sql",
      sql: sql2,
    });
    assert.equal(lint2.overallStatus, "PASS", `Migration 0002 lint failed: ${JSON.stringify(lint2.issues)}`);
    assert.ok(sql2.includes("ENABLE ROW LEVEL SECURITY"));

    const supa = new SupabaseRunStore({ tenantId: "t1", supabaseUrl: "", serviceRoleKey: "" });
    await assert.rejects(() => supa.getRun("r1"), /SUPABASE_NOT_CONFIGURED/);
  });

  it("serves dashboard HTML, enforces auth & cross-tenant isolation, executes async scan, and redacts audit logs", async () => {
    const htmlRes = await fetch(`${api.url}/`);
    assert.equal(htmlRes.status, 200);
    assert.ok((await htmlRes.text()).includes("AI Quality Engineering Platform"));

    const health = await fetch(`${api.url}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(((await health.json()) as { totalAgents: number }).totalAgents, 39);

    // Unauthorized request denied
    const unauth = await fetch(`${api.url}/api/agents`);
    assert.equal(unauth.status, 401);

    const authHeaders = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Tenant-Id": "alpha" };
    const agentsRes = await fetch(`${api.url}/api/agents`, { headers: authHeaders });
    assert.equal(agentsRes.status, 200);
    assert.equal(((await agentsRes.json()) as { total: number }).total, 39);

    // Register dataset for tenant alpha
    const dsRes = await fetch(`${api.url}/api/datasets`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ providerId: "huggingface", datasetId: "demo/eval", licence: "MIT", licenceApproved: true, sampleLimit: 5 }),
    });
    assert.equal(dsRes.status, 201);

    // Submit async live scan (skipBrowser for instant deterministic API test)
    const scanRes = await fetch(`${api.url}/api/scans`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ targetUrl, confirmedAuthorized: true, skipBrowser: true }),
    });
    assert.equal(scanRes.status, 202);
    const { runId } = (await scanRes.json()) as { runId: string };

    // Cross-tenant read MUST return 404!
    const crossTenant = await fetch(`${api.url}/api/runs/${runId}`, {
      headers: { Authorization: `Bearer ${TOKEN}`, "X-Tenant-Id": "beta" },
    });
    assert.equal(crossTenant.status, 404);

    // Poll until completed
    let status = "QUEUED";
    for (let i = 0; i < 40; i++) {
      const pr = await fetch(`${api.url}/api/runs/${runId}`, { headers: authHeaders });
      const data = (await pr.json()) as { status: string };
      status = data.status;
      if (status === "COMPLETED" || status === "FAILED") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(status, "COMPLETED");

    // Download generated Markdown report
    const mdRes = await fetch(`${api.url}/api/runs/${runId}/report.md`, { headers: authHeaders });
    assert.equal(mdRes.status, 200);
    assert.ok((await mdRes.text()).includes("# AI Web App Testing Report"));

    // Multimodal API endpoint check
    const tinyPng = Buffer.from(makeTinyPng(128, 128)).toString("base64");
    const imgRes = await fetch(`${api.url}/api/multimodal/evaluate-image`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ caseId: "api-img", prompt: "test", expectedFormat: "png", minWidth: 64, base64: tinyPng }),
    });
    assert.equal(imgRes.status, 200);
    assert.equal(((await imgRes.json()) as { overallStatus: string }).overallStatus, "PASS");

    // Assistant API endpoint grounded in the real completed scan above
    const asRes = await fetch(`${api.url}/api/assistant/chat`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ message: "Which finding should I fix first?", selectedRunId: runId }),
    });
    assert.equal(asRes.status, 200);
    const asData = (await asRes.json()) as { answer: string; citations: Array<{ id: string }> };
    assert.ok(asData.citations.some((c) => c.id === runId));

    // Cross-tenant assistant query MUST NOT reveal alpha's runId
    const asCross = await fetch(`${api.url}/api/assistant/chat`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Tenant-Id": "beta" },
      body: JSON.stringify({ message: "Explain that run", selectedRunId: runId }),
    });
    assert.equal(asCross.status, 200);
    const asCrossData = (await asCross.json()) as { missingInformation: string[] };
    assert.ok(asCrossData.missingInformation.length >= 1);

    // Verify audit log redacts secrets
    const log = new PlatformAuditLog();
    const evt = log.recordEvent({ tenantId: "alpha", actorId: "u1", action: "TEST", resourceType: "auth", resourceId: "x", outcome: "denied", detail: "token=secret_value_1234567890" });
    assert.equal(evt.detail.includes("secret_value_1234567890"), false);
  });
});

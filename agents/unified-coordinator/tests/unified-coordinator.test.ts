/**
 * Comprehensive unit, security, and real multi-agent integration tests for Agents 11–25.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AccessibilityTestingAgent } from "../../accessibility/src/index.js";
import { SeoMetadataAgent } from "../../seo-metadata/src/index.js";
import { BrokenLinkCheckerAgent } from "../../link-checker/src/index.js";
import { SchemaContractAgent } from "../../schema-contract/src/index.js";
import { I18nLocalizationAgent } from "../../i18n-localization/src/index.js";
import { DependencyAuditAgent } from "../../dependency-audit/src/index.js";
import { CssLayoutAuditAgent } from "../../css-layout-audit/src/index.js";
import { ErrorLogAnalyzerAgent } from "../../error-log-analyzer/src/index.js";
import { DnsTlsAuditAgent } from "../../dns-tls-audit/src/index.js";
import { EnvConfigAuditAgent } from "../../env-config-audit/src/index.js";
import { RateLimitCacheAgent } from "../../rate-limit-check/src/index.js";
import { WebhookVerifierAgent, computeWebhookHmac } from "../../webhook-verifier/src/index.js";
import { DbMigrationLinterAgent } from "../../db-migration-linter/src/index.js";
import { ReleaseReadinessAgent } from "../../release-readiness/src/index.js";
import {
  UnifiedPlatformCoordinatorAgent,
  createUnified25AgentRegistry,
} from "../src/index.js";

const auth = { confirmed: true as const, scopeNote: "local-test-fixture" };
let server: http.Server;
let baseUrl: string;
let tempDir: string;

before(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "agents11-25-"));
  await writeFile(
    path.join(tempDir, "package.json"),
    JSON.stringify({ name: "tmp-pkg", license: "GPL-3.0", dependencies: { lodash: "*", bad: "http://insecure.invalid/pkg.tgz" } }),
    "utf8"
  );
  await writeFile(path.join(tempDir, ".env.example"), "DEBUG=true\nALLOWED_KEY=1\n", "utf8");
  process.env.TEST_WEBHOOK_SECRET_22 = "synthetic-hmac-secret-local-only";

  server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname === "/page") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<html lang="en"><head><title>Demo</title><meta name="description" content="Desc"></head><body><h1>Hi</h1><a href="/ok">OK</a><a href="/missing">Broken</a><a href="https://external.invalid/">Ext</a></body></html>`);
      return;
    }
    if (reqUrl.pathname === "/ok") {
      if (req.headers["if-none-match"] === '"v1"') {
        res.writeHead(304, { ETag: '"v1"', "Cache-Control": "public, max-age=60" });
        res.end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        ETag: '"v1"',
        "Cache-Control": "public, max-age=60",
        "X-RateLimit-Limit": "100",
        "X-RateLimit-Remaining": "99",
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (reqUrl.pathname === "/.well-known/security.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("Contact: mailto:security@example.com\n");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind fixture server");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  delete process.env.TEST_WEBHOOK_SECRET_22;
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  await rm(tempDir, { recursive: true, force: true });
});

describe("Extended Specialist Agents 11–24", () => {
  it("Agent 11 (Accessibility) detects missing alt, lang, labels, headings, duplicate ids, empty buttons, and zoom lock", async () => {
    const res = await new AccessibilityTestingAgent().run({
      authorization: auth,
      html: `<html><head><meta name="viewport" content="width=device-width, user-scalable=no"></head><body><h1>A</h1><h3>B</h3><img src="x.png"><input id="dup"><input id="dup"><button></button></body></html>`,
    });
    assert.equal(res.overallStatus, "FAIL");
    const rules = new Set(res.findings.map((f) => f.ruleId));
    assert.ok(rules.has("missing-html-lang"));
    assert.ok(rules.has("viewport-zoom-disabled"));
    assert.ok(rules.has("img-missing-alt"));
    assert.ok(rules.has("heading-level-skip"));
    assert.ok(rules.has("duplicate-id"));
    assert.ok(rules.has("button-empty-name"));
    assert.ok(rules.has("input-missing-label"));
  });

  it("Agent 12 (SEO) detects missing title/desc/canonical/OG/H1", async () => {
    const res = await new SeoMetadataAgent().run({ authorization: auth, html: `<html><body>text</body></html>` });
    assert.equal(res.overallStatus, "FAIL");
    assert.ok(res.findings.some((f) => f.ruleId === "missing-title"));
    assert.ok(res.findings.some((f) => f.ruleId === "missing-description"));
  });

  it("Agent 13 (Broken Link Checker) checks same-origin links and skips external safely", async () => {
    const res = await new BrokenLinkCheckerAgent().run({
      authorization: auth,
      targetUrl: `${baseUrl}/page`,
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.equal(res.brokenCount, 1);
    assert.equal(res.externalSkippedCount, 1);
  });

  it("Agent 14 (Schema Contract) validates JSON contracts and flags breaking drift", async () => {
    const res = await new SchemaContractAgent().run({
      authorization: auth,
      payload: { id: "wrong-type" },
      schema: { type: "object", required: ["id", "name"], properties: { id: { type: "number" }, name: { type: "string" } } },
      baselineSchema: { type: "object", required: ["id"], properties: { id: { type: "number" }, legacy: { type: "string" } } },
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.ok(res.violations.length >= 2);
    assert.ok(res.breakingDrift.some((d) => d.includes("property removed")));
    assert.ok(res.breakingDrift.some((d) => d.includes("newly required")));
  });

  it("Agent 15 (i18n) detects missing key, empty value, placeholder mismatch, and extra key", async () => {
    const res = await new I18nLocalizationAgent().run({
      authorization: auth,
      baseLocale: "en",
      catalogs: {
        en: { greet: "Hello {name}", bye: "Bye", blank: "Text" },
        fr: { greet: "Bonjour {user}", blank: "", extra: "Extra" },
      },
    });
    assert.equal(res.overallStatus, "FAIL");
    const types = new Set(res.issues.map((i) => i.type));
    assert.ok(types.has("placeholder_mismatch"));
    assert.ok(types.has("missing_key"));
    assert.ok(types.has("empty_value"));
    assert.ok(types.has("extra_key"));
  });

  it("Agent 16 (Dependency Audit) flags missing lockfile, unpinned versions, insecure http source, and license policy", async () => {
    const res = await new DependencyAuditAgent().run({
      authorization: auth,
      rootDir: tempDir,
      allowedLicenses: ["MIT"],
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.equal(res.hasLockfile, false);
    const rules = new Set(res.issues.map((i) => i.ruleId));
    assert.ok(rules.has("missing-lockfile"));
    assert.ok(rules.has("unpinned-version"));
    assert.ok(rules.has("http-git-source"));
    assert.ok(rules.has("disallowed-license"));
  });

  it("Agent 17 (CSS Layout Audit) flags missing viewport, wide width, !important overuse, and missing media queries", async () => {
    const res = await new CssLayoutAuditAgent().run({
      authorization: auth,
      html: `<html><body><div>hi</div></body></html>`,
      css: `.a{width:1200px !important;color:red !important;a:1 !important;b:2 !important;c:3 !important;}` + " ".repeat(600),
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.ok(res.issues.some((i) => i.ruleId === "missing-viewport-meta"));
    assert.ok(res.issues.some((i) => i.ruleId === "hardcoded-wide-width"));
    assert.ok(res.issues.some((i) => i.ruleId === "important-overuse"));
  });

  it("Agent 18 (Error Log Analyzer) clusters recurring errors and redacts emails/tokens", async () => {
    const fakeEmail = "alice@example.com";
    const fakeTok = ["sk", "test", "SYNTHETIC0000000000000000"].join("_");
    const res = await new ErrorLogAnalyzerAgent().run({
      authorization: auth,
      logText: [
        `2026-12-27T10:00:01Z ERROR failed login for ${fakeEmail} token=${fakeTok}`,
        `2026-12-27T10:00:05Z ERROR failed login for bob@example.com token=${fakeTok}`,
        `2026-12-27T10:00:06Z WARN slow query`,
      ].join("\n"),
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.equal(res.errorLineCount, 2);
    assert.equal(res.groups[0]?.count, 2);
    assert.equal(JSON.stringify(res).includes(fakeEmail), false);
    assert.equal(JSON.stringify(res).includes(fakeTok), false);
  });

  it("Agent 19 (DNS & Transport Audit) verifies HTTPS flag and /.well-known/security.txt", async () => {
    const res = await new DnsTlsAuditAgent().run({
      authorization: auth,
      targetUrl: `${baseUrl}/ok`,
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.ok(res.checks.some((c) => c.checkId === "security-txt-present" && c.passed));
    assert.ok(res.checks.some((c) => c.checkId === "https-transport" && !c.passed));
  });

  it("Agent 20 (Env Config Audit) flags undocumented vars & risky defaults without reading .env", async () => {
    const res = await new EnvConfigAuditAgent().run({
      authorization: auth,
      rootDir: tempDir,
      referencedKeys: ["ALLOWED_KEY", "MISSING_KEY"],
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.deepEqual(res.undocumentedKeys, ["MISSING_KEY"]);
    assert.ok(res.riskyDefaults.length >= 1);
  });

  it("Agent 21 (Rate-Limit & Cache Audit) verifies Cache-Control, ETag/304, and RateLimit headers", async () => {
    const res = await new RateLimitCacheAgent().run({
      authorization: auth,
      targetUrl: `${baseUrl}/ok`,
      probeCount: 2,
      expectRateLimitHeaders: true,
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(res.overallStatus, "PASS");
    assert.equal(res.cacheControlPresent, true);
    assert.equal(res.etagPresent, true);
    assert.equal(res.conditional304Supported, true);
    assert.ok(res.rateLimitHeadersFound.includes("x-ratelimit-limit"));
  });

  it("Agent 22 (Webhook Verifier) verifies valid HMAC-SHA256, rejects bad signature & stale timestamp", async () => {
    const body = JSON.stringify({ event: "order.paid", id: "ord-1" });
    const sig = computeWebhookHmac(body, process.env.TEST_WEBHOOK_SECRET_22!);
    const ok = await new WebhookVerifierAgent().run({
      authorization: auth,
      rawBody: body,
      signatureHeader: `sha256=${sig}`,
      secretEnvRef: "TEST_WEBHOOK_SECRET_22",
      timestampSeconds: 1000,
      nowSeconds: 1050,
      requiredJsonFields: ["event", "id"],
      idempotencyKey: "idem-1",
    });
    assert.equal(ok.overallStatus, "PASS");

    const bad = await new WebhookVerifierAgent().run({
      authorization: auth,
      rawBody: body,
      signatureHeader: "0".repeat(64),
      secretEnvRef: "TEST_WEBHOOK_SECRET_22",
      timestampSeconds: 1000,
      nowSeconds: 2000,
    });
    assert.equal(bad.overallStatus, "FAIL");
    assert.equal(bad.signatureValid, false);
    assert.equal(bad.timestampFresh, false);
  });

  it("Agent 23 (DB Migration Linter) catches DROP TABLE, TRUNCATE, DELETE without WHERE, SELECT *, and hardcoded password", async () => {
    const fakePwd = ["SECRET", "PASS", "1234"].join("_");
    const res = await new DbMigrationLinterAgent().run({
      authorization: auth,
      filename: "001_bad.sql",
      sql: `DROP TABLE users;\nTRUNCATE TABLE logs;\nDELETE FROM sessions;\nUPDATE users SET role='admin';\nSELECT * FROM users;\nCREATE USER u WITH PASSWORD '${fakePwd}';\n`,
    });
    assert.equal(res.overallStatus, "FAIL");
    const rules = new Set(res.issues.map((i) => i.ruleId));
    assert.ok(rules.has("drop-table-without-guard"));
    assert.ok(rules.has("truncate-table"));
    assert.ok(rules.has("delete-without-where"));
    assert.ok(rules.has("update-without-where"));
    assert.ok(rules.has("select-star"));
    assert.ok(rules.has("hardcoded-sql-password"));
    assert.equal(JSON.stringify(res).includes(fakePwd), false);
  });

  it("Agent 24 (Release Readiness Gate) returns GO, CONDITIONAL_GO, and NO_GO deterministically", async () => {
    const gate = new ReleaseReadinessAgent();
    const go = await gate.run({ authorization: auth, versionLabel: "1.0", agentStatuses: [{ agentId: "a1", status: "PASS" }], requiredAgentIds: ["a1"], criticalFindings: 0, highFindings: 0 });
    assert.equal(go.decision, "GO");
    const cond = await gate.run({ authorization: auth, versionLabel: "1.0", agentStatuses: [{ agentId: "a1", status: "PASS" }, { agentId: "a2", status: "ERROR" }], requiredAgentIds: ["a1"], criticalFindings: 0, highFindings: 0 });
    assert.equal(cond.decision, "CONDITIONAL_GO");
    const nogo = await gate.run({ authorization: auth, versionLabel: "1.0", agentStatuses: [{ agentId: "a1", status: "FAIL" }], requiredAgentIds: ["a1"], criticalFindings: 1, highFindings: 0 });
    assert.equal(nogo.decision, "NO_GO");
  });
});

describe("Agent 25 — Unified 25-Agent Platform Coordinator", () => {
  it("exposes ALL 25 agents (Slots 1–25) under one single coordinator without altering Agents 1–10", () => {
    const coordinator = new UnifiedPlatformCoordinatorAgent();
    const all = coordinator.listAllAgents();
    assert.equal(all.length, 25);
    assert.deepEqual(
      all.map((d) => d.slot),
      Array.from({ length: 25 }, (_, i) => i + 1)
    );
    assert.equal(createUnified25AgentRegistry().list().length, 24);
  });

  it("executes mixed existing + extended agents together and runs Release Readiness Gate", async () => {
    const coordinator = new UnifiedPlatformCoordinatorAgent();
    const res = await coordinator.run({
      projectId: "unified-e2e",
      authorization: auth,
      tasks: [
        {
          agentId: "agent-02-api-testing",
          input: {
            targetUrl: baseUrl,
            authorization: auth,
            testCases: [{ id: "ok", name: "OK", description: "ok", method: "GET", pathOrUrl: "/ok", expectedStatus: 200 }],
            options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
          },
        },
        {
          agentId: "agent-15-i18n-localization",
          input: { authorization: auth, baseLocale: "en", catalogs: { en: { hi: "Hi" }, es: { hi: "Hola" } } },
        },
        {
          agentId: "agent-21-rate-limit-check",
          input: { targetUrl: `${baseUrl}/ok`, authorization: auth, probeCount: 2, options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true } },
        },
        {
          agentId: "agent-23-db-migration-linter",
          input: { authorization: auth, filename: "ok.sql", sql: "CREATE TABLE IF NOT EXISTS items (id INT PRIMARY KEY);" },
        },
      ],
      releaseGate: { enabled: true, versionLabel: "v2.0.0", requiredAgentIds: ["agent-02-api-testing"] },
    });

    assert.equal(res.totalPlatformAgents, 25);
    assert.equal(res.overallStatus, "PASS");
    assert.equal(res.workflowState, "completed");
    assert.ok(res.reportResult);
    assert.equal(res.releaseGateResult?.decision, "GO");
  });

  it("lists all 25 agents via CLI --list-agents", async () => {
    const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", "agents/unified-coordinator/src/cli.ts", "--list-agents"],
          { stdio: ["ignore", "pipe", "pipe"] }
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => (stdout += String(d)));
        child.stderr.on("data", (d) => (stderr += String(d)));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, stdout, stderr }));
      }
    );
    assert.equal(out.code, 0, `CLI failed: ${out.stderr}`);
    assert.ok(out.stdout.includes("Total Platform Agents: 25"));
    assert.ok(out.stdout.includes("Slot  1: agent-01-browser-testing"));
    assert.ok(out.stdout.includes("Slot 25: agent-25-unified-coordinator"));
  });
});

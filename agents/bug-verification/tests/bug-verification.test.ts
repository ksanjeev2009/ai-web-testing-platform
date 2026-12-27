/**
 * Automated tests for Agent 8 — AI Bug Verification & Quality Assurance Agent.
 * Covers real HTTP (Agent 2), real Playwright browser (Agent 1), real static code (Agent 7),
 * duplicate detection, fix verification, unsafe action blocking, SSRF guards, and CLI.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  BUG_VERIFICATION_AGENT_DESCRIPTOR,
  BugVerificationAgent,
  evaluateFixComparison,
  formatBugVerificationJson,
  formatBugVerificationSummary,
  fromCodeFinding,
  fromSecurityFinding,
  runBugVerification,
} from "../src/index.js";

let server: http.Server;
let baseUrl: string;
let tempRepo: string;
let flakyCount = 0;

before(async () => {
  tempRepo = await mkdtemp(path.join(os.tmpdir(), "agent8-code-"));
  await writeFile(path.join(tempRepo, "bad.ts"), `export function x(s: string) { return eval(s); }\n`, "utf8");
  await writeFile(path.join(tempRepo, "clean.ts"), `export const ok = 42;\n`, "utf8");

  server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname === "/always-500") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "db_down" }));
      return;
    }
    if (reqUrl.pathname === "/healthy") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (reqUrl.pathname === "/flaky") {
      flakyCount += 1;
      res.writeHead(flakyCount % 2 === 1 ? 500 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ attempt: flakyCount }));
      return;
    }
    if (reqUrl.pathname === "/slow") {
      const t = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end("late");
        }
      }, 1500);
      res.on("close", () => clearTimeout(t));
      return;
    }
    if (reqUrl.pathname === "/ui-bug") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<!doctype html><html><head><title>QA Page</title></head><body><h1>Broken View</h1></body></html>`);
      return;
    }
    if (reqUrl.pathname === "/redirect-meta") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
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
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  await rm(tempRepo, { recursive: true, force: true });
});

describe("Agent 8 — AI Bug Verification & Quality Assurance Agent", () => {
  it("conforms to SpecialistAgent descriptor contract (slot 8)", () => {
    const agent = new BugVerificationAgent();
    assert.equal(agent.descriptor.id, "agent-08-bug-verification");
    assert.equal(agent.descriptor.slot, 8);
    assert.equal(agent.descriptor, BUG_VERIFICATION_AGENT_DESCRIPTOR);
  });

  it("reproduces HTTP bug, marks healthy not_reproduced, flaky & timeout inconclusive, and handles consequential/DELETE blocks", async () => {
    flakyCount = 0;
    const res = await runBugVerification({
      projectId: "local-qa",
      authorization: { confirmed: true, scopeNote: "local-fixture" },
      findings: [
        {
          id: "f-repro",
          sourceAgent: "agent-02-api-testing",
          title: "Endpoint returns 500",
          severity: "high",
          target: `${baseUrl}/always-500`,
          httpSpec: { url: `${baseUrl}/always-500`, method: "GET", expectedStatus: [200] },
        },
        {
          id: "f-fixed",
          sourceAgent: "agent-02-api-testing",
          title: "Endpoint previously returned 500",
          severity: "medium",
          target: `${baseUrl}/healthy`,
          httpSpec: { url: `${baseUrl}/healthy`, method: "GET", expectedStatus: [200] },
        },
        {
          id: "f-flaky",
          sourceAgent: "agent-02-api-testing",
          title: "Flaky endpoint",
          severity: "medium",
          target: `${baseUrl}/flaky`,
          httpSpec: { url: `${baseUrl}/flaky`, method: "GET", expectedStatus: [200] },
        },
        {
          id: "f-timeout",
          sourceAgent: "agent-02-api-testing",
          title: "Slow endpoint timeout",
          severity: "low",
          target: `${baseUrl}/slow`,
          httpSpec: { url: `${baseUrl}/slow`, method: "GET", expectedStatus: [200] },
        },
        {
          id: "f-delete-blocked",
          sourceAgent: "agent-02-api-testing",
          title: "Destructive DELETE reproduction",
          severity: "high",
          httpSpec: { url: `${baseUrl}/healthy`, method: "DELETE", expectedStatus: [200] },
        },
        {
          id: "f-risky-blocked",
          sourceAgent: "agent-01-browser-testing",
          title: "Checkout purchase bug",
          severity: "critical",
          requiresConsequentialAction: true,
        },
        {
          id: "f-ssrf-redirect",
          sourceAgent: "agent-02-api-testing",
          title: "Redirect to metadata",
          severity: "critical",
          httpSpec: { url: `${baseUrl}/redirect-meta`, method: "GET", expectedStatus: [200] },
        },
      ],
      limits: { reproAttempts: 2, requestTimeoutMs: 250 },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });

    const byId = new Map(res.results.map((r) => [r.findingId, r]));
    assert.equal(res.overallStatus, "FAIL");
    assert.equal(byId.get("f-repro")?.status, "reproduced");
    assert.equal(byId.get("f-repro")?.reproducedCount, 2);
    assert.equal(byId.get("f-fixed")?.status, "not_reproduced");
    assert.equal(byId.get("f-flaky")?.status, "inconclusive");
    assert.equal(byId.get("f-timeout")?.status, "inconclusive");
    assert.equal(byId.get("f-delete-blocked")?.status, "blocked");
    assert.equal(byId.get("f-risky-blocked")?.status, "blocked");
    assert.equal(byId.get("f-ssrf-redirect")?.status, "blocked");

    const summary = formatBugVerificationSummary(res);
    assert.ok(summary.includes("reproduced=1"));
    assert.ok(formatBugVerificationJson(res).includes("f-repro"));
  });

  it("verifies duplicate candidates, malformed inputs, adapters, and fix verification comparisons", async () => {
    const res = await runBugVerification({
      authorization: { confirmed: true },
      findings: [
        {
          id: "dup-1",
          sourceAgent: "agent-06-security-privacy",
          title: "Missing CSP header on landing page",
          severity: "high",
          target: "https://example.com/",
          errorSignature: "missing-csp",
        },
        {
          id: "dup-2",
          sourceAgent: "agent-06-security-privacy",
          title: "Missing Content-Security-Policy header on landing page",
          severity: "high",
          target: "https://example.com/",
          errorSignature: "missing-csp",
        },
        {
          id: "distinct-title-only",
          sourceAgent: "agent-02-api-testing",
          title: "Missing CSP header on landing page",
          severity: "low",
          target: "https://other.example.com/api",
        },
        {
          id: "",
          sourceAgent: "bad",
          title: "Malformed",
          severity: "low",
        },
        {
          id: "hist-ok",
          sourceAgent: "agent-01-browser-testing",
          title: "Resolved legacy issue",
          severity: "low",
          history: [
            {
              runId: "prev-1",
              timestamp: "2026-12-01T00:00:00.000Z",
              status: "previously_resolved",
              summary: "Verified fixed in prev-1",
            },
          ],
        },
      ],
    });

    const byId = new Map(res.results.map((r) => [r.findingId, r]));
    assert.equal(byId.get("dup-1")?.status, "duplicate_candidate");
    assert.ok(byId.get("dup-1")?.duplicateCandidates.some((d) => d.findingId === "dup-2"));
    assert.equal(byId.get("distinct-title-only")?.duplicateCandidates.length, 0);
    assert.equal(byId.get("hist-ok")?.status, "previously_resolved");
    assert.equal(byId.get("invalid-3")?.status, "inconclusive");

    // Verify adapters & fix comparison
    assert.equal(evaluateFixComparison("reproduced", "not_reproduced"), "verified_fixed");
    assert.equal(evaluateFixComparison("reproduced", "reproduced"), "still_reproducible");
    assert.equal(evaluateFixComparison("not_reproduced", "reproduced"), "regressed");
    assert.equal(evaluateFixComparison("inconclusive", "not_reproduced"), "inconclusive");

    const adaptedSec = fromSecurityFinding({
      id: "s1",
      checkId: "missing-csp",
      title: "Missing CSP",
      target: "https://example.com/",
      category: "headers",
      severity: "high",
      disposition: "confirmed",
      status: "FAIL",
      confidence: "high",
      evidence: "absent",
      reproductionSteps: "GET /",
      impact: "XSS",
      remediation: "Add CSP",
    });
    assert.equal(adaptedSec.sourceAgent, "agent-06-security-privacy");
    const adaptedCode = fromCodeFinding(
      {
        id: "c1",
        ruleId: "unsafe-dynamic-eval",
        title: "eval()",
        category: "security",
        severity: "high",
        confidence: "high",
        disposition: "confirmed",
        status: "FAIL",
        filePath: "bad.ts",
        line: 1,
        column: 39,
        evidence: "eval(s)",
        explanation: "risk",
        conditions: "untrusted",
        remediation: "avoid eval",
        analyzer: "ts-ast",
        isAiAdvisory: false,
      },
      tempRepo
    );
    assert.equal(adaptedCode.mode, "code_static");
  });

  it("verifies static-code bugs via real Agent 7 and UI bugs via real Agent 1 Playwright", async () => {
    const res = await runBugVerification({
      authorization: { confirmed: true, scopeNote: "local-integration" },
      findings: [
        {
          id: "code-repro",
          sourceAgent: "agent-07-code-analysis",
          title: "eval() still present",
          severity: "high",
          codeSpec: { rootDir: tempRepo, filePath: "bad.ts", ruleId: "unsafe-dynamic-eval" },
        },
        {
          id: "code-clean",
          sourceAgent: "agent-07-code-analysis",
          title: "eval() removed from clean.ts",
          severity: "high",
          codeSpec: { rootDir: tempRepo, filePath: "clean.ts", ruleId: "unsafe-dynamic-eval" },
        },
        {
          id: "ui-repro",
          sourceAgent: "agent-01-browser-testing",
          title: "Missing expected heading",
          severity: "medium",
          browserSpec: {
            targetUrl: `${baseUrl}/ui-bug`,
            testCase: {
              id: "ui-check",
              name: "Expect fixed heading",
              description: "Expect heading text to be Fixed View",
              assertions: [{ type: "elementTextContains", selector: "h1", value: "Fixed View" }],
            },
          },
        },
      ],
      limits: { reproAttempts: 1, requestTimeoutMs: 5000 },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });

    const byId = new Map(res.results.map((r) => [r.findingId, r]));
    assert.equal(byId.get("code-repro")?.status, "reproduced");
    assert.equal(byId.get("code-clean")?.status, "not_reproduced");
    assert.equal(byId.get("ui-repro")?.status, "reproduced");
  });

  it("enforces authorization, retry caps, SSRF blocks, and tolerates crashing AI advisor", async () => {
    const unauth = await runBugVerification({
      authorization: { confirmed: false },
      findings: [],
    });
    assert.equal(unauth.overallStatus, "ERROR");
    assert.equal(unauth.runError?.code, "AUTHORIZATION_REQUIRED");

    const badCap = await runBugVerification({
      authorization: { confirmed: true },
      findings: [],
      limits: { reproAttempts: 99 },
    });
    assert.equal(badCap.overallStatus, "ERROR");

    const ssrf = await runBugVerification({
      authorization: { confirmed: true },
      findings: [
        {
          id: "meta",
          sourceAgent: "agent-02-api-testing",
          title: "Metadata probe",
          severity: "high",
          httpSpec: { url: "http://169.254.169.254/latest/meta-data/", expectedStatus: [200] },
        },
      ],
      options: { skipDnsLookup: true },
    });
    assert.equal(ssrf.results[0]?.status, "blocked");

    const crashingAdvisor = await runBugVerification({
      authorization: { confirmed: true },
      findings: [
        {
          id: "adv",
          sourceAgent: "agent-02-api-testing",
          title: "Healthy endpoint",
          severity: "low",
          httpSpec: { url: `${baseUrl}/healthy`, expectedStatus: [200] },
        },
      ],
      advisor: {
        name: "boom",
        async interpret() {
          throw new Error("advisor-down");
        },
      },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true, allowExternalAi: true },
    });
    assert.equal(crashingAdvisor.results[0]?.status, "not_reproduced");
  });

  it("runs CLI entrypoint end-to-end against temp config", async () => {
    const cfgPath = path.join(tempRepo, "qa-config.json");
    await writeFile(
      cfgPath,
      JSON.stringify({
        authorization: { confirmed: true },
        findings: [
          {
            id: "cli-ok",
            sourceAgent: "agent-02-api-testing",
            title: "Healthy check",
            severity: "low",
            httpSpec: { url: `${baseUrl}/healthy`, expectedStatus: [200] },
          },
        ],
        limits: { reproAttempts: 1 },
      }),
      "utf8"
    );

    const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            "--import",
            "tsx",
            "agents/bug-verification/src/cli.ts",
            "--config",
            cfgPath,
            "--allow-loopback",
            "--json",
          ],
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
    const parsed = JSON.parse(out.stdout);
    assert.equal(parsed.agent.slot, 8);
    assert.equal(parsed.results[0].status, "not_reproduced");
  });
});

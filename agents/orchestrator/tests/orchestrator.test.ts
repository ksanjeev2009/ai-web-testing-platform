/**
 * Automated unit, resilience, state-machine, and REAL multi-agent E2E integration tests
 * for Agent 10 — Master Orchestrator Agent.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AgentRegistry,
  InMemoryRunStore,
  MasterOrchestratorAgent,
  ORCHESTRATOR_AGENT_DESCRIPTOR,
  WorkflowStateMachine,
  createDefaultPlatformRegistry,
  formatOrchestratorSummary,
  runMasterOrchestration,
} from "../src/index.js";

let server: http.Server;
let baseUrl: string;
let tempRepo: string;

before(async () => {
  tempRepo = await mkdtemp(path.join(os.tmpdir(), "agent10-e2e-"));
  await writeFile(path.join(tempRepo, "unsafe.ts"), `export function run(x: string) { return eval(x); }\n`, "utf8");

  server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname === "/api/ok") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "healthy" }));
      return;
    }
    if (reqUrl.pathname === "/page") {
      res.writeHead(200, {
        "Content-Type": "text/html",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=()",
        "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
      });
      res.end("<!doctype html><html><body>ok</body></html>");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind server");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  await rm(tempRepo, { recursive: true, force: true });
});

describe("Agent 10 — Master Orchestrator Agent", () => {
  it("registers all 9 real specialist agents (slots 1–9) and conforms to slot 10 descriptor", () => {
    const agent = new MasterOrchestratorAgent();
    assert.equal(agent.descriptor.slot, 10);
    assert.equal(agent.descriptor, ORCHESTRATOR_AGENT_DESCRIPTOR);

    const reg = createDefaultPlatformRegistry();
    const list = reg.list();
    assert.equal(list.length, 9);
    assert.deepEqual(
      list.map((e) => e.descriptor.slot),
      [1, 2, 3, 4, 5, 6, 7, 8, 9]
    );
  });

  it("enforces strict workflow state machine transitions", () => {
    const fsm = new WorkflowStateMachine();
    assert.equal(fsm.state, "queued");
    assert.throws(() => fsm.transition("completed"), /Invalid workflow state transition/);
    fsm.transition("validating");
    fsm.transition("running");
    fsm.transition("completed");
    assert.throws(() => fsm.transition("running"), /Invalid workflow state transition/);
  });

  it("runs a REAL end-to-end multi-agent workflow: Agents 2 + 6 + 7 -> Agent 8 -> Agent 9", async () => {
    const store = new InMemoryRunStore();
    const res = await runMasterOrchestration(
      {
        projectId: "e2e-platform-test",
        authorization: { confirmed: true, scopeNote: "local-e2e-fixture" },
        tasks: [
          {
            agentId: "agent-02-api-testing",
            input: {
              targetUrl: baseUrl,
              serviceName: "local-api",
              authorization: { confirmed: true, scopeNote: "local-e2e-fixture" },
              testCases: [
                {
                  id: "health",
                  name: "Health OK",
                  description: "Check /api/ok",
                  method: "GET",
                  pathOrUrl: "/api/ok",
                  expectedStatus: 200,
                },
              ],
              options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
            },
          },
          {
            agentId: "agent-06-security-privacy",
            input: {
              targetUrl: `${baseUrl}/page`,
              authorization: { confirmed: true, scopeNote: "local-e2e-fixture" },
              options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
            },
          },
          {
            agentId: "agent-07-code-analysis",
            input: {
              rootDir: tempRepo,
              projectName: "temp-e2e-repo",
              authorization: { confirmed: true, scopeNote: "local-e2e-fixture" },
            },
          },
        ],
        options: {
          runVerification: true,
          runReporting: true,
          allowLoopbackForLocalTesting: true,
          skipDnsLookup: true,
          idempotencyKey: "e2e-key-001",
        },
      },
      { store }
    );

    assert.equal(res.workflowState, "completed_with_warnings");
    assert.equal(res.overallStatus, "FAIL"); // Agent 7 detected eval()!
    assert.ok(res.collectedFindings.some((f) => f.sourceAgent === "agent-07-code-analysis"));
    assert.ok(res.verificationResult, "Agent 8 must execute on collected findings");
    assert.ok(res.reportResult, "Agent 9 must generate final report");
    assert.equal(res.reportResult.schemaVersion, "1.0.0");

    // Verify idempotency returns original run without re-executing
    const dup = await runMasterOrchestration(
      {
        projectId: "e2e-platform-test",
        authorization: { confirmed: true },
        tasks: [],
        options: { idempotencyKey: "e2e-key-001" },
      },
      { store }
    );
    assert.equal(dup.deduplicatedFromRunId, res.runId);
    assert.ok(formatOrchestratorSummary(res).includes("completed_with_warnings"));
  });

  it("handles retries, timeouts, crashes, partial completion, and Agent 8/9 failure isolation (mocked)", async () => {
    const reg = new AgentRegistry();
    let flakyCalls = 0;
    reg.register({
      descriptor: { id: "mock-flaky", name: "Flaky", version: "1", slot: 1, description: "", capabilities: [] },
      dependencies: [],
      available: true,
      retrySafe: true,
      async invoke() {
        flakyCalls += 1;
        if (flakyCalls === 1) throw new Error("transient");
        return { overallStatus: "PASS" };
      },
    });
    reg.register({
      descriptor: { id: "mock-timeout", name: "Slow", version: "1", slot: 2, description: "", capabilities: [] },
      dependencies: [],
      available: true,
      retrySafe: false,
      invoke: () => new Promise((resolve) => setTimeout(() => resolve({ overallStatus: "PASS" }), 500)),
    });
    reg.register({
      descriptor: { id: "agent-08-bug-verification", name: "BrokenQA", version: "1", slot: 8, description: "", capabilities: [] },
      dependencies: [],
      available: true,
      retrySafe: false,
      async invoke() {
        throw new Error("qa-crash");
      },
    });
    reg.register({
      descriptor: { id: "agent-09-reporting", name: "BrokenRep", version: "1", slot: 9, description: "", capabilities: [] },
      dependencies: [],
      available: true,
      retrySafe: false,
      async invoke() {
        throw new Error("rep-crash");
      },
    });

    const res = await runMasterOrchestration(
      {
        projectId: "mock-resilience",
        authorization: { confirmed: true },
        tasks: [
          { agentId: "mock-flaky", input: {} },
          { agentId: "mock-timeout", input: {}, timeoutMs: 120 },
        ],
        extraFindings: [
          { id: "e1", sourceAgent: "mock-flaky", title: "Synthetic", severity: "low" },
        ],
        limits: { maxRetriesPerAgent: 1, maxConcurrency: 2 },
      },
      { registry: reg }
    );

    assert.equal(flakyCalls, 2);
    assert.equal(res.workflowState, "completed_with_warnings");
    assert.equal(res.verificationResult, undefined);
    assert.equal(res.reportResult, undefined);
    assert.ok(res.warnings.some((w) => w.includes("Agent 8 verification failed")));
    assert.ok(res.warnings.some((w) => w.includes("Agent 9 report generation failed")));
  });

  it("rejects unauthorized runs, unknown agents, and honors AbortSignal cancellation", async () => {
    const unauth = await runMasterOrchestration({
      projectId: "p",
      authorization: { confirmed: false },
      tasks: [],
    });
    assert.equal(unauth.workflowState, "failed");
    assert.equal(unauth.runError?.code, "AUTHORIZATION_REQUIRED");

    const unknown = await runMasterOrchestration({
      projectId: "p",
      authorization: { confirmed: true },
      tasks: [{ agentId: "agent-99-ghost", input: {} }],
    });
    assert.equal(unknown.workflowState, "failed");
    assert.equal(unknown.runError?.code, "UNKNOWN_AGENT");

    const ac = new AbortController();
    ac.abort();
    const cancelled = await runMasterOrchestration({
      projectId: "p",
      authorization: { confirmed: true },
      tasks: [],
      options: { signal: ac.signal },
    });
    assert.equal(cancelled.workflowState, "cancelled");
    assert.equal(cancelled.overallStatus, "SKIPPED");
  });

  it("lists all 9 registered specialist agents via CLI --list-agents", async () => {
    const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", "agents/orchestrator/src/cli.ts", "--list-agents"],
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
    assert.ok(out.stdout.includes("Slot 1: agent-01-browser-testing"));
    assert.ok(out.stdout.includes("Slot 9: agent-09-reporting"));
  });
});

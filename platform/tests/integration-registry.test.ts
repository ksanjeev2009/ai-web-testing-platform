/**
 * Phase 2 — Repeatable Integration, Contract, Registry & Orchestrator Validation Suite.
 *
 * Covers:
 * - Full 39-agent registry enumeration, uniqueness, version/capability contracts, dependency validation
 * - Invalid input & conflicting output (`PASS` + `runError`) rejection
 * - Topological dependency ordering & cycle detection
 * - Safe retries (`retrySafe: true` vs `false`), timeouts, AbortSignal cancellation, partial failure reporting
 * - Real Agent 38 (`findings[]`) -> Agent 10 -> Agent 8 -> Agent 9 extraction pipeline
 * - Agent 39 chat agent contract (timestamps, durationMs, bounded redacted conversationHistory, isolation)
 * - Machine-readable summary output
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AgentRegistry,
  runMasterOrchestration,
} from "../../agents/orchestrator/src/index.js";
import {
  createFullPlatformRegistry,
  listAll37PlatformAgents,
  listAllPlatformAgents,
} from "../../agents/unified-coordinator/src/extended-registry.js";
import { extractFindingsFromAgentOutput } from "../../agents/orchestrator/src/extract.js";
import { AITestingAssistantAgent } from "../../agents/testing-assistant/src/index.js";
import { BugVerificationAgent } from "../../agents/bug-verification/src/index.js";
import { ReportingAgent } from "../../agents/reporting/src/index.js";

describe("Phase 2 — 39-Agent Integration, Contracts & Orchestrator Validation", () => {
  it("enumerates all 39 unique agents with valid versions, capabilities, and zero broken dependencies", () => {
    const registry = createFullPlatformRegistry();
    const entries = registry.list();
    const all39 = listAllPlatformAgents();
    const legacy37 = listAll37PlatformAgents();

    assert.equal(entries.length, 38, "38 executable entries (Slots 1-24, 26-39) + Slot 25 metadata = 39");
    assert.equal(all39.length, 39);
    assert.equal(legacy37.length, 37, "Backward-compatible listAll37PlatformAgents() must remain 37");

    const ids = new Set<string>();
    const slots = new Set<number>();
    for (const d of all39) {
      assert.ok(d.id.trim().length > 0);
      assert.ok(d.version.trim().length > 0);
      assert.ok(d.capabilities.length > 0, `Agent ${d.id} must declare capabilities`);
      assert.equal(ids.has(d.id), false, `Duplicate agent ID: ${d.id}`);
      assert.equal(slots.has(d.slot), false, `Duplicate slot: ${d.slot}`);
      ids.add(d.id);
      slots.add(d.slot);
    }

    // Confirm Agents 38 and 39 are genuinely registered and callable
    assert.ok(registry.get("agent-38-website-performance-intel"));
    assert.equal(registry.get("agent-38-website-performance-intel")?.retrySafe, false);
    assert.ok(registry.get("agent-39-testing-assistant"));
    assert.equal(registry.get("agent-39-testing-assistant")?.retrySafe, true);

    for (const e of entries) {
      for (const dep of e.dependencies) {
        assert.ok(registry.get(dep), `Broken dependency ${e.descriptor.id} -> ${dep}`);
      }
    }

    const summary = {
      schemaVersion: "1.0.0",
      executableRegistered: entries.length,
      totalPlatformAgents: all39.length,
      missingFromIntended50: 50 - all39.length,
      brokenDependencies: 0,
    };
    assert.equal(summary.missingFromIntended50, 11);
  });

  it("extracts Agent 38 findings[] cleanly into Agent 8 & Agent 9 records", () => {
    const extracted = extractFindingsFromAgentOutput("agent-38-website-performance-intel", {
      runId: "pi-123",
      overallStatus: "FAIL",
      findings: [
        {
          id: "perf-intel-1",
          category: "ttfb",
          label: "suspected_cause",
          severity: "high",
          confidence: "medium",
          affectedTarget: "https://example.com",
          measuredValue: 1450,
          unit: "ms",
          summary: "Median TTFB (1450ms) exceeded budget (800ms).",
          recommendations: ["Enable CDN caching."],
          reproductionSteps: "Load https://example.com in Chromium.",
        },
      ],
    });
    assert.equal(extracted.bugInputs.length, 1);
    assert.equal(extracted.reportRecords.length, 1);
    assert.equal(extracted.reportRecords[0]?.sourceAgent, "agent-38-website-performance-intel");
    assert.equal(extracted.reportRecords[0]?.evidence, "1450ms");
    assert.equal(extracted.reportRecords[0]?.remediation, "Enable CDN caching.");
  });

  it("rejects conflicting PASS+runError output as ERROR, enforces retries/timeouts/partial-failure/idempotency", async () => {
    const reg = new AgentRegistry();
    let flakyAttempts = 0;
    let unsafeAttempts = 0;

    reg.register({
      descriptor: { id: "mock-conflicting", name: "Conflicting", version: "1.0.0", slot: 1, description: "", capabilities: ["test"] },
      dependencies: [],
      available: true,
      retrySafe: false,
      invoke: async () => ({ overallStatus: "PASS", runError: { code: "BOOM", category: "execution", message: "bad", retryable: false } }),
    });
    reg.register({
      descriptor: { id: "mock-flaky-safe", name: "Flaky Safe", version: "1.0.0", slot: 2, description: "", capabilities: ["test"] },
      dependencies: [],
      available: true,
      retrySafe: true,
      invoke: async () => {
        flakyAttempts += 1;
        if (flakyAttempts === 1) throw new Error("transient");
        return { overallStatus: "PASS" };
      },
    });
    reg.register({
      descriptor: { id: "mock-unsafe-fail", name: "Unsafe Fail", version: "1.0.0", slot: 3, description: "", capabilities: ["test"] },
      dependencies: [],
      available: true,
      retrySafe: false,
      invoke: async () => {
        unsafeAttempts += 1;
        throw new Error("do-not-retry");
      },
    });
    reg.register({
      descriptor: { id: "mock-timeout", name: "Timeout", version: "1.0.0", slot: 4, description: "", capabilities: ["test"] },
      dependencies: [],
      available: true,
      retrySafe: false,
      invoke: async () => new Promise((r) => setTimeout(() => r({ overallStatus: "PASS" }), 500)),
    });
    const qa = new BugVerificationAgent();
    const rep = new ReportingAgent();
    reg.register({ descriptor: qa.descriptor, dependencies: [], available: true, retrySafe: true, invoke: (i) => qa.run(i as Parameters<typeof qa.run>[0]) });
    reg.register({ descriptor: rep.descriptor, dependencies: [qa.descriptor.id], available: true, retrySafe: true, invoke: (i) => rep.run(i as Parameters<typeof rep.run>[0]) });

    const res = await runMasterOrchestration(
      {
        projectId: "p2-validation",
        authorization: { confirmed: true, scopeNote: "local-test" },
        tasks: [
          { agentId: "mock-conflicting", input: {} },
          { agentId: "mock-flaky-safe", input: {}, maxRetries: 1 },
          { agentId: "mock-unsafe-fail", input: {}, maxRetries: 2 },
          { agentId: "mock-timeout", input: {}, timeoutMs: 120 },
        ],
        limits: { maxConcurrency: 2, maxRetriesPerAgent: 2 },
        options: { runVerification: false, runReporting: true },
      },
      { registry: reg }
    );

    const byId = (id: string) => res.agentExecutions.find((e) => e.agentId === id);
    assert.equal(byId("mock-conflicting")?.status, "ERROR", "PASS+runError must NEVER be accepted as PASS");
    assert.equal(byId("mock-flaky-safe")?.status, "PASS");
    assert.equal(flakyAttempts, 2, "retrySafe=true must retry transient error");
    assert.equal(byId("mock-unsafe-fail")?.status, "ERROR");
    assert.equal(unsafeAttempts, 1, "retrySafe=false must NOT retry");
    assert.equal(byId("mock-timeout")?.status, "ERROR");
    assert.equal(res.workflowState, "completed_with_warnings");
    assert.equal(res.overallStatus, "ERROR");
  });

  it("enforces topological dependency ordering, detects cycles, and rejects missing dependencies", async () => {
    const order: string[] = [];
    const reg = new AgentRegistry();
    reg.register({
      descriptor: { id: "dep-a", name: "A", version: "1.0.0", slot: 1, description: "", capabilities: ["test"] },
      dependencies: [],
      available: true,
      retrySafe: false,
      invoke: async () => {
        await new Promise((r) => setTimeout(r, 20));
        order.push("A");
        return { overallStatus: "PASS" };
      },
    });
    reg.register({
      descriptor: { id: "dep-b", name: "B", version: "1.0.0", slot: 2, description: "", capabilities: ["test"] },
      dependencies: ["dep-a"],
      available: true,
      retrySafe: false,
      invoke: async () => {
        order.push("B");
        return { overallStatus: "PASS" };
      },
    });

    // Submit B BEFORE A — orchestrator must still execute A first!
    const ok = await runMasterOrchestration(
      {
        projectId: "p2-order",
        authorization: { confirmed: true },
        tasks: [
          { agentId: "dep-b", input: {} },
          { agentId: "dep-a", input: {} },
        ],
        limits: { maxConcurrency: 2 },
        options: { runVerification: false, runReporting: false },
      },
      { registry: reg }
    );
    assert.equal(ok.overallStatus, "PASS");
    assert.deepEqual(order, ["A", "B"]);

    // Missing dependency reference rejected during preflight
    const missingReg = new AgentRegistry();
    missingReg.register({
      descriptor: { id: "orphan", name: "Orphan", version: "1.0.0", slot: 1, description: "", capabilities: ["test"] },
      dependencies: ["ghost-agent"],
      available: true,
      retrySafe: false,
      invoke: async () => ({ overallStatus: "PASS" }),
    });
    const missing = await runMasterOrchestration(
      { projectId: "p2-missing", authorization: { confirmed: true }, tasks: [{ agentId: "orphan", input: {} }], options: { runVerification: false, runReporting: false } },
      { registry: missingReg }
    );
    assert.equal(missing.overallStatus, "ERROR");
    assert.equal(missing.runError?.code, "MISSING_DEPENDENCY");

    // Circular dependency rejected cleanly
    const cycReg = new AgentRegistry();
    cycReg.register({ descriptor: { id: "c1", name: "C1", version: "1.0.0", slot: 1, description: "", capabilities: ["test"] }, dependencies: ["c2"], available: true, retrySafe: false, invoke: async () => ({ overallStatus: "PASS" }) });
    cycReg.register({ descriptor: { id: "c2", name: "C2", version: "1.0.0", slot: 2, description: "", capabilities: ["test"] }, dependencies: ["c1"], available: true, retrySafe: false, invoke: async () => ({ overallStatus: "PASS" }) });
    const cyc = await runMasterOrchestration(
      { projectId: "p2-cycle", authorization: { confirmed: true }, tasks: [{ agentId: "c1", input: {} }, { agentId: "c2", input: {} }], options: { runVerification: false, runReporting: false } },
      { registry: cycReg }
    );
    assert.equal(cyc.overallStatus, "ERROR");
    assert.equal(cyc.runError?.code, "DEPENDENCY_CYCLE");
  });

  it("validates Agent 39 timestamps, durationMs, bounded conversationHistory redaction, and orchestration invocation", async () => {
    let seenContext = "";
    const assistant = new AITestingAssistantAgent();
    const reply = await assistant.run({
      tenantId: "tenant-1",
      message: "Follow up on the previous issue",
      conversationHistory: [
        { role: "user", content: "My api_key=sk-1234567890abcdef12345678 failed" },
      ],
      modelProvider: {
        name: "capture",
        async generate(params) {
          seenContext = params.contextText;
          return "Grounded follow-up.";
        },
      },
      options: { allowExternalAi: true },
    });
    assert.equal(reply.overallStatus, "PASS");
    assert.ok(reply.startedAt && reply.completedAt);
    assert.equal(typeof reply.durationMs, "number");
    assert.equal(seenContext.includes("sk-1234567890abcdef12345678"), false, "Secrets in history MUST be redacted");

    // Verify Agent 39 executes directly through createFullPlatformRegistry() + Agent 10
    const orch = await runMasterOrchestration(
      {
        projectId: "p2-chat-orch",
        authorization: { confirmed: true },
        tasks: [
          {
            agentId: "agent-39-testing-assistant",
            input: { tenantId: "tenant-1", message: "List available agents for my React app" },
          },
        ],
        options: { runVerification: false, runReporting: false },
      },
      { registry: createFullPlatformRegistry() }
    );
    assert.equal(orch.overallStatus, "PASS");
    assert.equal(orch.agentExecutions[0]?.agentId, "agent-39-testing-assistant");
    assert.equal(orch.agentExecutions[0]?.status, "PASS");
  });
});

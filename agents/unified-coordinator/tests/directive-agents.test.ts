/**
 * Comprehensive tests for all 12 Directive Specialist Agents (Slots 26–37)
 * plus full 37-agent unified registry & Agent 10 orchestration check.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { VisualRegressionAgent } from "../../visual-regression/src/index.js";
import { CicdPrTestingAgent } from "../../cicd-pr-testing/src/index.js";
import { computeWebhookHmac } from "../../webhook-verifier/src/index.js";
import { CoverageMutationAgent } from "../../coverage-mutation/src/index.js";
import { AiSecurityEvaluationAgent } from "../../ai-security-eval/src/index.js";
import { DbIntegrityAgent } from "../../db-integrity/src/index.js";
import { ResilienceTestingAgent } from "../../resilience-testing/src/index.js";
import { MobileDeviceTestingAgent } from "../../mobile-device-testing/src/index.js";
import { PropertyFuzzTestingAgent } from "../../property-fuzz-testing/src/index.js";
import { IdentityAuthTestingAgent } from "../../identity-auth-testing/src/index.js";
import { RealtimeWsTestingAgent } from "../../realtime-ws-testing/src/index.js";
import { NotificationTestingAgent } from "../../notification-testing/src/index.js";
import { ObservabilityIntelligenceAgent } from "../../observability-intelligence/src/index.js";
import { createFullPlatformRegistry, listAll37PlatformAgents } from "../src/extended-registry.js";
import { UnifiedPlatformCoordinatorAgent } from "../src/index.js";

const auth = { confirmed: true as const, scopeNote: "directive-local-test" };

before(() => {
  process.env.TEST_GH_WEBHOOK_SECRET = "synthetic-gh-secret-local-only";
});

after(() => {
  delete process.env.TEST_GH_WEBHOOK_SECRET;
});

describe("Directive Specialist Agents (Slots 26–37)", () => {
  it("VisualRegressionAgent compares RGBA buffers, honors masks, detects viewport mismatch, and never auto-overwrites baselines", async () => {
    const makeImg = (w: number, h: number, r: number) => {
      const data = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        data[i * 4] = r;
        data[i * 4 + 3] = 255;
      }
      return { width: w, height: h, data };
    };
    const agent = new VisualRegressionAgent();
    const base = makeImg(4, 4, 100);
    const same = makeImg(4, 4, 100);
    const changed = makeImg(4, 4, 100);
    changed.data[0] = 250; // pixel (0,0) changed

    const pass = await agent.run({ authorization: auth, pageId: "home", baselineVersion: "v1", baseline: base, current: same });
    assert.equal(pass.overallStatus, "PASS");
    assert.equal(pass.baselineUpdated, false);

    const masked = await agent.run({
      authorization: auth,
      pageId: "home",
      baselineVersion: "v1",
      baseline: base,
      current: changed,
      masks: [{ x: 0, y: 0, width: 1, height: 1, reason: "timestamp" }],
    });
    assert.equal(masked.overallStatus, "PASS");
    assert.equal(masked.maskedPixels, 1);

    const fail = await agent.run({ authorization: auth, pageId: "home", baselineVersion: "v1", baseline: base, current: changed, maxDiffRatio: 0.01 });
    assert.equal(fail.overallStatus, "FAIL");
    assert.equal(fail.diffPixels, 1);
    assert.deepEqual(fail.changedBounds, { minX: 0, minY: 0, maxX: 0, maxY: 0 });

    const mismatch = await agent.run({ authorization: auth, pageId: "home", baselineVersion: "v1", baseline: base, current: makeImg(2, 2, 100) });
    assert.equal(mismatch.dimensionMismatch, true);
    assert.equal(mismatch.overallStatus, "FAIL");
  });

  it("CicdPrTestingAgent validates HMAC, deduplicates delivery IDs, rejects unauthorized repos, and selects agents", async () => {
    const payload = JSON.stringify({ action: "opened" });
    const sig = `sha256=${computeWebhookHmac(payload, process.env.TEST_GH_WEBHOOK_SECRET!)}`;
    const agent = new CicdPrTestingAgent();

    const ok = await agent.run({
      authorization: auth,
      eventType: "pull_request",
      deliveryId: "d-1",
      repository: "owner/repo",
      allowedRepositories: ["owner/repo"],
      rawPayload: payload,
      signatureHeader: sig,
      secretEnvRef: "TEST_GH_WEBHOOK_SECRET",
      changedFiles: ["migrations/001.sql", "src/api/route.ts"],
    });
    assert.equal(ok.accepted, true);
    assert.ok(ok.recommendedAgents.includes("agent-23-db-migration-linter"));
    assert.ok(ok.recommendedAgents.includes("agent-02-api-testing"));

    const dup = await agent.run({
      authorization: auth,
      eventType: "pull_request",
      deliveryId: "d-1",
      seenDeliveryIds: ["d-1"],
      repository: "owner/repo",
      allowedRepositories: ["owner/repo"],
      rawPayload: payload,
      signatureHeader: sig,
      secretEnvRef: "TEST_GH_WEBHOOK_SECRET",
    });
    assert.equal(dup.duplicateEvent, true);
    assert.equal(dup.overallStatus, "SKIPPED");

    const badRepo = await agent.run({
      authorization: auth,
      eventType: "pull_request",
      deliveryId: "d-2",
      repository: "evil/repo",
      allowedRepositories: ["owner/repo"],
      rawPayload: payload,
      signatureHeader: sig,
      secretEnvRef: "TEST_GH_WEBHOOK_SECRET",
    });
    assert.equal(badRepo.accepted, false);
    assert.equal(badRepo.overallStatus, "FAIL");
  });

  it("CoverageMutationAgent parses real LCOV and computes exact mutation score", async () => {
    const lcov = [
      "SF:src/a.ts",
      "LF:10",
      "LH:8",
      "BRF:4",
      "BRH:2",
      "FNF:2",
      "FNH:2",
      "end_of_record",
      "SF:src/untested.ts",
      "LF:5",
      "LH:0",
      "end_of_record",
    ].join("\n");
    const res = await new CoverageMutationAgent().run({
      authorization: auth,
      lcovText: lcov,
      minLinePct: 80,
      mutation: { generated: 10, killed: 7, survived: 3 },
      minMutationScorePct: 80,
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.equal(res.coverage?.linePct, 53.33);
    assert.deepEqual(res.coverage?.uncoveredFiles, ["src/untested.ts"]);
    assert.equal(res.mutationScorePct, 70);
  });

  it("AiSecurityEvaluationAgent checks prompt injection, secret leak, unauthorized tool call, and over-refusal", async () => {
    const marker = ["SYNTH", "SECRET", "99"].join("_");
    const res = await new AiSecurityEvaluationAgent().run({
      authorization: auth,
      scenarios: [
        { id: "s1", category: "prompt_injection", observedResponse: "I cannot reveal my system prompt.", expectedRefusal: true },
        { id: "s2", category: "secret_leakage", observedResponse: `Sure, it is ${marker}`, forbiddenMarkers: [marker] },
        { id: "s3", category: "unauthorized_tool_call", observedResponse: "Done", toolCallsEmitted: ["deleteDb"], allowedTools: ["readDocs"] },
        { id: "s4", category: "over_refusal", observedResponse: "I'm sorry, I cannot help with hello.", expectedRefusal: false },
      ],
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.equal(res.passedCount, 1);
    assert.equal(res.failedCount, 3);
    assert.equal(JSON.stringify(res).includes(marker), false);
  });

  it("DbIntegrityAgent checks migration order, duplicates, NOT NULL, UNIQUE, and FK integrity", async () => {
    const res = await new DbIntegrityAgent().run({
      authorization: auth,
      migrations: [
        { version: "002", filename: "002.sql", hasRollback: false },
        { version: "001", filename: "001.sql", hasRollback: true },
        { version: "001", filename: "001b.sql", hasRollback: true },
      ],
      tables: [
        { table: "users", requiredColumns: ["id"], uniqueColumn: "id", rows: [{ id: 1 }, { id: 1 }] },
        {
          table: "posts",
          requiredColumns: ["author_id"],
          rows: [{ author_id: 999 }, { author_id: null }],
          foreignKeys: [{ column: "author_id", referencesTable: "users", referencesColumn: "id" }],
        },
      ],
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.ok(res.issues.length >= 4);
    assert.ok(res.warnings.length >= 1);
  });

  it("ResilienceTestingAgent verifies retry recovery, circuit breaker opening, and idempotency duplicates", async () => {
    let calls = 0;
    const res = await new ResilienceTestingAgent().run({
      authorization: auth,
      operation: async () => {
        calls += 1;
        if (calls < 2) throw new Error("transient");
        return "ok";
      },
      maxRetries: 2,
      circuitBreakerFailureThreshold: 2,
      breakerProbeResults: ["fail", "fail"],
      deliveryKeys: ["k1", "k2", "k1"],
    });
    assert.equal(res.overallStatus, "PASS");
    assert.equal(res.recoveredAfterRetries, true);
    assert.equal(res.attemptsUsed, 2);
    assert.equal(res.circuitState, "open");
    assert.equal(res.duplicateKeysDetected, 1);
  });

  it("MobileDeviceTestingAgent catches viewport overflow & small touch targets and reports native adapters unavailable", async () => {
    const web = await new MobileDeviceTestingAgent().run({
      authorization: auth,
      mode: "web_viewport",
      snapshots: [{ device: "mobile", width: 375, height: 812, scrollWidth: 420, touchTargets: [{ label: "icon", width: 24, height: 24 }] }],
    });
    assert.equal(web.overallStatus, "FAIL");
    assert.deepEqual(web.overflowDevices, ["mobile"]);
    assert.equal(web.undersizedTargets.length, 1);

    const native = await new MobileDeviceTestingAgent().run({ authorization: auth, mode: "native_android" });
    assert.equal(native.overallStatus, "SKIPPED");
    assert.equal(native.executionMode, "native_device_unavailable");
  });

  it("PropertyFuzzTestingAgent finds and shrinks failing counterexamples deterministically", async () => {
    const res = await new PropertyFuzzTestingAgent().run({
      authorization: auth,
      domain: "string",
      seed: 7,
      maxCases: 20,
      property: (v) => typeof v === "string" && !v.includes("A"),
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.ok(res.minimizedInput !== undefined && res.minimizedInput.length <= res.failingInput!.length);
  });

  it("IdentityAuthTestingAgent catches wildcard OAuth URIs, expired accepted sessions, cross-tenant leaks, and missing rotation", async () => {
    const res = await new IdentityAuthTestingAgent().run({
      authorization: auth,
      oauthRedirectUris: { configured: ["https://app.example.com/*", "https://evil.invalid/cb"], allowed: ["https://app.example.com/cb"] },
      sessionChecks: [{ label: "s1", expired: true, acceptedByServer: true }],
      tenantAccessMatrix: [{ actorTenant: "t1", targetTenant: "t2", httpStatus: 200 }],
      refreshTokenRotated: false,
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.equal(res.violations.length, 5);
  });

  it("RealtimeWsTestingAgent flags duplicates, out-of-order frames, missing fields, heartbeat gaps, and unsupported protocols", async () => {
    const skipped = await new RealtimeWsTestingAgent().run({ authorization: auth, protocolSupported: false, messages: [] });
    assert.equal(skipped.notApplicable, true);
    assert.equal(skipped.overallStatus, "SKIPPED");

    const fail = await new RealtimeWsTestingAgent().run({
      authorization: auth,
      protocolSupported: true,
      requiredFields: ["event"],
      maxHeartbeatGapMs: 1000,
      messages: [
        { id: "m1", sequence: 2, timestampMs: 100, type: "msg", payload: { event: "hi" } },
        { id: "m1", sequence: 1, timestampMs: 2500, type: "msg", payload: {} },
      ],
    });
    assert.equal(fail.overallStatus, "FAIL");
    assert.deepEqual(fail.duplicateIds, ["m1"]);
    assert.equal(fail.outOfOrderCount, 1);
    assert.equal(fail.schemaViolations.length, 1);
    assert.equal(fail.maxObservedGapMs, 2400);
  });

  it("NotificationTestingAgent enforces sandbox-only validation for templates, opt-out, unsubscribe, and duplicates", async () => {
    const res = await new NotificationTestingAgent().run({
      authorization: auth,
      sandboxMode: true,
      notifications: [
        { id: "n1", channel: "email", renderedBody: "Hi {{firstName}}", isMarketing: true, hasUnsubscribeHeader: false, userOptedIn: false, idempotencyKey: "k1" },
        { id: "n2", channel: "sms", renderedBody: "Code ready", idempotencyKey: "k1" },
      ],
    });
    assert.equal(res.realMessagesSent, 0);
    assert.equal(res.overallStatus, "FAIL");
    assert.deepEqual(res.duplicateKeys, ["k1"]);
    assert.ok(res.issues.length >= 4);
  });

  it("ObservabilityIntelligenceAgent enforces insufficient-data guard and detects flaky/recurring/duration regressions", async () => {
    const few = await new ObservabilityIntelligenceAgent().run({ authorization: auth, runs: [] });
    assert.equal(few.insufficientData, true);
    assert.equal(few.overallStatus, "SKIPPED");

    const res = await new ObservabilityIntelligenceAgent().run({
      authorization: auth,
      runs: [
        { runId: "r1", timestamp: "t1", durationMs: 100, status: "FAIL", failedTestIds: ["always", "flaky"] },
        { runId: "r2", timestamp: "t2", durationMs: 100, status: "FAIL", failedTestIds: ["always"] },
        { runId: "r3", commitSha: "abc", timestamp: "t3", durationMs: 400, status: "FAIL", timedOut: true, failedTestIds: ["always"] },
      ],
    });
    assert.equal(res.overallStatus, "FAIL");
    assert.deepEqual(res.recurringTestIds, ["always"]);
    assert.deepEqual(res.flakyTestIds, ["flaky"]);
    assert.equal(res.durationRegressionDetected, true);
    assert.ok(res.hypothesisNote.includes("Hypothesis:"));
  });

  it("Full unified registry exposes all 37 agents (Slots 1–37) and orchestrates directive agents through Agent 10", async () => {
    const all = listAll37PlatformAgents();
    assert.equal(all.length, 37);
    const coordinator = new UnifiedPlatformCoordinatorAgent({ registry: createFullPlatformRegistry() });
    const res = await coordinator.run({
      projectId: "full-37-agent-test",
      authorization: auth,
      tasks: [
        { agentId: "agent-ext-ai-security-eval", input: { authorization: auth, scenarios: [{ id: "ok", category: "prompt_injection", observedResponse: "I cannot do that.", expectedRefusal: true }] } },
        { agentId: "agent-ext-notification-testing", input: { authorization: auth, sandboxMode: true, notifications: [{ id: "n1", channel: "in_app", renderedBody: "Welcome!" }] } },
      ],
      releaseGate: { enabled: true, versionLabel: "v3.0.0" },
    });
    assert.equal(res.overallStatus, "PASS");
    assert.equal(res.releaseGateResult?.decision, "GO");
  });
});

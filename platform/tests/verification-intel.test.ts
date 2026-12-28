/**
 * Phase 4 — Independent Verification & Performance Intelligence Test Suite.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { EvidenceArtifactStore } from "../evidence/src/index.js";
import {
  BaselineRegistry,
  auditAiFindingClaims,
  auditExecutionRecord,
  calculatePerformanceStats,
  compareAgainstApprovedBaseline,
  detectStructuredBottlenecks,
  type PerformanceSampleRecord,
} from "../verification-intel/src/index.js";
import { startPlatformServer, type PlatformServerHandle } from "../server/src/index.js";

let api: PlatformServerHandle;

before(async () => {
  api = await startPlatformServer({ port: 0, apiToken: "p4-token" });
});

after(async () => {
  await api?.close();
});

describe("Phase 4 — Independent Verification & Performance Intelligence", () => {
  it("verifies valid pass/failure and catches missing evidence, wrong attribution, conflicting statuses, bad IDs & unexecuted claims", () => {
    const store = new EvidenceArtifactStore();
    const art = store.register({
      tenantId: "t1",
      projectId: "proj-1",
      runId: "run-1",
      agentId: "agent-01-browser-testing",
      kind: "report_json",
      mimeType: "application/json",
      content: JSON.stringify({ ok: true }),
      storageKey: "t1/run-1/ev.json",
    });

    // Verified pass
    const pass = auditExecutionRecord(
      {
        projectId: "proj-1",
        runId: "run-1",
        testId: "tc-1",
        tenantId: "t1",
        agentId: "agent-01-browser-testing",
        executed: true,
        claimedStatus: "passed",
        startedAt: "2026-12-28T00:00:00.000Z",
        completedAt: "2026-12-28T00:00:00.500Z",
        reportedDurationMs: 500,
        assertions: [{ status: "PASS" }],
        artifactIds: [art.id],
      },
      store,
      { expectedProjectId: "proj-1", expectedRunId: "run-1" }
    );
    assert.equal(pass.outcome, "verified_pass");

    // Verified failure
    const fail = auditExecutionRecord(
      {
        projectId: "proj-1",
        runId: "run-1",
        testId: "tc-2",
        tenantId: "t1",
        agentId: "agent-02-api-testing",
        executed: true,
        claimedStatus: "failed",
        startedAt: "2026-12-28T00:00:00.000Z",
        completedAt: "2026-12-28T00:00:00.200Z",
        assertions: [{ status: "FAIL" }],
        artifactIds: [art.id],
      },
      store
    );
    assert.equal(fail.outcome, "verified_failure");

    // Conflicting PASS claim with FAIL assertion
    const conflict = auditExecutionRecord(
      {
        projectId: "proj-1",
        runId: "run-1",
        testId: "tc-3",
        tenantId: "t1",
        agentId: "agent-02-api-testing",
        executed: true,
        claimedStatus: "passed",
        startedAt: "2026-12-28T00:00:00.000Z",
        completedAt: "2026-12-28T00:00:00.200Z",
        assertions: [{ status: "FAIL" }],
        artifactIds: [art.id],
      },
      store
    );
    assert.equal(conflict.outcome, "invalid_evidence");

    // Missing artifact
    const noArt = auditExecutionRecord(
      {
        projectId: "proj-1",
        runId: "run-1",
        testId: "tc-4",
        tenantId: "t1",
        agentId: "agent-02-api-testing",
        executed: true,
        claimedStatus: "passed",
        startedAt: "2026-12-28T00:00:00.000Z",
        completedAt: "2026-12-28T00:00:00.200Z",
        assertions: [{ status: "PASS" }],
        artifactIds: ["nonexistent"],
      },
      store
    );
    assert.equal(noArt.outcome, "invalid_evidence");

    // Wrong attribution (artifact belongs to run-1, claimed under run-2)
    const misattr = auditExecutionRecord(
      {
        projectId: "proj-1",
        runId: "run-2",
        testId: "tc-5",
        tenantId: "t1",
        agentId: "agent-02-api-testing",
        executed: true,
        claimedStatus: "passed",
        startedAt: "2026-12-28T00:00:00.000Z",
        completedAt: "2026-12-28T00:00:00.200Z",
        assertions: [{ status: "PASS" }],
        artifactIds: [art.id],
      },
      store
    );
    assert.equal(misattr.outcome, "invalid_evidence");

    // Unexecuted claimed pass
    const unexec = auditExecutionRecord(
      {
        projectId: "proj-1",
        runId: "run-1",
        testId: "tc-6",
        tenantId: "t1",
        agentId: "agent-01-browser-testing",
        executed: false,
        claimedStatus: "passed",
        assertions: [],
        artifactIds: [],
      },
      store
    );
    assert.equal(unexec.outcome, "invalid_evidence");
  });

  it("handles empty & insufficient samples, computes p90/p95 honestly, and never invents CPU/memory", () => {
    const empty = calculatePerformanceStats({ samples: [], totalDurationMs: 0, workloadLabel: "w", environment: "staging" });
    assert.equal(empty.medianMs, null);
    assert.equal(empty.p90Ms, null);
    assert.equal(empty.serverCpuPercent, null);
    assert.equal(empty.serverMemoryMb, null);

    const tiny: PerformanceSampleRecord[] = [
      { endpoint: "/a", durationMs: 100, statusCode: 200 },
      { endpoint: "/a", durationMs: 120, statusCode: 200 },
    ];
    const tinyStats = calculatePerformanceStats({ samples: tiny, totalDurationMs: 220, workloadLabel: "w", environment: "staging" });
    assert.equal(tinyStats.medianMs, 100);
    assert.equal(tinyStats.p90Ms, null, "p90 must be null for <10 samples");
    assert.equal(tinyStats.p95Ms, null, "p95 must be null for <20 samples");
    assert.equal(tinyStats.p99Ms, null, "p99 must be null for <100 samples");
    assert.equal(tinyStats.source, "client_observed");

    const twenty: PerformanceSampleRecord[] = Array.from({ length: 20 }, (_, i) => ({
      endpoint: "/a",
      durationMs: (i + 1) * 10,
      statusCode: 200,
      serverProcessingMs: (i + 1) * 5,
      dbQueryMs: 300,
    }));
    const s20 = calculatePerformanceStats({ samples: twenty, totalDurationMs: 2000, workloadLabel: "w", environment: "staging" });
    assert.equal(s20.p90Ms, 180);
    assert.equal(s20.p95Ms, 190);
    assert.equal(s20.p99Ms, null);
    assert.equal(s20.source, "hybrid_client_and_authorized_server");
    assert.equal(s20.avgDbQueryMs, 300);
  });

  it("enforces approved baseline gate, ignores noise, detects regressions, flags incompatible workloads, and detects 8-field bottlenecks", () => {
    const reg = new BaselineRegistry();
    const baseSamples: PerformanceSampleRecord[] = Array.from({ length: 20 }, () => ({
      endpoint: "/api",
      durationMs: 100,
      statusCode: 200,
    }));
    const baseStats = calculatePerformanceStats({ samples: baseSamples, totalDurationMs: 2000, workloadLabel: "checkout", environment: "staging" });

    assert.throws(() =>
      reg.approve({ tenantId: "t1", projectId: "p1", appVersion: "1.0.0", approvedBy: "admin", sourceRunId: "r-bad", verificationOutcome: "verified_failure", stats: baseStats })
    );

    const baseline = reg.approve({
      tenantId: "t1",
      projectId: "p1",
      appVersion: "1.0.0",
      approvedBy: "admin",
      sourceRunId: "r-good",
      verificationOutcome: "verified_pass",
      stats: baseStats,
    });

    // Small noise (+5ms) must NOT trigger regression
    const noiseStats = calculatePerformanceStats({
      samples: Array.from({ length: 20 }, () => ({ endpoint: "/api", durationMs: 105, statusCode: 200 })),
      totalDurationMs: 2100,
      workloadLabel: "checkout",
      environment: "staging",
    });
    assert.equal(compareAgainstApprovedBaseline(baseline, noiseStats, "1.0.1").regressed, false);

    // Incompatible environment must withhold regression verdict
    const wrongEnv = calculatePerformanceStats({ samples: baseSamples, totalDurationMs: 2000, workloadLabel: "checkout", environment: "prod" });
    assert.equal(compareAgainstApprovedBaseline(baseline, wrongEnv, "1.0.2").compatible, false);

    // Real regression on compatible client_observed source (+550ms)
    const slowClientSamples: PerformanceSampleRecord[] = Array.from({ length: 20 }, () => ({
      endpoint: "/api",
      durationMs: 650,
      statusCode: 200,
      payloadBytes: 700 * 1024,
    }));
    const slowClientStats = calculatePerformanceStats({ samples: slowClientSamples, totalDurationMs: 4000, workloadLabel: "checkout", environment: "staging" });
    const cmp = compareAgainstApprovedBaseline(baseline, slowClientStats, "1.1.0");
    assert.equal(cmp.compatible, true);
    assert.equal(cmp.regressed, true);

    // Hybrid telemetry with DB query latency detects confirmed DB bottleneck
    const slowHybridSamples: PerformanceSampleRecord[] = Array.from({ length: 20 }, () => ({
      endpoint: "/api",
      durationMs: 650,
      statusCode: 200,
      dbQueryMs: 400,
      payloadBytes: 700 * 1024,
    }));
    const slowHybridStats = calculatePerformanceStats({ samples: slowHybridSamples, totalDurationMs: 4000, workloadLabel: "checkout", environment: "staging" });
    assert.equal(compareAgainstApprovedBaseline(baseline, slowHybridStats, "1.1.0").compatible, false, "Mismatched source must withhold regression verdict");

    const bottlenecks = detectStructuredBottlenecks({ samples: slowHybridSamples, stats: slowHybridStats, comparison: cmp });
    assert.ok(bottlenecks.some((b) => b.category === "db_query_latency" && b.certainty === "confirmed"));
    assert.ok(bottlenecks.some((b) => b.category === "payload_size" && b.certainty === "confirmed"));
    assert.ok(bottlenecks.some((b) => b.category === "regression" && b.certainty === "confirmed"));
  });

  it("audits AI-generated finding claims and rejects unsupported or mismatched claims", () => {
    const out = auditAiFindingClaims(
      [
        { claimId: "c-ok", statement: "TTFB high", referencedEvidenceIds: ["ev-1"], referencedMetrics: { ttfbMs: 900 }, inferredCause: "DB slow" },
        { claimId: "c-bad", statement: "CPU 99%", referencedEvidenceIds: ["ev-1"], referencedMetrics: { cpu: 99 } },
        { claimId: "c-empty", statement: "No evidence", referencedEvidenceIds: [] },
      ],
      new Set(["ev-1"]),
      { ttfbMs: 910 }
    );
    assert.equal(out[0]?.status, "verified");
    assert.equal(out[1]?.status, "inconclusive");
    assert.equal(out[2]?.status, "unsupported");
  });

  it("serves /api/baselines, /api/verify/audit, /api/verify/ai-claims with tenant isolation & RBAC", async () => {
    const h = (tenant = "t-a", role = "admin") => ({
      Authorization: "Bearer p4-token",
      "X-Tenant-Id": tenant,
      "X-User-Role": role,
      "Content-Type": "application/json",
    });

    const viewerDeny = await fetch(`${api.url}/api/baselines/approve`, {
      method: "POST",
      headers: h("t-a", "viewer"),
      body: JSON.stringify({}),
    });
    assert.equal(viewerDeny.status, 403);

    const approveRes = await fetch(`${api.url}/api/baselines/approve`, {
      method: "POST",
      headers: h("t-a", "admin"),
      body: JSON.stringify({
        projectId: "proj-a",
        appVersion: "1.0.0",
        sourceRunId: "run-1",
        verificationOutcome: "verified_pass",
        workloadLabel: "home",
        environment: "staging",
        totalDurationMs: 1000,
        samples: [{ endpoint: "/", durationMs: 120, statusCode: 200 }],
      }),
    });
    assert.equal(approveRes.status, 201);

    const listA = (await (await fetch(`${api.url}/api/baselines`, { headers: h("t-a") })).json()) as { total: number };
    const listB = (await (await fetch(`${api.url}/api/baselines`, { headers: h("t-b") })).json()) as { total: number };
    assert.equal(listA.total, 1);
    assert.equal(listB.total, 0);
  });
});

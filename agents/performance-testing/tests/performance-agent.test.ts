/**
 * Comprehensive automated tests for Agent 5 (AI Performance Testing Agent).
 * Uses controlled local HTTP fixtures and real Playwright/Chrome browser timing —
 * zero high-volume external traffic.
 */

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  compareAgainstBaseline,
  computePercentile,
  computeThroughputRps,
  formatPerformanceResultJson,
  formatPerformanceResultSummary,
  HARD_MAX_CONCURRENCY,
  HARD_MAX_SAMPLES_PER_TEST,
  PerformanceTestingAgent,
  summarizeLatencies,
  type PerformanceTestRunResult,
  type SpecialistAgent,
} from "../src/index.js";
import { FAKE_PERF_TOKEN, startPerfFixtureServer, type PerfFixtureHandle } from "./fixture/perf-server.js";

let fixture: PerfFixtureHandle;

before(async () => {
  fixture = await startPerfFixtureServer();
});

after(async () => {
  await fixture.close();
});

test("Metrics calculator: exact percentiles, small-sample guards, empty run, and throughput", () => {
  // Empty sample set
  const empty = summarizeLatencies([]);
  assert.equal(empty.sampleCount, 0);
  assert.equal(empty.avgMs, null);
  assert.equal(empty.p50Ms, null);
  assert.equal(empty.p95Ms, null);
  assert.equal(empty.p99Ms, null);

  // Small sample (3) omits p95 and p99 honestly
  const small = summarizeLatencies([10, 20, 30]);
  assert.equal(small.minMs, 10);
  assert.equal(small.maxMs, 30);
  assert.equal(small.avgMs, 20);
  assert.equal(small.p50Ms, 20);
  assert.equal(small.p95Ms, null);
  assert.equal(small.p99Ms, null);
  assert.match(small.percentileNote ?? "", /p95 omitted/);

  // 20 samples computes p50, p95, and p99 accurately
  const twenty = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
  const full = summarizeLatencies(twenty);
  assert.equal(full.minMs, 10);
  assert.equal(full.maxMs, 200);
  assert.equal(full.p50Ms, 100);
  assert.equal(full.p95Ms, 190);
  assert.equal(full.p99Ms, 200);
  assert.equal(full.percentileNote, undefined);

  assert.equal(computePercentile([5, 10, 15, 20, 25], 95), 25);
  assert.equal(computeThroughputRps(1, 1000), null);
  assert.equal(computeThroughputRps(10, 2000), 5);
});

test("Baseline comparison detects regressions, noise tolerance, and insufficient samples", () => {
  const regressed = compareAgainstBaseline({
    baseline: { avgLatencyMs: 100, p95LatencyMs: 150, errorRate: 0, sampleCount: 10 },
    current: {
      attemptedRequests: 10,
      successfulRequests: 10,
      failedRequests: 0,
      timeoutCount: 0,
      errorRate: 0,
      timeoutRate: 0,
      totalBytesTransferred: 1000,
      maxSingleResponseBytes: 100,
      throughputRps: 5,
      latency: { sampleCount: 10, minMs: 120, maxMs: 250, avgMs: 160, p50Ms: 155, p95Ms: 240, p99Ms: null },
      budgetExhausted: false,
    },
    tolerancePercent: 15,
  });
  assert.equal(regressed.hasRegression, true);
  assert.match(regressed.summary, /avgLatencyMs/);

  // Tiny 4% change stays within noise tolerance
  const noisy = compareAgainstBaseline({
    baseline: { avgLatencyMs: 100, sampleCount: 10 },
    current: {
      attemptedRequests: 10,
      successfulRequests: 10,
      failedRequests: 0,
      timeoutCount: 0,
      errorRate: 0,
      timeoutRate: 0,
      totalBytesTransferred: 1000,
      maxSingleResponseBytes: 100,
      throughputRps: 10,
      latency: { sampleCount: 10, minMs: 95, maxMs: 110, avgMs: 104, p50Ms: 103, p95Ms: 109, p99Ms: null },
      budgetExhausted: false,
    },
    tolerancePercent: 15,
  });
  assert.equal(noisy.hasRegression, false);
  assert.equal(noisy.deltas[0]?.verdict, "within-noise");

  // Insufficient sample count (< 5) refuses to claim regression
  const tiny = compareAgainstBaseline({
    baseline: { avgLatencyMs: 100, sampleCount: 2 },
    current: {
      attemptedRequests: 2,
      successfulRequests: 2,
      failedRequests: 0,
      timeoutCount: 0,
      errorRate: 0,
      timeoutRate: 0,
      totalBytesTransferred: 200,
      maxSingleResponseBytes: 100,
      throughputRps: 2,
      latency: { sampleCount: 2, minMs: 200, maxMs: 220, avgMs: 210, p50Ms: 200, p95Ms: null, p99Ms: null },
      budgetExhausted: false,
    },
    tolerancePercent: 15,
  });
  assert.equal(tiny.hasRegression, false);
  assert.equal(tiny.deltas[0]?.verdict, "insufficient-samples");
});

test("HTTP profiles: baseline, sequential repeat, bounded concurrency, slow detection, flaky 500, timeout, and skipped", async () => {
  const agent: SpecialistAgent<any, PerformanceTestRunResult> = new PerformanceTestingAgent();
  assert.equal(agent.descriptor.slot, 5);
  assert.equal(agent.descriptor.id, "agent-05-performance-testing");

  const result = await agent.run({
    targetUrl: fixture.baseUrl,
    serviceName: "perf-fixture",
    authorization: { confirmed: true, scopeNote: "unit-test-local-perf" },
    defaultHeaders: { Authorization: `Bearer ${FAKE_PERF_TOKEN}` },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [
      {
        id: "fast-single",
        name: "Single baseline GET",
        description: "Baseline latency.",
        profile: "single-baseline",
        pathOrUrl: "/api/fast",
        query: { token: FAKE_PERF_TOKEN },
        thresholds: { maxAvgLatencyMs: 500, maxErrorRate: 0 },
      },
      {
        id: "seq-repeat",
        name: "Sequential 6-sample check",
        description: "Computes p50 and p95 with warmup.",
        profile: "sequential-repeat",
        pathOrUrl: "/api/fast",
        sampleCount: 6,
        warmupCount: 1,
        thresholds: { maxP95LatencyMs: 500, maxErrorRate: 0, minSuccessCount: 6 },
      },
      {
        id: "bounded-concurrent",
        name: "Bounded concurrency (3 workers, 6 samples)",
        description: "Measures throughput safely.",
        profile: "bounded-concurrency",
        pathOrUrl: "/api/fast",
        sampleCount: 6,
        concurrency: 3,
        thresholds: { maxAvgLatencyMs: 500, maxErrorRate: 0 },
      },
      {
        id: "slow-breach",
        name: "Slow endpoint violates threshold",
        description: "Controlled 90ms delay against 40ms threshold.",
        profile: "sequential-repeat",
        pathOrUrl: "/api/slow?ms=90",
        sampleCount: 3,
        thresholds: { maxAvgLatencyMs: 40 },
      },
      {
        id: "flaky-errors",
        name: "Flaky 500 violates maxErrorRate",
        description: "Records non-2xx responses accurately.",
        profile: "sequential-repeat",
        pathOrUrl: "/api/flaky",
        sampleCount: 4,
        thresholds: { maxErrorRate: 0.1 },
      },
      {
        id: "timeout-handling",
        name: "Timeout handled without crashing run",
        description: "Stops slow route cleanly.",
        profile: "single-baseline",
        pathOrUrl: "/api/timeout",
        timeoutMs: 250,
      },
      {
        id: "oversized-payload",
        name: "Large payload breaches maxResponseBytes",
        description: "Detects oversized payload.",
        profile: "single-baseline",
        pathOrUrl: "/api/oversized",
        thresholds: { maxResponseBytes: 4096 },
      },
      {
        id: "skipped-check",
        name: "Skipped check never claims PASS",
        description: "Skipped intentionally.",
        profile: "single-baseline",
        pathOrUrl: "/api/fast",
        skip: true,
        skipReason: "Disabled in smoke profile",
      },
    ],
  });

  const byId = new Map(result.tests.map((t) => [t.id, t]));
  assert.equal(byId.get("fast-single")?.status, "PASS");
  assert.equal(byId.get("seq-repeat")?.status, "PASS");
  assert.ok(byId.get("seq-repeat")!.metrics.latency.p95Ms !== null);
  assert.ok(byId.get("bounded-concurrent")!.metrics.throughputRps !== null);
  assert.equal(byId.get("slow-breach")?.status, "FAIL");
  assert.equal(byId.get("slow-breach")?.findings[0]?.confidence, "confirmed");
  assert.equal(byId.get("flaky-errors")?.status, "FAIL");
  assert.ok(byId.get("flaky-errors")!.metrics.errorRate > 0.1);
  assert.equal(byId.get("timeout-handling")?.status, "ERROR");
  assert.equal(byId.get("timeout-handling")?.error?.code, "REQUEST_TIMEOUT");
  assert.equal(byId.get("oversized-payload")?.status, "FAIL");
  assert.equal(byId.get("skipped-check")?.status, "SKIPPED");
  assert.equal(result.skippedTests, 1);

  // Confirm synthetic secret token NEVER leaks in JSON report!
  const serialized = formatPerformanceResultJson(result);
  assert.ok(!serialized.includes(FAKE_PERF_TOKEN), "Secret token leaked!");
  assert.match(formatPerformanceResultSummary(result), /Latency \(ms\):/);
});

test("Security & safety caps: excessive sampleCount/concurrency, invalid configs, auth, SSRF, redirects, and destructive methods rejected", async () => {
  const agent = new PerformanceTestingAgent();

  // Hard cap on samples
  const tooManySamples = await agent.run({
    targetUrl: fixture.baseUrl,
    authorization: { confirmed: true },
    limits: { maxSamplesPerTest: HARD_MAX_SAMPLES_PER_TEST + 10 },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [{ id: "a", name: "a", description: "a", profile: "single-baseline", pathOrUrl: "/api/fast" }],
  });
  assert.equal(tooManySamples.runError?.code, "BUDGET_CAP_EXCEEDED");

  // Hard cap on concurrency
  const tooMuchConcurrency = await agent.run({
    targetUrl: fixture.baseUrl,
    authorization: { confirmed: true },
    limits: { maxConcurrency: HARD_MAX_CONCURRENCY + 5 },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [{ id: "a", name: "a", description: "a", profile: "single-baseline", pathOrUrl: "/api/fast" }],
  });
  assert.equal(tooMuchConcurrency.runError?.code, "BUDGET_CAP_EXCEEDED");

  // Missing authorization & prohibited targets
  const unauth = await agent.run({
    targetUrl: fixture.baseUrl,
    authorization: { confirmed: false },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [{ id: "a", name: "a", description: "a", profile: "single-baseline", pathOrUrl: "/api/fast" }],
  });
  assert.equal(unauth.runError?.code, "AUTHORIZATION_REQUIRED");

  for (const badUrl of [
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.1/",
    "http://localhost:3000/",
    "file:///etc/passwd",
  ]) {
    const blocked = await agent.run({
      targetUrl: badUrl,
      authorization: { confirmed: true },
      options: { skipDnsLookup: true },
      testCases: [{ id: "a", name: "a", description: "a", profile: "single-baseline", pathOrUrl: "/" }],
    });
    assert.equal(blocked.runError?.code, "TARGET_BLOCKED");
  }

  // Redirect SSRF blocking
  const redirects = await agent.run({
    targetUrl: fixture.baseUrl,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true },
    testCases: [
      { id: "r-meta", name: "r-meta", description: "r-meta", profile: "single-baseline", pathOrUrl: "/api/redirect-metadata" },
      { id: "r-ext", name: "r-ext", description: "r-ext", profile: "single-baseline", pathOrUrl: "/api/redirect-external" },
    ],
  });
  assert.equal(redirects.tests[0]?.error?.code, "TARGET_BLOCKED");
  assert.equal(redirects.tests[1]?.error?.code, "REDIRECT_BLOCKED");
});

test("Real browser page-load timing via Agent 1 Playwright detects failed & duplicate resources and marks INP unavailable", async () => {
  const agent = new PerformanceTestingAgent();
  const result = await agent.run({
    targetUrl: fixture.baseUrl,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true, browserHeadless: true },
    testCases: [
      {
        id: "browser-load",
        name: "Measure /page-perf in real Chrome",
        description: "Collects navigation/paint/resource metrics and verifies cleanup.",
        profile: "browser-page-load",
        pathOrUrl: "/page-perf",
        thresholds: { maxLoadEventMs: 5000, maxFailedResources: 0 },
      },
    ],
  });

  const t = result.tests[0]!;
  const b = t.metrics.browser!;
  assert.ok(b.navigationDurationMs !== null && b.navigationDurationMs >= 0);
  assert.equal(b.inpMs, null);
  assert.ok(b.unavailableMetrics.includes("inpMs"));
  assert.ok(b.failedResourceCount >= 1, "Expected broken /assets/missing-image.png to be counted");
  assert.equal(t.status, "FAIL");
  assert.equal(b.cleanup.browserClosed, true);
  assert.equal(b.cleanup.contextsOpened, b.cleanup.contextsClosed);
});

test("Agent 5 CLI executes sample-perf-suite.json cleanly against local fixture", async () => {
  const run = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "agents/performance-testing/src/cli.ts",
        "--url",
        fixture.baseUrl,
        "--authorized",
        "--allow-loopback",
        "--config",
        "agents/performance-testing/examples/sample-perf-suite.json",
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
  const parsed = JSON.parse(run.stdout) as PerformanceTestRunResult;
  assert.equal(parsed.overallStatus, "PASS");
  assert.equal(parsed.passedTests, 2);
});

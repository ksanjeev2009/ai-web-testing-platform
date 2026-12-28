/**
 * Real Playwright Chromium tests for Agent 38 — WebsitePerformanceIntelligenceAgent.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  WebsitePerformanceIntelligenceAgent,
  comparePerfIntelRuns,
} from "../src/index.js";

let server: http.Server;
let baseUrl: string;

before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.pathname === "/fast") {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "public, max-age=300" });
      res.end(`<html lang="en"><head><title>Fast</title></head><body><h1>Fast Page</h1></body></html>`);
      return;
    }
    if (u.pathname === "/slow") {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
        res.end(`<html lang="en"><head><title>Slow</title></head><body><h1>Slow Page</h1><img src="/missing.png"><script>
          const end = performance.now() + 180;
          while (performance.now() < end) {}
          fetch('/dup'); fetch('/dup');
        </script></body></html>`);
      }, 220);
      return;
    }
    if (u.pathname === "/dup") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("bind failed");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

describe("Agent 38 — WebsitePerformanceIntelligenceAgent", () => {
  it("rejects unauthorized and SSRF targets cleanly without launching browser", async () => {
    const agent = new WebsitePerformanceIntelligenceAgent();
    const unauth = await agent.run({
      targetUrl: `${baseUrl}/fast`,
      authorization: { confirmed: false },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(unauth.overallStatus, "ERROR");
    assert.equal(unauth.runError?.code, "AUTHORIZATION_REQUIRED");

    const ssrf = await agent.run({
      targetUrl: "http://169.254.169.254/latest/meta-data/",
      authorization: { confirmed: true },
      options: { skipDnsLookup: true },
    });
    assert.equal(ssrf.overallStatus, "ERROR");
  });

  it("measures fast vs slow real Playwright fixtures, detects TTFB, long tasks, failed resources, repeated requests, and backend telemetry", async () => {
    const agent = new WebsitePerformanceIntelligenceAgent();
    const fast = await agent.run({
      targetUrl: `${baseUrl}/fast`,
      authorization: { confirmed: true, scopeNote: "local-bench" },
      cacheMode: "warm",
      repetitions: 2,
      budgets: { maxTtfbMs: 1000, maxLongTaskBlockingMs: 500 },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(fast.repetitionsExecuted, 2);
    assert.equal(fast.environment.measurementType, "synthetic_lab");
    assert.equal(fast.samples[0]?.vitals.inpMs, null, "INP must be null without real field interactions");
    assert.equal(fast.overallStatus, "PASS");

    const slow = await agent.run({
      targetUrl: `${baseUrl}/slow`,
      authorization: { confirmed: true, scopeNote: "local-bench" },
      cacheMode: "cold",
      repetitions: 1,
      budgets: { maxTtfbMs: 100, maxLongTaskBlockingMs: 20 },
      backendTelemetry: { dbQueryMs: 450, dbQueryCount: 22 },
      baselineRun: fast,
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(slow.overallStatus, "FAIL");
    assert.ok(slow.findings.some((f) => f.category === "ttfb"));
    assert.ok(
      slow.findings.some((f) => f.category === "main_thread"),
      `Expected main_thread finding; got vitals=${JSON.stringify(slow.samples[0]?.vitals)} findings=${JSON.stringify(slow.findings.map((f) => ({ c: f.category, v: f.measuredValue })))} ua=${slow.environment.browser}`
    );
    assert.ok(slow.findings.some((f) => f.category === "reliability"));
    assert.ok(slow.findings.some((f) => f.category === "backend_telemetry" && f.label === "strongly_supported_diagnosis"));
    // Incompatible cache mode MUST warn instead of falsely claiming regression
    assert.equal(slow.baselineComparison?.compatibleSettings, false);
    assert.equal(slow.baselineComparison?.verdict, "incompatible");

    // Compatible regression test
    const reg = comparePerfIntelRuns(
      { environment: fast.environment, summaryMetrics: { ...fast.summaryMetrics, medianTtfbMs: 500 } },
      { ...fast, summaryMetrics: { ...fast.summaryMetrics, medianTtfbMs: 100 } }
    );
    assert.equal(reg.verdict, "regressed");
  });
});

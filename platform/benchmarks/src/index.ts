/**
 * Phase 6 — Controlled Deterministic Benchmark Suite.
 *
 * Measures REAL detection quality of the platform (Browser Agent 1, API Agent 2,
 * Accessibility Agent 11, Execution Engine, and Independent Verifier) against
 * isolated local HTTP fixtures. NEVER modifies existing datasets or fabricates scores.
 *
 * Explicit formulas:
 * - precision   = TP / (TP + FP)               (null if TP + FP === 0)
 * - recall      = TP / (TP + FN)               (null if TP + FN === 0)
 * - specificity = TN / (TN + FP)               (null if TN + FP === 0)
 * - accuracy    = (TP + TN) / (TP+TN+FP+FN)    (null if total === 0)
 * - evidenceCompleteness = casesWithValidEvidence / totalExecutedCases
 */

import http from "node:http";
import { EvidenceArtifactStore } from "../../evidence/src/index.js";
import { RealTestExecutionEngine } from "../../execution-engine/src/index.js";
import { AccessibilityTestingAgent } from "../../../agents/accessibility/src/index.js";
import { auditAiFindingClaims, auditExecutionRecord } from "../../verification-intel/src/index.js";

export interface BenchmarkCaseOutcome {
  id: string;
  fixtureVersion: "1.0.0";
  objective: string;
  expectedDefect: boolean | "inconclusive";
  actualDefect: boolean | "inconclusive";
  evidenceComplete: boolean;
  classification: "TP" | "FP" | "TN" | "FN" | "INCONCLUSIVE_EXPECTED" | "MISCLASSIFIED";
  durationMs: number;
  limitation?: string;
}

export interface BenchmarkMetrics {
  sampleSize: number;
  binarySampleSize: number;
  truePositives: number;
  falsePositives: number;
  trueNegatives: number;
  falseNegatives: number;
  inconclusiveExpectedCount: number;
  precision: number | null;
  recall: number | null;
  specificity: number | null;
  accuracy: number | null;
  evidenceCompleteness: number | null;
  totalDurationMs: number;
  formulas: Record<string, string>;
}

export interface BenchmarkReport {
  fixtureVersion: "1.0.0";
  executedAt: string;
  cases: BenchmarkCaseOutcome[];
  metrics: BenchmarkMetrics;
  limitations: string[];
}

function ratio(num: number, den: number): number | null {
  if (den === 0) return null;
  return Math.round((num / den) * 10_000) / 10_000;
}

export function computeBenchmarkMetrics(cases: readonly BenchmarkCaseOutcome[], totalDurationMs: number): BenchmarkMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let inconclusiveExpectedCount = 0;
  let evidenceOk = 0;

  for (const c of cases) {
    if (c.evidenceComplete) evidenceOk += 1;
    if (c.classification === "TP") tp += 1;
    else if (c.classification === "FP") fp += 1;
    else if (c.classification === "TN") tn += 1;
    else if (c.classification === "FN") fn += 1;
    else if (c.classification === "INCONCLUSIVE_EXPECTED") inconclusiveExpectedCount += 1;
  }
  const binaryTotal = tp + fp + tn + fn;
  return {
    sampleSize: cases.length,
    binarySampleSize: binaryTotal,
    truePositives: tp,
    falsePositives: fp,
    trueNegatives: tn,
    falseNegatives: fn,
    inconclusiveExpectedCount,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    specificity: ratio(tn, tn + fp),
    accuracy: ratio(tp + tn, binaryTotal),
    evidenceCompleteness: ratio(evidenceOk, cases.length),
    totalDurationMs,
    formulas: {
      precision: "TP / (TP + FP)",
      recall: "TP / (TP + FN)",
      specificity: "TN / (TN + FP)",
      accuracy: "(TP + TN) / (TP + TN + FP + FN)",
      evidenceCompleteness: "casesWithCompleteEvidence / totalCases",
    },
  };
}

function classify(expected: boolean | "inconclusive", actual: boolean | "inconclusive"): BenchmarkCaseOutcome["classification"] {
  if (expected === "inconclusive") return actual === "inconclusive" ? "INCONCLUSIVE_EXPECTED" : "MISCLASSIFIED";
  if (actual === "inconclusive") return "MISCLASSIFIED";
  if (expected && actual) return "TP";
  if (!expected && actual) return "FP";
  if (!expected && !actual) return "TN";
  return "FN";
}

export async function runControlledBenchmarkSuite(): Promise<BenchmarkReport> {
  const tStart = Date.now();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.pathname === "/good") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end('<!doctype html><html lang="en"><head><title>Good App</title></head><body><main><h1>Welcome</h1><form><label for="e">Email</label><input id="e" type="email" required /></form></main></body></html>');
      return;
    }
    if (u.pathname === "/broken-ui") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end('<!doctype html><html><head><title>Broken</title></head><body><img src="/logo.png" /><button></button></body></html>');
      return;
    }
    if (u.pathname === "/api/valid") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "u1", status: "ok" }));
      return;
    }
    if (u.pathname === "/api/missing-field") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "u1" }));
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Benchmark fixture bind failed");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const store = new EvidenceArtifactStore();
  const engine = new RealTestExecutionEngine(store);
  const cases: BenchmarkCaseOutcome[] = [];

  try {
    // 1. Known-good browser workflow (expect TN: no defect)
    const c1t = Date.now();
    const bGood = await engine.executeSuite({
      tenantId: "bench",
      projectId: "bench-p",
      suiteName: "bench-browser-good",
      suiteType: "browser",
      targetUrl: `${baseUrl}/good`,
      authorization: { confirmed: true, scopeNote: "benchmark-fixture" },
      browserTestCases: [
        {
          id: "bg1",
          name: "Good page title & heading",
          description: "Validates healthy page",
          assertions: [
            { type: "titleContains", value: "Good App" },
            { type: "elementTextContains", selector: "h1", value: "Welcome" },
          ],
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    const bGoodDefect = bGood.state !== "passed";
    cases.push({
      id: "bench-browser-good",
      fixtureVersion: "1.0.0",
      objective: "Healthy browser page should pass without false positive",
      expectedDefect: false,
      actualDefect: bGoodDefect,
      evidenceComplete: bGood.evidenceVerification.valid && bGood.evidenceArtifacts.length > 0,
      classification: classify(false, bGoodDefect),
      durationMs: Date.now() - c1t,
    });

    // 2. Broken navigation / missing expected element (expect TP: defect detected)
    const c2t = Date.now();
    const bBad = await engine.executeSuite({
      tenantId: "bench",
      projectId: "bench-p",
      suiteName: "bench-browser-missing-el",
      suiteType: "browser",
      targetUrl: `${baseUrl}/broken-ui`,
      authorization: { confirmed: true, scopeNote: "benchmark-fixture" },
      browserTestCases: [
        {
          id: "bb1",
          name: "Missing checkout heading",
          description: "Expects element absent from broken fixture",
          assertions: [{ type: "elementVisible", selector: "#missing-checkout-btn" }],
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    const bBadDefect = bBad.state === "failed";
    cases.push({
      id: "bench-browser-missing-element",
      fixtureVersion: "1.0.0",
      objective: "Missing required DOM element must be detected as failure",
      expectedDefect: true,
      actualDefect: bBadDefect,
      evidenceComplete: bBad.evidenceArtifacts.length > 0,
      classification: classify(true, bBadDefect),
      durationMs: Date.now() - c2t,
    });

    // 3. Valid API contract (expect TN)
    const c3t = Date.now();
    const aGood = await engine.executeSuite({
      tenantId: "bench",
      projectId: "bench-p",
      suiteName: "bench-api-valid",
      suiteType: "api",
      targetUrl: baseUrl,
      authorization: { confirmed: true },
      apiTestCases: [
        {
          id: "ag1",
          name: "Valid JSON contract",
          description: "Checks status=ok",
          method: "GET",
          pathOrUrl: "/api/valid",
          expectedStatus: 200,
          requiredJsonFields: ["id", "status"],
          jsonAssertions: [{ type: "equals", path: "status", expected: "ok" }],
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    const aGoodDefect = aGood.state !== "passed";
    cases.push({
      id: "bench-api-valid",
      fixtureVersion: "1.0.0",
      objective: "Valid API response should pass contract check",
      expectedDefect: false,
      actualDefect: aGoodDefect,
      evidenceComplete: aGood.evidenceVerification.valid && aGood.evidenceArtifacts.length > 0,
      classification: classify(false, aGoodDefect),
      durationMs: Date.now() - c3t,
    });

    // 4. API missing required JSON field (expect TP)
    const c4t = Date.now();
    const aBad = await engine.executeSuite({
      tenantId: "bench",
      projectId: "bench-p",
      suiteName: "bench-api-missing-field",
      suiteType: "api",
      targetUrl: baseUrl,
      authorization: { confirmed: true },
      apiTestCases: [
        {
          id: "ab1",
          name: "Missing status field",
          description: "Detects schema violation",
          method: "GET",
          pathOrUrl: "/api/missing-field",
          expectedStatus: 200,
          requiredJsonFields: ["id", "status"],
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    const aBadDefect = aBad.state === "failed";
    cases.push({
      id: "bench-api-contract-violation",
      fixtureVersion: "1.0.0",
      objective: "Missing required JSON field must be detected",
      expectedDefect: true,
      actualDefect: aBadDefect,
      evidenceComplete: aBad.evidenceArtifacts.length > 0,
      classification: classify(true, aBadDefect),
      durationMs: Date.now() - c4t,
    });

    // 5. Accessibility defects via real Agent 11 (expect TP)
    const c5t = Date.now();
    const a11y = await new AccessibilityTestingAgent().run({
      targetUrl: `${baseUrl}/broken-ui`,
      authorization: { confirmed: true },
      html: '<!doctype html><html><head><title>Broken</title></head><body><img src="/logo.png" /><button></button></body></html>',
    });
    const a11yDefect = a11y.overallStatus === "FAIL" && a11y.findings.length > 0;
    cases.push({
      id: "bench-a11y-defects",
      fixtureVersion: "1.0.0",
      objective: "Missing lang, alt text, and empty button must be flagged",
      expectedDefect: true,
      actualDefect: a11yDefect,
      evidenceComplete: a11y.findings.length > 0,
      classification: classify(true, a11yDefect),
      durationMs: Date.now() - c5t,
    });

    // 6. Missing evidence audit (expect TP: invalid_evidence caught)
    const c6t = Date.now();
    const badEv = auditExecutionRecord(
      {
        projectId: "bench-p",
        runId: "fake-run",
        testId: "fake-tc",
        tenantId: "bench",
        agentId: "agent-01-browser-testing",
        executed: true,
        claimedStatus: "passed",
        startedAt: "2026-12-28T00:00:00Z",
        completedAt: "2026-12-28T00:00:01Z",
        assertions: [{ status: "PASS" }],
        artifactIds: ["does-not-exist"],
      },
      store
    );
    const badEvCaught = badEv.outcome === "invalid_evidence";
    cases.push({
      id: "bench-missing-evidence-detected",
      fixtureVersion: "1.0.0",
      objective: "Claimed PASS with missing evidence must be flagged invalid_evidence",
      expectedDefect: true,
      actualDefect: badEvCaught,
      evidenceComplete: badEv.checks.length > 0,
      classification: classify(true, badEvCaught),
      durationMs: Date.now() - c6t,
    });

    // 7. Unsupported / mismatched AI claim (expect inconclusive)
    const c7t = Date.now();
    const aiAudit = auditAiFindingClaims(
      [{ claimId: "ai-1", statement: "Claimed 99ms TTFB", referencedEvidenceIds: ["ev-1"], referencedMetrics: { ttfbMs: 99 } }],
      new Set(["ev-1"]),
      { ttfbMs: 850 }
    );
    const isInc = aiAudit[0]?.status === "inconclusive";
    cases.push({
      id: "bench-mismatched-ai-claim",
      fixtureVersion: "1.0.0",
      objective: "AI claim contradicting measured metric must be classified inconclusive",
      expectedDefect: "inconclusive",
      actualDefect: isInc ? "inconclusive" : false,
      evidenceComplete: (aiAudit[0]?.mismatchedMetrics.length ?? 0) > 0,
      classification: classify("inconclusive", isInc ? "inconclusive" : false),
      durationMs: Date.now() - c7t,
    });
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }

  return {
    fixtureVersion: "1.0.0",
    executedAt: new Date().toISOString(),
    cases,
    metrics: computeBenchmarkMetrics(cases, Date.now() - tStart),
    limitations: [
      "Controlled local HTTP fixtures only — benchmark metrics do NOT predict all real-world internet target behavior.",
      "Sample size is intentionally small (7 cases) for fast deterministic CI execution.",
    ],
  };
}

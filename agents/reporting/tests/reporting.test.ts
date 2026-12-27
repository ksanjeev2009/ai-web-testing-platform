/**
 * Automated tests for Agent 9 — AI Reporting & Recommendations Agent.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  REPORTING_AGENT_DESCRIPTOR,
  ReportingAgent,
  compareHistoricalRuns,
  escapeHtml,
  generateReport,
  renderReportJson,
  renderReportMarkdown,
  renderSafeHtmlSummary,
} from "../src/index.js";

describe("Agent 9 — AI Reporting & Recommendations Agent", () => {
  it("conforms to SpecialistAgent descriptor contract (slot 9)", () => {
    const agent = new ReportingAgent();
    assert.equal(agent.descriptor.id, "agent-09-reporting");
    assert.equal(agent.descriptor.slot, 9);
    assert.equal(agent.descriptor, REPORTING_AGENT_DESCRIPTOR);
  });

  it("handles empty runs, blocked runs, partial runs, and passing runs truthfully", async () => {
    const empty = await generateReport({ agentRuns: [], findings: [] });
    assert.equal(empty.executiveSummary.overallStatus, "empty");
    assert.equal(empty.overallStatus, "SKIPPED");

    const blocked = await generateReport({
      agentRuns: [{ agentId: "a1", agentName: "A1", slot: 1, status: "BLOCKED" }],
      findings: [],
    });
    assert.equal(blocked.executiveSummary.overallStatus, "blocked");

    const partial = await generateReport({
      agentRuns: [
        { agentId: "a1", agentName: "A1", slot: 1, status: "PASS", totalChecks: 2, passedChecks: 2 },
        { agentId: "a2", agentName: "A2", slot: 2, status: "SKIPPED" },
      ],
      findings: [],
    });
    assert.equal(partial.executiveSummary.overallStatus, "partial");

    const pass = await generateReport({
      agentRuns: [{ agentId: "a1", agentName: "A1", slot: 1, status: "PASS", totalChecks: 3, passedChecks: 3 }],
      findings: [],
    });
    assert.equal(pass.executiveSummary.overallStatus, "pass");
    assert.equal(pass.overallStatus, "PASS");
  });

  it("merges Agent 8 verification statuses, groups by severity, deduplicates, links recommendations, and escapes HTML", async () => {
    const report = await generateReport({
      projectId: "proj-1",
      testRunId: "run-2",
      agentRuns: [
        { agentId: "agent-06-security-privacy", agentName: "Security", slot: 6, status: "FAIL", totalChecks: 5, passedChecks: 4, failedChecks: 1 },
      ],
      findings: [
        {
          id: "f-crit",
          sourceAgent: "agent-06-security-privacy",
          title: `<script>alert("xss")</script> Critical issue`,
          severity: "critical",
          confidence: "high",
          target: "https://example.com/",
          evidence: "<b>raw</b> evidence",
          remediation: "Fix CSP and encode output.",
        },
        // Duplicate ID must be skipped cleanly
        {
          id: "f-crit",
          sourceAgent: "agent-06-security-privacy",
          title: "Duplicate",
          severity: "critical",
          confidence: "high",
        },
        {
          id: "f-low",
          sourceAgent: "agent-02-api-testing",
          title: "Minor header note",
          severity: "low",
          confidence: "medium",
        },
      ],
      verificationResult: {
        runId: "qa-1",
        agent: { id: "agent-08-bug-verification", name: "QA", version: "0.1.0", slot: 8, description: "", capabilities: [] },
        startedAt: "2026-12-27T00:00:00Z",
        completedAt: "2026-12-27T00:00:01Z",
        durationMs: 1000,
        overallStatus: "FAIL",
        totalFindings: 1,
        countsByStatus: { pending: 0, reproduced: 1, not_reproduced: 0, inconclusive: 0, duplicate_candidate: 0, blocked: 0, previously_resolved: 0 },
        results: [
          {
            findingId: "f-crit",
            sourceAgent: "agent-06-security-privacy",
            title: "Critical",
            severity: "critical",
            confidence: "high",
            status: "reproduced",
            reproducedCount: 2,
            passedCount: 0,
            environmentErrorCount: 0,
            attemptsExecuted: 2,
            summary: "Reproduced",
            reasoning: "Failed 2/2",
            expected: "Safe",
            actualObserved: "Exposed",
            plan: { preconditions: [], steps: [], expectedBehavior: "", actualBehaviorToCheck: "", environment: "http_api", evidenceToCollect: [], maxAttempts: 2, stopCondition: "" },
            attempts: [],
            duplicateCandidates: [],
            evidenceRefs: [],
            recommendedNextAction: "Fix",
            verifiedAt: "2026-12-27T00:00:01Z",
          },
        ],
        explicitLimitations: [],
        checksNotPerformed: [],
      },
      historicalBaseline: {
        runId: "run-1",
        timestamp: "2026-12-26T00:00:00Z",
        status: "fail",
        performanceP95Ms: 200,
        findings: [
          { id: "old-missing", sourceAgent: "agent-01-browser-testing", title: "Gone bug", severity: "medium", confidence: "medium" },
        ],
      },
      currentPerformanceP95Ms: 260,
    });

    assert.equal(report.executiveSummary.overallStatus, "fail");
    assert.equal(report.technicalFindings.length, 2);
    assert.equal(report.executiveSummary.verifiedFindingsCount, 1);
    assert.equal(report.recommendations[0]?.priority, "P0");
    assert.deepEqual(report.recommendations[0]?.relatedFindingIds, ["f-crit"]);
    assert.equal(report.historicalComparison?.performanceP95DeltaMs, 60);
    assert.deepEqual(report.historicalComparison?.notObservedFindings, ["old-missing"]);

    const html = renderSafeHtmlSummary(report);
    assert.equal(html.includes("<script>"), false, "HTML renderer must escape untrusted scripts");
    assert.ok(html.includes("&lt;script&gt;"));
    assert.equal(escapeHtml(`"a"&'b'`), "&quot;a&quot;&amp;&#39;b&#39;");

    const md = renderReportMarkdown(report);
    assert.ok(md.includes("## Prioritized Recommendations"));
    assert.ok(md.includes("## Historical Comparison"));
    assert.ok(JSON.parse(renderReportJson(report)).schemaVersion === "1.0.0");
  });

  it("handles invalid input and optional AI advisor failure gracefully with deterministic fallback", async () => {
    const invalid = await generateReport({
      agentRuns: "bad" as unknown as [],
      findings: [],
    });
    assert.equal(invalid.overallStatus, "ERROR");

    const fallback = await generateReport({
      agentRuns: [{ agentId: "a1", agentName: "A1", slot: 1, status: "PASS" }],
      findings: [],
      advisor: {
        name: "boom",
        async summarize() {
          throw new Error("llm-timeout");
        },
      },
      options: { allowExternalAi: true },
    });
    assert.equal(fallback.overallStatus, "PASS");
    assert.equal(fallback.aiExecutiveNarrative, undefined);

    const hist = compareHistoricalRuns(
      { runId: "b", timestamp: "t", status: "fail", findings: [] },
      [{ id: "n1", sourceAgent: "a", title: "New", severity: "low", confidence: "low" }]
    );
    assert.deepEqual(hist.newFindings, ["n1"]);
  });

  it("runs CLI entrypoint end-to-end against sample-report-input.json", async () => {
    const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            "--import",
            "tsx",
            "agents/reporting/src/cli.ts",
            "--config",
            "agents/reporting/examples/sample-report-input.json",
            "--format",
            "json",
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
    assert.equal(parsed.agent.slot, 9);
    assert.equal(parsed.executiveSummary.overallStatus, "pass");
  });
});

/**
 * Automated functional, security, resilience, and integration tests for Agent 6.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  SECURITY_PRIVACY_AGENT_DESCRIPTOR,
  SecurityPrivacyAgent,
  checkContentAndPrivacy,
  computeSecurityScore,
  deduplicateFindings,
  formatSecurityPrivacyJson,
  formatSecurityPrivacySummary,
  runSecurityPrivacyAudit,
  type SecurityFinding,
} from "../src/index.js";
import {
  startSecurityFixtureServer,
  type SecurityFixtureHandle,
} from "./fixture/security-privacy-server.js";

let fixture: SecurityFixtureHandle;

const ENV_ADMIN = "AGENT6_TEST_ADMIN_AUTH";
const ENV_USER_A = "AGENT6_TEST_USER_A_AUTH";
const ENV_USER_B = "AGENT6_TEST_USER_B_AUTH";

before(async () => {
  fixture = await startSecurityFixtureServer();
  process.env[ENV_ADMIN] = fixture.tokens.adminHeader;
  process.env[ENV_USER_A] = fixture.tokens.userAHeader;
  process.env[ENV_USER_B] = fixture.tokens.userBHeader;
});

after(async () => {
  delete process.env[ENV_ADMIN];
  delete process.env[ENV_USER_A];
  delete process.env[ENV_USER_B];
  await fixture.close();
});

function localAuth(scopeNote = "local-security-fixture") {
  return { confirmed: true as const, scopeNote };
}

describe("Agent 6 — AI Security & Privacy Testing Agent", () => {
  it("conforms to SpecialistAgent descriptor contract (slot 6)", () => {
    const agent = new SecurityPrivacyAgent();
    assert.equal(agent.descriptor.id, "agent-06-security-privacy");
    assert.equal(agent.descriptor.slot, 6);
    assert.equal(agent.descriptor, SECURITY_PRIVACY_AGENT_DESCRIPTOR);
  });

  it("passes on hardened endpoint with valid headers, cookie flags, caching, and clean HTML", async () => {
    const res = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: localAuth(),
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });

    assert.equal(res.overallStatus, "PASS");
    assert.equal(res.failedChecks, 0);
    assert.equal(res.errorChecks, 0);
    assert.equal(res.scoreSummary.score, 100);
    assert.equal(res.scoreSummary.grade, "A");
    assert.equal(res.pagesScanned.length, 1);

    const json = formatSecurityPrivacyJson(res);
    assert.equal(json.includes(fixture.tokens.fakeCookieValue), false, "cookie value must never appear in report");
    assert.ok(json.includes("[REDACTED]"));
  });

  it("detects weak CSP, missing headers, insecure cookie, CORS reflection, disclosure, SRI, tabnabbing, fake secret, and synthetic marker WITHOUT leaking values", async () => {
    const res = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/vulnerable`,
      authorization: localAuth(),
      syntheticPrivacyMarkers: [fixture.tokens.syntheticMarker],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });

    assert.equal(res.overallStatus, "FAIL");
    assert.ok(res.scoreSummary.score < 50);
    const checkIds = new Set(res.findings.filter((f) => f.status === "FAIL").map((f) => f.checkId));

    assert.ok(checkIds.has("weak-csp"));
    assert.ok(checkIds.has("missing-xcto"));
    assert.ok(checkIds.has("missing-framing-protection"));
    assert.ok(checkIds.has("missing-referrer-policy"));
    assert.ok(checkIds.has("missing-permissions-policy"));
    assert.ok(checkIds.has("version-header-disclosure"));
    assert.ok(checkIds.has("unsafe-caching-with-cookies"));
    assert.ok(checkIds.has("insecure-cookie-flags"));
    assert.ok(checkIds.has("cors-reflects-origin-credentials"));
    assert.ok(checkIds.has("external-script-missing-sri"));
    assert.ok(checkIds.has("target-blank-missing-noopener"));
    assert.ok(checkIds.has("potential-secret-exposed"));
    assert.ok(checkIds.has("synthetic-privacy-marker-exposed"));

    const json = formatSecurityPrivacyJson(res);
    assert.equal(json.includes(fixture.tokens.fakeCookieValue), false, "cookie value leaked");
    assert.equal(json.includes(fixture.tokens.fakeApiKey), false, "fake API key leaked");
    assert.equal(json.includes(fixture.tokens.syntheticMarker), false, "synthetic marker leaked");

    const summary = formatSecurityPrivacySummary(res);
    assert.ok(summary.includes("FAIL"));
    assert.ok(summary.includes("Score:"));
  });

  it("detects mixed content on HTTPS pages cleanly via checkContentAndPrivacy", () => {
    const findings = checkContentAndPrivacy({
      bodyText: `<html><body><script src="http://insecure.invalid/a.js"></script></body></html>`,
      contentType: "text/html",
      targetUrl: "https://secure.example.com/",
      pageIndex: 0,
    });
    const mixed = findings.find((f) => f.checkId === "mixed-content-detected");
    assert.ok(mixed);
    assert.equal(mixed.severity, "high");
    assert.equal(mixed.disposition, "confirmed");
  });

  it("detects exposed /.env without leaking its secret contents", async () => {
    const res = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: localAuth(),
      options: {
        allowLoopbackForLocalTesting: true,
        skipDnsLookup: true,
        checkSensitiveConfigPaths: true,
      },
    });

    const envFinding = res.findings.find((f) => f.checkId === "sensitive-config-exposed");
    const gitFinding = res.findings.find((f) => f.checkId === "sensitive-config-not-exposed");
    assert.ok(envFinding, "should detect /.env exposure");
    assert.ok(gitFinding, "should confirm /.git/config not exposed");
    assert.equal(envFinding.severity, "critical");

    const json = formatSecurityPrivacyJson(res);
    assert.equal(json.includes(fixture.tokens.fakeEnvSecret), false, ".env secret must never leak");
  });

  it("evaluates unauthenticated, RBAC, cross-user isolation, and skipped authz checks without leaking tokens", async () => {
    const res = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: localAuth(),
      accessControlChecks: [
        {
          id: "admin-ok",
          name: "Protected admin endpoint",
          pathOrUrl: "/api/admin/protected",
          authorizedAccount: { label: "admin", headerEnvRefs: { Authorization: ENV_ADMIN } },
          forbiddenAccount: { label: "userA", headerEnvRefs: { Authorization: ENV_USER_A } },
        },
        {
          id: "admin-leaky",
          name: "Leaky admin endpoint",
          pathOrUrl: "/api/admin/leaky",
          forbiddenAccount: { label: "userA", headerEnvRefs: { Authorization: ENV_USER_A } },
        },
        {
          id: "doc-isolated",
          name: "User A document isolated",
          pathOrUrl: "/api/users/a/doc",
          crossUserIsolation: {
            ownerAccount: { label: "userA", headerEnvRefs: { Authorization: ENV_USER_A } },
            otherUserAccount: { label: "userB", headerEnvRefs: { Authorization: ENV_USER_B } },
          },
        },
        {
          id: "doc-idor",
          name: "User A document IDOR fixture",
          pathOrUrl: "/api/users/a/doc-idor",
          crossUserIsolation: {
            ownerAccount: { label: "userA", headerEnvRefs: { Authorization: ENV_USER_A } },
            otherUserAccount: { label: "userB", headerEnvRefs: { Authorization: ENV_USER_B } },
          },
        },
        {
          id: "authz-skip",
          name: "Skipped authz case",
          pathOrUrl: "/api/admin/protected",
          skip: true,
          skipReason: "Fixture pending role setup",
        },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true, checkCorsReflection: false },
    });

    assert.equal(res.overallStatus, "FAIL");
    assert.ok(res.skippedChecks >= 1);
    const byId = new Map(res.findings.map((f) => [f.id, f]));

    assert.equal(byId.get("admin-ok-unauth")?.status, "PASS");
    assert.equal(byId.get("admin-ok-authorized")?.status, "PASS");
    assert.equal(byId.get("admin-ok-forbidden")?.status, "PASS");
    assert.equal(byId.get("admin-leaky-unauth")?.status, "FAIL");
    assert.equal(byId.get("admin-leaky-forbidden")?.status, "FAIL");
    assert.equal(byId.get("doc-isolated-cross-user")?.status, "PASS");
    assert.equal(byId.get("doc-idor-cross-user")?.status, "FAIL");
    assert.equal(byId.get("authz-skip-skipped")?.status, "SKIPPED");
    assert.equal(byId.get("authz-skip-skipped")?.disposition, "not_tested");

    const json = formatSecurityPrivacyJson(res);
    assert.equal(json.includes(fixture.tokens.adminHeader), false);
    assert.equal(json.includes(fixture.tokens.userAHeader), false);
    assert.equal(json.includes(fixture.tokens.userBHeader), false);
  });

  it("distinguishes unencoded canary reflection (suspected) from escaped HTML output (passed)", async () => {
    const res = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: localAuth(),
      inputCanaryChecks: [
        { id: "refl-bad", name: "Reflected search", pathOrUrl: "/search-reflected", queryParam: "q" },
        { id: "refl-ok", name: "Escaped search", pathOrUrl: "/search-safe", queryParam: "q" },
      ],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true, checkCorsReflection: false },
    });

    const bad = res.findings.find((f) => f.id === "refl-bad-canary");
    const ok = res.findings.find((f) => f.id === "refl-ok-canary");
    assert.equal(bad?.status, "FAIL");
    assert.equal(bad?.disposition, "suspected");
    assert.equal(bad?.checkId, "unencoded-canary-reflection");
    assert.equal(ok?.status, "PASS");
    assert.equal(ok?.disposition, "passed");
  });

  it("deduplicates repeated findings and computes deterministic scores", () => {
    const sample: SecurityFinding = {
      id: "1",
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
    };
    const deduped = deduplicateFindings([sample, { ...sample, id: "2" }]);
    assert.equal(deduped.length, 1);
    const summary = computeSecurityScore(deduped, "medium");
    assert.equal(summary.score, 82);
    assert.equal(summary.grade, "B");
    assert.equal(summary.failedBySeverity.high, 1);
    assert.equal(summary.byDisposition.confirmed, 1);
  });

  it("rejects unauthorized runs, invalid config, unsafe URL schemes, loopback (by default), private IPs, and cloud metadata", async () => {
    const unauth = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: { confirmed: false },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(unauth.overallStatus, "ERROR");
    assert.equal(unauth.runError?.code, "AUTHORIZATION_REQUIRED");
    assert.equal(unauth.requestsSent, 0);

    const badSev = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: localAuth(),
      options: {
        allowLoopbackForLocalTesting: true,
        skipDnsLookup: true,
        failOnSeverity: "urgent" as "high",
      },
    });
    assert.equal(badSev.overallStatus, "ERROR");
    assert.equal(badSev.runError?.code, "INVALID_CONFIG");

    for (const blockedUrl of [
      "file:///etc/passwd",
      "http://127.0.0.1:8080/",
      "http://10.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
    ]) {
      const blocked = await runSecurityPrivacyAudit({
        targetUrl: blockedUrl,
        authorization: localAuth(),
        options: { skipDnsLookup: true },
      });
      assert.equal(blocked.overallStatus, "ERROR", `${blockedUrl} must be blocked`);
      assert.equal(blocked.requestsSent, 0);
    }
  });

  it("blocks unauthorized redirects to metadata and external origins", async () => {
    const res = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: localAuth(),
      paths: ["/redirect-metadata", "/redirect-external"],
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true, checkCorsReflection: false },
    });

    assert.equal(res.overallStatus, "ERROR");
    assert.equal(res.errorChecks, 2);
    assert.ok(res.blockedRequests >= 2);
  });

  it("handles timeouts and enforces maxPaths and maxRequests budgets without crashing", async () => {
    const timeoutRes = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/slow`,
      authorization: localAuth(),
      limits: { requestTimeoutMs: 250 },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true, checkCorsReflection: false },
    });
    assert.equal(timeoutRes.overallStatus, "ERROR");
    assert.equal(timeoutRes.errorChecks, 1);

    const pathBudget = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: localAuth(),
      paths: ["/hardened", "/vulnerable"],
      limits: { maxPaths: 1 },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(pathBudget.overallStatus, "ERROR");
    assert.equal(pathBudget.runError?.code, "PATH_BUDGET_EXCEEDED");

    const reqBudget = await runSecurityPrivacyAudit({
      targetUrl: `${fixture.baseUrl}/hardened`,
      authorization: localAuth(),
      paths: ["/hardened", "/vulnerable"],
      limits: { maxRequests: 1 },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(reqBudget.requestsSent, 1);
    assert.ok(reqBudget.errorChecks >= 1);
  });

  it("runs CLI entrypoint end-to-end against local hardened fixture", async () => {
    const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            "--import",
            "tsx",
            "agents/security-privacy/src/cli.ts",
            "--url",
            `${fixture.baseUrl}/hardened`,
            "--authorized",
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
    assert.equal(parsed.overallStatus, "PASS");
    assert.equal(parsed.agent.slot, 6);
  });
});

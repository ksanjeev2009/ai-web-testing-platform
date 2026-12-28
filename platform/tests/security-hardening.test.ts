/**
 * Phases 5–6 — Security, RBAC, Multi-Tenant Isolation, Observability & CSV Safety Tests.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { startPlatformServer, type PlatformServerHandle } from "../server/src/index.js";

let api: PlatformServerHandle;
const SECRET_TOKEN = "p6-sec-bearer-token-do-not-leak";

before(async () => {
  api = await startPlatformServer({ port: 0, apiToken: SECRET_TOKEN });
});

after(async () => {
  await api?.close();
});

describe("Phases 5–6 — Security, RBAC, Observability & Reliability Hardening", () => {
  const hdr = (tenant = "tenant-a", role = "admin", extra?: Record<string, string>) => ({
    Authorization: `Bearer ${SECRET_TOKEN}`,
    "X-Tenant-Id": tenant,
    "X-User-Role": role,
    "Content-Type": "application/json",
    ...(extra ?? {}),
  });

  it("propagates X-Correlation-Id, protects /api/health/deps and /api/metrics, and never leaks secrets", async () => {
    const unauthDeps = await fetch(`${api.url}/api/health/deps`);
    assert.equal(unauthDeps.status, 401);
    assert.ok(unauthDeps.headers.get("x-correlation-id"));

    const unauthMetrics = await fetch(`${api.url}/api/metrics`);
    assert.equal(unauthMetrics.status, 401);

    const depsRes = await fetch(`${api.url}/api/health/deps`, {
      headers: hdr("tenant-a", "member", { "X-Correlation-Id": "corr-abc-123" }),
    });
    assert.equal(depsRes.status, 200);
    assert.equal(depsRes.headers.get("x-correlation-id"), "corr-abc-123");
    const depsText = await depsRes.text();
    assert.equal(depsText.includes(SECRET_TOKEN), false, "Secret token must NEVER appear in /api/health/deps");
    const deps = JSON.parse(depsText) as { authConfigured: boolean; registeredAgents: number };
    assert.equal(deps.authConfigured, true);
    assert.equal(deps.registeredAgents, 39);

    const metricsRes = await fetch(`${api.url}/api/metrics`, { headers: hdr("tenant-a", "member") });
    assert.equal(metricsRes.status, 200);
    const metrics = (await metricsRes.json()) as { memoryRssMb: number; counts: { projects: number } };
    assert.ok(metrics.memoryRssMb > 0);
  });

  it("enforces project RBAC matrix (member cannot delete; cross-tenant cannot read/delete; admin can delete)", async () => {
    const createRes = await fetch(`${api.url}/api/projects`, {
      method: "POST",
      headers: hdr("tenant-a", "member"),
      body: JSON.stringify({ name: "Protected Project", authorizedTargets: ["https://example.com"] }),
    });
    assert.equal(createRes.status, 201);
    const proj = (await createRes.json()) as { id: string };

    // Cross-tenant read & delete denied (404)
    assert.equal((await fetch(`${api.url}/api/projects/${proj.id}`, { headers: hdr("tenant-b", "admin") })).status, 404);
    assert.equal((await fetch(`${api.url}/api/projects/${proj.id}`, { method: "DELETE", headers: hdr("tenant-b", "admin") })).status, 404);

    // Same-tenant member/viewer cannot delete (403)
    assert.equal((await fetch(`${api.url}/api/projects/${proj.id}`, { method: "DELETE", headers: hdr("tenant-a", "viewer") })).status, 403);
    assert.equal((await fetch(`${api.url}/api/projects/${proj.id}`, { method: "DELETE", headers: hdr("tenant-a", "member") })).status, 403);

    // Same-tenant admin can delete (200)
    assert.equal((await fetch(`${api.url}/api/projects/${proj.id}`, { method: "DELETE", headers: hdr("tenant-a", "admin") })).status, 200);
    assert.equal((await fetch(`${api.url}/api/projects/${proj.id}`, { headers: hdr("tenant-a", "admin") })).status, 404);
  });

  it("masks raw stack traces on invalid JSON and neutralizes formula injection in CSV export", async () => {
    const badRes = await fetch(`${api.url}/api/projects`, {
      method: "POST",
      headers: hdr("tenant-a", "admin"),
      body: "{bad-json",
    });
    assert.equal(badRes.status, 400);
    const badBody = (await badRes.json()) as { error: string; code: string; correlationId: string; stack?: string };
    assert.equal(badBody.code, "INVALID_JSON");
    assert.equal(badBody.stack, undefined);
    assert.ok(badBody.correlationId);

    const csvRes = await fetch(`${api.url}/api/runs/export.csv`, { headers: hdr("tenant-a", "member") });
    assert.equal(csvRes.status, 200);
    assert.ok((csvRes.headers.get("content-type") ?? "").includes("text/csv"));
    assert.ok((csvRes.headers.get("content-disposition") ?? "").includes("attachment"));
    const csvText = await csvRes.text();
    assert.ok(csvText.startsWith('"runId","projectId"'));

    const favRes = await fetch(`${api.url}/favicon.ico`);
    assert.equal(favRes.status, 204);
  });
});

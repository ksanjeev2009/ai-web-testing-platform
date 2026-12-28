/**
 * Post-deployment / local smoke test for AI Quality Engineering Platform.
 * Usage: node scripts/smoke-test.mjs [BASE_URL]
 */
const baseUrl = (process.argv[2] || process.env.SMOKE_URL || "http://127.0.0.1:4100").replace(/\/+$/, "");

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

await check("GET /api/health returns ok=true and totalAgents>=39", async () => {
  const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data.ok !== true) throw new Error(`ok=${data.ok}`);
  if (typeof data.totalAgents !== "number" || data.totalAgents < 39) {
    throw new Error(`Expected >=39 agents, got ${data.totalAgents}`);
  }
});

await check("GET / serves dashboard HTML with CSP and X-Frame-Options", async () => {
  const res = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const csp = res.headers.get("content-security-policy");
  const xfo = res.headers.get("x-frame-options");
  if (!csp) throw new Error("Missing Content-Security-Policy header");
  if (xfo !== "DENY") throw new Error(`Unexpected X-Frame-Options: ${xfo}`);
  const html = await res.text();
  if (!html.includes("AI Quality Engineering Platform")) throw new Error("Unexpected HTML content");
});

await check("GET /api/agents returns JSON or 401 when auth is enabled", async () => {
  const res = await fetch(`${baseUrl}/api/agents`, { signal: AbortSignal.timeout(10_000) });
  if (res.status === 401) return; // Properly protected deployment
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.agents) || data.agents.length < 39) {
    throw new Error(`Expected >=39 agents in catalog`);
  }
});

if (process.exitCode) process.exit(process.exitCode);

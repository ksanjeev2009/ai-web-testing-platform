# Launch Readiness Report — Phases 5–8 (Honest Status Matrix)

## 1. Status Classification Key
- **Implemented & Tested:** Code exists and passed automated local verification.
- **Partially Verified:** Local/CI verified; live cloud/external dependency not yet attached.
- **Blocked / Not Yet Configured:** Requires external credentials, signing in, or paid/dedicated infrastructure.
- **Not Implemented:** Capability intentionally absent from the repository today.

## 2. Phase 5–8 Capability Matrix

| Area | Status | Evidence / Remaining Requirement |
| :--- | :--- | :--- |
| Multi-tenant RBAC (`viewer` / `member` / `admin` / `owner`) | Implemented & Tested | Enforced server-side across projects (DELETE = admin/owner only), scans, suites, baselines, datasets, and Agent 39 |
| Correlation IDs & safe error envelopes | Implemented & Tested | `X-Correlation-Id` echoed/generated on all `/api/*`; no raw stack traces returned |
| Dependency health (`/api/health/deps`) & metrics (`/api/metrics`) | Implemented & Tested | Authenticated (`401` when unauth); boolean config presence only (never leaks secrets) |
| Rate limiting, `Idempotency-Key`, bounded concurrency | Implemented & Tested | Per-tenant sliding window (`429` + `Retry-After`), dedupe, scan & perf-intel concurrency caps |
| Graceful shutdown (`SIGINT`/`SIGTERM`) & startup warnings | Implemented & Tested | `platform/server/src/cli.ts` drains active abort controllers; warns if `NODE_ENV=production` lacks `PLATFORM_API_TOKEN` |
| CSV export formula-injection neutralization | Implemented & Tested | `GET /api/runs/export.csv` neutralizes leading `=`, `+`, `-`, `@`, `\t`, `\r` |
| SQL Migrations (`0001`–`0003`) & RLS policies | Partially Verified | Agent 23 static lint **PASS (0 issues)**; **not yet applied to a live Supabase project** |
| Durable multi-node persistence & object storage | Blocked | Server currently uses in-memory maps; wire `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and Storage bucket |
| Backup & recovery restoration test | Not Yet Verified | Runbook documented below; restoration **must be tested** in staging after Supabase is connected |
| External `k6` distributed load testing | Not Implemented | Bounded HTTP sampling (`p50`/`p95`/`p99`) exists in Agent 5; `k6` binary not installed |
| Slots 40–50 (vs 50 intended) | Not Implemented | Repository has **39** real registered agents (`Slots 1–39`) + `live-site-scanner` |
| Staging / Production Hosting Deploy | Blocked | `vercel-plugin` / `netlify` awaiting sign-in; release workflow is tag/manual gated |

## 3. Environment Variable Names Checklist (Values NEVER Committed)
- Required for secured server: `PLATFORM_API_TOKEN`, `PLATFORM_PORT`, `NODE_ENV`
- Required for durable DB persistence (when wired): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`
- Browser runtime: `BROWSER_CHANNEL`, `BROWSER_EXECUTABLE_PATH`, `BROWSER_HEADLESS`, `ALLOW_LOOPBACK_FOR_LOCAL_TESTING` (keep `false` in production)
- Optional external providers: `GEMINI_API_KEY`, `OPENAI_API_KEY` (not yet wired), `HF_TOKEN`

## 4. Backup, Recovery & Rollback Checklist (RPO / RTO Target)
- **Target RPO:** <= 24 hours (Supabase daily automated backups once provisioned; PITR optional on paid tier).
- **Target RTO:** <= 30 minutes (redeploy previous known-good Git tag + run `node scripts/smoke-test.mjs <URL>`).
- **SQL migrations:** Expand-and-contract only (`0001`–`0003` are strictly additive). **Never** drop tables or truncate user data during rollback.
- **Verification before claiming backup readiness:** Restore a staging backup snapshot into an isolated test project and confirm row counts + RLS policies match.

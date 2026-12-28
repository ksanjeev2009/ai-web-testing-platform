# Production Readiness, Rollback & Extensibility Guide

## 1. Production-Readiness Checklist

| Area | Status | Notes |
| :--- | :--- | :--- |
| Bearer API Auth (`PLATFORM_API_TOKEN`) | Implemented & tested | Timing-safe comparison; returns `401` when enabled and missing/invalid |
| Tenant Isolation & RBAC (`X-Tenant-Id`, `X-User-Role`) | Implemented & tested | Cross-tenant reads return `404`; `viewer` blocked (`403`) on mutating routes |
| Target URL SSRF & Redirect Guards | Implemented & tested | Blocks loopback, RFC1918, cloud metadata (`169.254.169.254`) by default |
| Rate Limiting & Concurrency Caps | Implemented & tested | Per-tenant sliding window (`429` + `Retry-After`); bounded scan/perf-intel concurrency |
| Idempotent Scan Dispatch | Implemented & tested | `Idempotency-Key` deduplicates concurrent/repeated `POST /api/scans` |
| SQL Migrations & RLS Policies | Authored & linted (Agent 23) | `0001`, `0002`, `0003` **not yet applied to a live Supabase project** |
| Durable Cross-Process Worker Queue | Schema ready (`test_jobs`) | Current HTTP server executes async in-process; connect external worker before multi-node scale |
| Accessibility (Keyboard, ARIA, Live Regions) | Implemented | `role="tablist"`, `aria-selected`, `aria-live`, `:focus-visible`, explicit form labels |
| Independent Validator & Dataset Checksums | Implemented & tested | `platform/validator/` verifies 12 immutable datasets + grounding + binary metrics |
| Live Hosting / Vercel / Netlify Deployment | Manual setup required | Hosting MCP sign-in and deploy secrets not yet configured |
| Live LLM Provider (`GEMINI_API_KEY`) | Optional / not configured | Agent 39 & Agent 1 operate safely on deterministic offline fallback |
| Live Native Mobile / SMTP / SMS | Adapter boundary only | Explicitly flagged unavailable in Agent 32 & 36 |

## 2. Rollback & Recovery Runbook

1. **Application rollback:** In CI/hosting provider, promote the previous known-good Git tag (e.g., `git tag` history) rather than force-pushing `main`.
2. **Smoke verification:** Run `node scripts/smoke-test.mjs https://your-staging-or-prod-url`.
3. **Database safety:** All migrations (`0001`–`0003`) are strictly additive (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`). Never run destructive rollbacks (`DROP TABLE`, `TRUNCATE`) against customer records. Use expand-and-contract migrations.
4. **Interrupted jobs:** The `test_jobs` table tracks `lease_owner`, `lease_expires_at`, `attempt_count`, and `max_attempts` so a future background worker can safely reclaim stale leases without duplicate execution.

## 3. Adding a New Specialist Agent (Repeatable Procedure)

1. Confirm no duplicate capability exists via `npm run validate:registry`.
2. Create `agents/<agent-name>/src/` with strict TypeScript types (`SpecialistAgent` descriptor with unique `id`, `slot`, `version`, `capabilities`).
3. Enforce authorization confirmation, SSRF/redirect guards, timeouts, and secret redaction.
4. Register the descriptor in `platform/observability/src/index.ts` (and Agent 39's default catalog if applicable).
5. Add automated unit/fixture tests under `agents/<agent-name>/tests/`.
6. Add the test file to `package.json` `test` script and run `npm run validate:registry && npm run typecheck && npm run build && npm test`.

## 4. MCP Integrations Summary

- **Verified connected:** `github` plugin (`ksanjeev2009`).
- **Installed locally:** `chrome-devtools`, `context7_context7`, `playwright`, `supabase_mcp`, `shadcn`, `figma_figma`, `invideo_invideo`.
- **Awaiting user sign-in (optional for live deploys):** `vercel-plugin_vercel`, `netlify_netlify`.
- **Intentionally not added:** No unverified third-party MCP servers or paid cloud services.

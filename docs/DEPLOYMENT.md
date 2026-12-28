# Deployment & Local Operations Guide

## 1. Run Locally (Zero Extra Installs)

```bash
npm install
npm run typecheck
npm run build
npm test                  # Runs all unit, integration, Playwright, & platform tests
npm run platform:server   # Starts SaaS Control Plane API + Dashboard on http://127.0.0.1:4100
```

Set an API token before exposing beyond localhost:

```bash
PLATFORM_API_TOKEN=change-me-strong-token npm run platform:server
```

## 2. Architecture Split for Free-Tier Production

| Workload | Recommended Host | Why |
| :--- | :--- | :--- |
| Dashboard UI + Auth + API routes + Lightweight HTTP/static agents | Vercel / Render / Fly.io | Short-lived stateless requests |
| Playwright/Chromium browser scans (`scanLiveWebsite`, Agents 1, 3, 5, 8) | GitHub Actions runner or dedicated container worker | Serverless timeouts & Chromium binary size exceed Hobby limits |
| Database + Auth + RLS + Storage | Supabase (Free Tier) | Apply `supabase/migrations/0001_ai_qe_platform.sql` in an isolated/staging project first |

## 3. Supabase Migration Procedure

1. Create or choose an **isolated staging** Supabase project first (never run unreviewed migrations on production).
2. Review `supabase/migrations/0001_ai_qe_platform.sql` (linted by Agent 23).
3. Run migration via Supabase SQL Editor or `supabase db push`.
4. Set server-side environment variables: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (server worker ONLY — never expose to browsers!).
5. Keep Row-Level Security (RLS) enabled on all tenant-scoped tables.

## 4. Environment Variables (Placeholders Only)

See `.env.example` for all supported variables. Never commit `.env` or real credentials.

## 5. Honest Cost & Resource Notes

- Core test engines run locally with **zero paid LLM API calls**.
- Optional `GEMINI_API_KEY` and Hugging Face `HF_TOKEN` (for gated datasets) incur provider quotas/costs when enabled.
- Large datasets are accessed remotely via bounded pagination (`platform/datasets/`) so they never fill your development laptop's RAM or disk.

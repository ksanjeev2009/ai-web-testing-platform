# AGENTS.md — AI Web App Testing Platform

## Repository Scope
This repository is an incremental monorepo for the **AI Quality Engineering Platform** containing **39 registered specialist AI agents** plus a SaaS Control Plane API, Web Dashboard, Independent Validator, and Supabase RLS migrations.
Currently implemented:
- **Agents 1–10** — Core specialists & orchestrator (`browser-testing`, `api-testing`, `media-upload-testing`, `chatbot-eval`, `performance-testing`, `security-privacy`, `code-analysis`, `bug-verification`, `reporting`, `orchestrator`).
- **Agents 11–24** — Extended specialist testing agents (`accessibility`, `seo-metadata`, `link-checker`, `schema-contract`, `i18n-localization`, `dependency-audit`, `css-layout-audit`, `error-log-analyzer`, `dns-tls-audit`, `env-config-audit`, `rate-limit-check`, `webhook-verifier`, `db-migration-linter`, `release-readiness`).
- **Agent 25 (`agents/unified-coordinator/`)** — Unified 25-Agent Platform Coordinator combining unmodified Agents 1–10 + Agents 11–24 under one `SpecialistAgent` entrypoint.
- **Agents 26–37** — Directive specialists (`visual-regression`, `cicd-pr-testing`, `coverage-mutation`, `ai-security-eval`, `db-integrity`, `resilience-testing`, `mobile-device-testing`, `property-fuzz-testing`, `identity-auth-testing`, `realtime-ws-testing`, `notification-testing`, `observability-intelligence`).
- **Agent 38 (`agents/website-performance-intel/`)** — `WebsitePerformanceIntelligenceAgent` (real Playwright Chromium NavigationTiming, Web Vitals, `longtask` + LoAF fallback, cold/warm cache, baseline comparison, optional authorized backend telemetry).
- **Agent 39 (`agents/testing-assistant/`)** — `AITestingAssistantAgent` (tenant-isolated, evidence-grounded report intelligence, validated test planning, permission-gated tool proposals, prompt-injection refusal, deterministic offline fallback).
- **Live Website Scanner (`agents/live-site-scanner/`)** — Single-browser Playwright rendered-DOM multi-agent scanner.
- **Platform SaaS Layer (`platform/`)** — `contracts/`, `datasets/`, `multimodal/`, `evidence/`, `observability/`, `persistence/src/supabase-adapter.ts`, `validator/`, and `server/` (REST API + accessible web dashboard with RBAC, tenant isolation, rate limiting, `Idempotency-Key`, bounded concurrency, reports `.md`/`.json`, run comparison).
- **Supabase SQL Migrations (`supabase/migrations/`)** — `0001_ai_qe_platform.sql`, `0002_perf_intel_and_assistant.sql`, `0003_indexes_and_reliability.sql` (statically linted by Agent 23; **not yet applied to a live Supabase project**).
- **Operational Scripts (`scripts/`)** — `validate-registry.ts`, `validate-migrations.ts`, `smoke-test.mjs`.

**Not yet live / external setup required:** Live Supabase database connection, live Vercel/Netlify deployment, live paid LLM API key, Appium native mobile device farm, and live SMTP/SMS sandboxes. Do not claim external integrations are live unless verified.

## Engineering Rules
- Use strict TypeScript (`npm run typecheck`) and Node ESM (`"type": "module"`, `.js` extensions on relative imports).
- Keep browser execution deterministic. AI analysis is advisory only and must never override `PASS` / `FAIL` / `ERROR` outcomes.
- Enforce URL validation, target authorization, redirect validation, request limits, and timeouts on every navigation and sub-resource request.
- Never log, commit, or embed secrets, cookies, tokens, or generated screenshots/reports.
- Always clean up Playwright pages, contexts, and browser processes in `finally` blocks.
- Keep new dependencies minimal, free/open-source, and justified before adding.
- Do not push, deploy, or alter external services without explicit user approval.

## Common Commands
- Typecheck: `npm run typecheck`
- Build: `npm run build`
- Run Agent 1 automated tests: `npm test`
- Run local demo fixture: `npm run agent:browser:demo`
- Run CLI: `npm run agent:browser -- --url https://example.com --authorized`

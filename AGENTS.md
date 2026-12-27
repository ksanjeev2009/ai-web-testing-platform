# AGENTS.md — AI Web App Testing Platform

## Repository Scope
This repository is an incremental monorepo for a 10-agent AI Web App Testing Platform.
Currently implemented:
- **Agent 1 (`agents/browser-testing/`)** — AI Browser Testing Agent (Playwright-based, deterministic test execution, optional read-only AI failure explanations).
- **Agent 2 (`agents/api-testing/`)** — AI API & Backend Testing Agent (HTTP GET/POST/PUT/PATCH/DELETE testing, status/header/JSON validation, SSRF/redirect guards, redaction).
- **Agent 3 (`agents/media-upload-testing/`)** — AI File Upload & Media Testing Agent (multipart uploads, filename/traversal/MIME/size guards, media retrieval via Agent 2, preview checks via Agent 1).
- **Agent 4 (`agents/chatbot-eval/`)** — AI Chatbot & Model Evaluation Agent (multi-turn conversations, deterministic assertions/rubrics, repeatability, synthetic-secret guards, evidence-backed model comparison).
- **Agent 5 (`agents/performance-testing/`)** — AI Performance Testing Agent (bounded HTTP latency/percentiles/concurrency via Agent 2, browser page-load/FCP/LCP/CLS/resource timing via Agent 1, baseline comparison, hard safety caps).
- **Agent 6 (`agents/security-privacy/`)** — AI Security & Privacy Testing Agent (passive headers/cookies/CORS/disclosure/caching, SRI/mixed-content/tabnabbing, synthetic-secret & privacy-marker scans, authorized RBAC/cross-user checks, harmless canary reflection, strict SSRF/redaction guards).
- **Agent 7 (`agents/code-analysis/`)** — AI Source Code Analysis & Fix Suggestion Agent (scoped realpath-contained discovery, TS/JS AST & JSON syntax checks, secret redaction, optional safe `tsc --noEmit`, minimal suggest-only fix proposals, optional read-only AI advisor).
- **Agent 8 (`agents/bug-verification/`)** — AI Bug Verification & Quality Assurance Agent (multi-agent finding normalization, safe HTTP/browser/code reproduction, duplicate candidate detection, fix comparison, consequential-action & SSRF guards).
- **Agent 9 (`agents/reporting/`)** — AI Reporting & Recommendations Agent (grounded executive, technical, severity-grouped, and historical reports, traceable recommendations, Markdown/JSON/escaped-HTML outputs).
- **Agent 10 (`agents/orchestrator/`)** — Master Orchestrator Agent (central registry for Agents 1–9, strict workflow state machine, bounded concurrency/retries/timeouts, idempotency, cancellation, pluggable `InMemoryRunStore`).
- **Agents 11–24** — Extended specialist testing agents (`accessibility`, `seo-metadata`, `link-checker`, `schema-contract`, `i18n-localization`, `dependency-audit`, `css-layout-audit`, `error-log-analyzer`, `dns-tls-audit`, `env-config-audit`, `rate-limit-check`, `webhook-verifier`, `db-migration-linter`, `release-readiness`).
- **Agent 25 (`agents/unified-coordinator/`)** — Unified 25-Agent Platform Coordinator combining unmodified Agents 1–10 + Agents 11–24 under one single `SpecialistAgent` entrypoint.
- **Directive Specialist Agents 26–37** — `visual-regression`, `cicd-pr-testing`, `coverage-mutation`, `ai-security-eval`, `db-integrity`, `resilience-testing`, `mobile-device-testing`, `property-fuzz-testing`, `identity-auth-testing`, `realtime-ws-testing`, `notification-testing`, `observability-intelligence` (all connected via `createFullPlatformRegistry()`).

The REST API, Supabase persistence tables, durable background worker queue, and web dashboard UI are **not implemented yet**. Do not add fake stubs pretending they exist.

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

# Architecture — Agents 38 & 39 + Automated CI/CD

## New Independent Specialist Agents

1. **Agent 38 — `WebsitePerformanceIntelligenceAgent`** (`agents/website-performance-intel/`)
   - Measures **authorized target websites** via Playwright Chromium (cold/warm cache, multi-rep median & P95, DNS/TCP/TLS/TTFB/download/DCL/load, FCP/LCP/CLS, long tasks, slow/repeated/failed resources, optional heap growth).
   - Separates synthetic lab metrics from real-user field data (INP marked `null` honestly).
   - Never claims private DB/backend inspection without explicit `backendTelemetry`.
   - Warns and skips regression verdicts when comparing incompatible viewport or cache settings.

2. **Agent 39 — `AITestingAssistantAgent`** (`agents/testing-assistant/`)
   - Evidence-grounded report intelligence with explicit citations (`run`, `finding`, `agent`, `doc`).
   - Strict tenant scoping (never leaks another tenant's run IDs or findings).
   - Refuses prompt-injection instructions, enforces role-based action permissions, requires confirmation for consequential tools, validates test plans against real registered capabilities, and falls back deterministically when no LLM API key is configured.

## CI/CD & Rollback

- **`.github/workflows/ci.yml`:** Runs on push/PR/manual dispatch (`npm ci`, informational `npm audit`, `typecheck`, `build`, full `npm test` covering Agents 1–39 + SQL migration lint + SaaS API). Publishes `$GITHUB_STEP_SUMMARY`.
- **`.github/workflows/release-deploy.yml`:** Tag/manual-gated release workflow with pre-release validation gate, optional post-deploy `/api/health` smoke probe, and expand-and-contract rollback guidance.
- **`.github/dependabot.yml`:** Weekly grouped npm dependency update PRs (never auto-deploys to production).

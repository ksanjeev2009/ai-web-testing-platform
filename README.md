# AI Web App Testing Platform

Modular multi-agent platform for authorized, deterministic web application testing.

## Status

| Slot | Agent | Status |
| :--- | :--- | :--- |
| Agent 1 | **AI Browser Testing Agent** (`agents/browser-testing/`) | Implemented, verified & pushed |
| Agent 2 | **AI API & Backend Testing Agent** (`agents/api-testing/`) | Implemented, verified & pushed |
| Agent 3 | **AI File Upload & Media Testing Agent** (`agents/media-upload-testing/`) | Implemented, verified & pushed |
| Agent 4 | **AI Chatbot & Model Evaluation Agent** (`agents/chatbot-eval/`) | Implemented, verified & pushed |
| Agent 5 | **AI Performance Testing Agent** (`agents/performance-testing/`) | Implemented, verified & pushed |
| Agent 6 | **AI Security & Privacy Testing Agent** (`agents/security-privacy/`) | Implemented, verified & pushed |
| Agent 7 | **AI Source Code Analysis & Fix Suggestion Agent** (`agents/code-analysis/`) | Implemented, verified & pushed |
| Agent 8 | **AI Bug Verification & Quality Assurance Agent** (`agents/bug-verification/`) | Implemented, verified & pushed |
| Agent 9 | **AI Reporting & Recommendations Agent** (`agents/reporting/`) | Implemented, verified & pushed |
| Agent 10 | **Master Orchestrator Agent** (`agents/orchestrator/`) | Implemented, verified & pushed |
| Agents 11–24 | **Extended Specialist Agents** (`accessibility`, `seo-metadata`, `link-checker`, `schema-contract`, `i18n-localization`, `dependency-audit`, `css-layout-audit`, `error-log-analyzer`, `dns-tls-audit`, `env-config-audit`, `rate-limit-check`, `webhook-verifier`, `db-migration-linter`, `release-readiness`) | Implemented & verified |
| Agent 25 | **Unified 25-Agent Platform Coordinator** (`agents/unified-coordinator/`) | Implemented & verified (unifies Slots 1–25 without altering Agents 1–10) |
| Directive Agents 26–37 | `visual-regression`, `cicd-pr-testing`, `coverage-mutation`, `ai-security-eval`, `db-integrity`, `resilience-testing`, `mobile-device-testing`, `property-fuzz-testing`, `identity-auth-testing`, `realtime-ws-testing`, `notification-testing`, `observability-intelligence` | Implemented & connected via `createFullPlatformRegistry()` |
| Platform UI / REST API / Supabase | Central web dashboard, persistent DB & worker queue | Not implemented yet |

## Quick Start

```bash
npm install
npm run typecheck
npm run build
npm test
npm run agent:browser:demo
npm run agent:api -- --url https://api.example.com --authorized --config agents/api-testing/examples/sample-api-suite.json
npm run agent:upload -- --url https://app.example.com --authorized --config agents/media-upload-testing/examples/sample-upload-suite.json
npm run agent:chatbot -- --config agents/chatbot-eval/examples/sample-eval-dataset.json --url https://app.example.com --authorized
npm run agent:perf -- --url https://example.com --authorized --config agents/performance-testing/examples/sample-perf-suite.json
npm run agent:security -- --url https://example.com --authorized --config agents/security-privacy/examples/sample-security-suite.json
npm run agent:code -- --root . --authorized --config agents/code-analysis/examples/sample-analysis-config.json
npm run agent:qa -- --config agents/bug-verification/examples/sample-bug-findings.json
npm run agent:report -- --config agents/reporting/examples/sample-report-input.json --format md
npm run agent:orchestrator -- --list-agents
npm run scan:website -- --url https://example.com --authorized
npm run platform:server   # Launches SaaS Control Plane API + Dashboard at http://127.0.0.1:4100
```

See:
- [agents/browser-testing/README.md](./agents/browser-testing/README.md) — Agent 1 documentation
- [agents/api-testing/README.md](./agents/api-testing/README.md) — Agent 2 documentation
- [agents/media-upload-testing/README.md](./agents/media-upload-testing/README.md) — Agent 3 documentation
- [agents/chatbot-eval/README.md](./agents/chatbot-eval/README.md) — Agent 4 documentation
- [agents/performance-testing/README.md](./agents/performance-testing/README.md) — Agent 5 documentation
- [agents/security-privacy/README.md](./agents/security-privacy/README.md) — Agent 6 documentation
- [agents/code-analysis/README.md](./agents/code-analysis/README.md) — Agent 7 documentation
- [agents/bug-verification/README.md](./agents/bug-verification/README.md) — Agent 8 documentation
- [agents/reporting/README.md](./agents/reporting/README.md) — Agent 9 documentation
- [agents/orchestrator/README.md](./agents/orchestrator/README.md) — Agent 10 documentation
- [docs/PLATFORM_AUDIT.md](./docs/PLATFORM_AUDIT.md) — Honest 37-agent audit & architecture map
- [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) — Local ops, Supabase migration & deployment guide

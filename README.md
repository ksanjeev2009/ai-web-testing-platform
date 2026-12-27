# AI Web App Testing Platform

Modular multi-agent platform for authorized, deterministic web application testing.

## Status

| Slot | Agent | Status |
| :--- | :--- | :--- |
| Agent 1 | **AI Browser Testing Agent** (`agents/browser-testing/`) | Implemented, verified & pushed |
| Agent 2 | **AI API & Backend Testing Agent** (`agents/api-testing/`) | Implemented & tested (awaiting approval to commit/push) |
| Agents 3–10 | Specialist agents | Not implemented yet |
| Platform UI / API / Supabase / Orchestrator | Central dashboard & orchestration layer | Not implemented yet |

## Quick Start

```bash
npm install
npm run typecheck
npm run build
npm test
npm run agent:browser:demo
npm run agent:api -- --url https://api.example.com --authorized --config agents/api-testing/examples/sample-api-suite.json
```

See:
- [agents/browser-testing/README.md](./agents/browser-testing/README.md) — Agent 1 documentation
- [agents/api-testing/README.md](./agents/api-testing/README.md) — Agent 2 documentation

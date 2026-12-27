# AI Web App Testing Platform

Modular multi-agent platform for authorized, deterministic web application testing.

## Status

| Slot | Agent | Status |
| :--- | :--- | :--- |
| Agent 1 | **AI Browser Testing Agent** (`agents/browser-testing/`) | Implemented & tested |
| Agents 2–10 | Specialist agents | Not implemented yet |
| Platform UI / API / Supabase / Orchestrator | Central dashboard & orchestration layer | Not implemented yet |

## Quick Start

```bash
npm install
npm run typecheck
npm test
npm run agent:browser:demo
```

See [agents/browser-testing/README.md](./agents/browser-testing/README.md) for full architecture, configuration, security model, example input/output, limitations, and integration points.

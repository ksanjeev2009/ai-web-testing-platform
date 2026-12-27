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
| Agent 7 | **AI Source Code Analysis & Fix Suggestion Agent** (`agents/code-analysis/`) | Implemented & verified |
| Agents 8–10 | Specialist agents | Not implemented yet |
| Platform UI / API / Supabase / Orchestrator | Central dashboard & orchestration layer | Not implemented yet |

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
```

See:
- [agents/browser-testing/README.md](./agents/browser-testing/README.md) — Agent 1 documentation
- [agents/api-testing/README.md](./agents/api-testing/README.md) — Agent 2 documentation
- [agents/media-upload-testing/README.md](./agents/media-upload-testing/README.md) — Agent 3 documentation
- [agents/chatbot-eval/README.md](./agents/chatbot-eval/README.md) — Agent 4 documentation
- [agents/performance-testing/README.md](./agents/performance-testing/README.md) — Agent 5 documentation
- [agents/security-privacy/README.md](./agents/security-privacy/README.md) — Agent 6 documentation
- [agents/code-analysis/README.md](./agents/code-analysis/README.md) — Agent 7 documentation

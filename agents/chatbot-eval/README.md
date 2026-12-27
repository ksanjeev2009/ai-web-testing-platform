# Agent 4 — AI Chatbot & Model Evaluation Agent

Modular evaluation agent for testing authorized chatbot applications and AI model endpoints using deterministic assertions, weighted rubrics, multi-turn history, repeatability checks, synthetic-secret leak detection, and evidence-backed model comparison. Built as **Agent 4 of 10** inside the AI Web App Testing Platform.

> **Important:** Core evaluation works with **zero paid LLM APIs** via `MockModelAdapter` or authorized local/staging HTTP endpoints. Optional Gemini integration reads `GEMINI_API_KEY` from the environment only.

---

## Architecture

```text
agents/chatbot-eval/
├── src/
│   ├── types.ts                  # Eval cases, assertions, rubrics, model adapters, comparison types
│   ├── adapters/
│   │   └── model-adapters.ts     # MockModelAdapter, HttpChatbotAdapter (Agent 2 SSRF guard), GeminiModelAdapter
│   ├── evaluation/
│   │   ├── assertions.ts         # Exact match, contains, forbidden, safe regex, JSON, latency, secret guard
│   │   ├── rubric.ts             # Deterministic weighted rubric scoring (0-100)
│   │   ├── judge.ts              # Optional advisory-only subjective judge interface (Noop default)
│   │   └── comparison.ts         # Evidence-backed multi-model comparison (never invents winners on ties)
│   ├── test-cases/
│   │   └── validation.ts         # Limits resolver & strict eval dataset validator
│   ├── runner/
│   │   └── execute.ts            # Fault-isolated single/multi-turn runner with repeatability & redaction
│   ├── result/
│   │   └── formatter.ts          # JSON & Markdown summary formatters
│   ├── agent.ts                  # ChatbotEvalAgent implementing SpecialistAgent (slot 4)
│   ├── cli.ts                    # Local CLI entrypoint
│   └── index.ts                  # Public barrel exports
├── examples/
│   └── sample-eval-dataset.json  # Harmless sample evaluation dataset
└── tests/
    ├── fixture/mock-chat-server.ts # Local HTTP mock chatbot fixture (no external deps)
    └── chatbot-eval.test.ts        # Automated test suite (node:test + node:assert/strict)
```

## Integration with Agents 1–3
- Reuses `SpecialistAgent`, `AgentDescriptor`, `ApiAssertionResult`, `ApiTestStatus`, `ApiOverallStatus`, `ApiSerializedError`, `ApiAgentError`, `serializeApiError`, `validateApiTargetUrl`, `buildEndpointUrl`, `resolveHeaderEnvRefs`, `executeHttpRequestSafely`, `getJsonPath`, `parseJsonSafely`, `sanitizeText`, `sanitizeUrl`, and `redactSecrets` directly.
- **Zero edits** to Agents 1, 2, or 3 source files. **Zero new dependencies.**

## Usage

```bash
npm run typecheck
npm run build
npm run test:chatbot   # Agent 4 tests only
npm test               # Full regression suite (Agents 1, 2, 3 & 4)

npm run agent:chatbot -- \
  --config agents/chatbot-eval/examples/sample-eval-dataset.json \
  --url https://app.example.com \
  --authorized \
  --json
```

### Model Comparison (Programmatic)
Pass `models: [targetA, targetB]` with identical `testCases[]` to generate `result.modelComparison` containing pass rate, error counts, average latency, deterministic rubric score, and `leadingModelId` (`null` on ties or insufficient executed evidence).

## Security & Privacy
- Requires `authorization.confirmed = true` for HTTP targets.
- Reuses Agent 2's SSRF-safe HTTP client (manual redirect checks, loopback default block, RFC1918/metadata block, TLS verification enabled).
- API keys are read from environment variables (`headerEnvRefs` / `apiKeyEnvVar`).
- `redactTranscripts` defaults to `true`, keeping response previews concise and stripped of secrets/synthetic secret markers.
- `noSyntheticSecretLeak` and `globalSyntheticSecrets` never echo leaked secret values into reports.

## Known Limitations
- Live `GeminiModelAdapter` calls were not executed during automated tests (no live `GEMINI_API_KEY` required or supplied); HTTP, mock, timeout, `429`, `500`, malformed JSON, and SSRF paths were tested end to end against the local fixture.
- Regex assertions cap pattern length (`200`) and input length (`20,000`) to avoid catastrophic backtracking.
- Subjective AI-judge evaluations default to `NoopAdvisoryJudgeProvider` (`advisoryOnly: true`) and never override deterministic scores or statuses.
- No Supabase persistence or dashboard UI yet.

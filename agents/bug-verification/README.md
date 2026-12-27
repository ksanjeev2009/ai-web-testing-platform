# Agent 8 — AI Bug Verification & Quality Assurance Agent

Quality-control layer (`slot: 8`, `id: "agent-08-bug-verification"`) that normalizes findings from Agents 1–7, reproduces defects safely, detects duplicate candidates, verifies fixes, and separates genuine bugs from false positives and environment errors.

## Verification Statuses

- `reproduced`: Failed consistently across executed attempts with matching mismatch.
- `not_reproduced`: Met configured expected behavior on every attempt (does not prove a bug is impossible).
- `inconclusive`: Intermittent behavior or environment/network/setup error.
- `duplicate_candidate`: Pending finding corroborating another finding via multiple signals (never title alone).
- `blocked`: Stopped by authorization, SSRF, consequential-action, or non-read-only method policy.
- `previously_resolved`: Supported by explicit prior verification history when no active spec is run.
- `pending`: Valid evidence-only finding awaiting executable reproduction spec or human review.

## Integrations

- **Agent 1 (`browser-testing`):** Real Playwright UI reproduction via `BrowserTestingAgent`.
- **Agent 2 (`api-testing`):** SSRF-safe HTTP reproduction via `executeHttpRequestSafely` (`GET`/`HEAD` only by default).
- **Agent 7 (`code-analysis`):** Read-only static rule re-verification via `CodeAnalysisAgent`.
- **Adapters:** `fromSecurityFinding` (Agent 6) and `fromCodeFinding` (Agent 7).

## Usage

```bash
npm run agent:qa -- --config agents/bug-verification/examples/sample-bug-findings.json
npm run test:qa
```

## Limitations

- No database audit-history persistence yet (no Supabase schema exists in this repo).
- Never executes destructive/state-changing actions automatically.
- Core verification is deterministic and requires no LLM API key.

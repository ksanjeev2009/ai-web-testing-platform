# Agent 9 — AI Reporting & Recommendations Agent

Grounded reporting layer (`slot: 9`, `id: "agent-09-reporting"`) converting real results from Agents 1–8 into executive summaries, technical findings, severity-grouped breakdowns, historical comparisons, prioritized recommendations, and safe Markdown / JSON / HTML-escaped outputs.

## Guarantees

- Never fabricates metrics for agents that did not run.
- Blocked/skipped/unexecuted runs are never labeled as a complete success (`partial` / `blocked`).
- Absence from a later run is reported as `notObservedFindings`, never assumed fixed without Agent 8 verification.
- Strictly escapes untrusted content in HTML output (`escapeHtml` / `renderSafeHtmlSummary`).
- Optional AI narrative advisor is disabled unless `allowExternalAi: true`, with deterministic fallback on failure.

## Usage

```bash
npm run agent:report -- --config agents/reporting/examples/sample-report-input.json --format md
npm run test:report
```

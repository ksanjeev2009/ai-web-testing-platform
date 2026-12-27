# Agent 5 — AI Performance Testing Agent

Safe, bounded HTTP latency/throughput and browser page-load performance testing agent for authorized web applications and APIs. Built as **Agent 5 of 10** inside the AI Web App Testing Platform.

> **Important:** Agent 5 enforces conservative hard caps (`maxSamplesPerTest <= 50`, `maxConcurrency <= 5`, `maxTotalRequestsPerRun <= 100`, `maxDurationMs <= 60s`). It is **not** a stress-test, load-attack, or DDoS tool. Requires `authorization.confirmed = true` (or `--authorized` in the CLI).

---

## Architecture

```text
agents/performance-testing/
├── src/
│   ├── types.ts                  # Profiles, thresholds, latency/browser metrics, baseline deltas
│   ├── metrics/calculator.ts     # Pure percentile math with minimum-sample honesty guards
│   ├── comparison/baseline.ts    # Noise-aware deterministic baseline-vs-current comparator
│   ├── evaluation/thresholds.ts  # SLO threshold assertions & evidence-based bottleneck findings
│   ├── test-cases/validation.ts  # Hard safety caps & config validator (GET/POST only)
│   ├── http/sampler.ts           # Warmup, sequential & bounded-concurrency HTTP sampler (reuses Agent 2)
│   ├── browser/metrics.ts        # Real Playwright/Chrome nav/FCP/LCP/CLS/resource timing (reuses Agent 1)
│   ├── runner/execute.ts         # Fault-isolated runner & SKIPPED integrity
│   ├── result/formatter.ts       # JSON & Markdown summary formatters
│   ├── agent.ts                  # PerformanceTestingAgent implementing SpecialistAgent (slot 5)
│   ├── cli.ts                    # Local CLI entrypoint
│   └── index.ts                  # Public barrel exports
├── examples/
│   └── sample-perf-suite.json    # Safe baseline + repeat sampling config
└── tests/
    ├── fixture/perf-server.ts    # Local HTTP & asset fixture server
    └── performance-agent.test.ts # Functional, metrics, security, browser & CLI tests
```

## Implemented vs. Unavailable Metrics
- **Implemented (HTTP):** `attemptedRequests`, `successfulRequests`, `failedRequests`, `timeoutCount`, `errorRate`, `timeoutRate`, `totalBytesTransferred`, `maxSingleResponseBytes`, `throughputRps` (when `>= 2` successes), `minMs`, `maxMs`, `avgMs`, `p50Ms`, `p95Ms` (requires `>= 5` samples), `p99Ms` (requires `>= 20` samples).
- **Implemented (Browser via Agent 1 Playwright):** `navigationDurationMs`, `domContentLoadedMs`, `loadEventMs`, `fcpMs`, `lcpMs` (when emitted), `cls` (when emitted), `resourceCount`, `totalTransferBytes`, `failedResourceCount`, `duplicateResourceUrls`, `slowResources`, `largeResources`, `consoleErrorCount`.
- **Explicitly unavailable (never faked as `0`):** `inpMs` is reported as `null` and listed inside `unavailableMetrics[]` because INP requires real interactive user input sequences.

## Integration with Agents 1–4
- Reuses Agent 2's `executeHttpRequestSafely`, `validateApiTargetUrl`, `buildEndpointUrl`, `resolveHeaderEnvRefs`, and `serializeApiError`.
- Reuses Agent 1's `launchIsolatedBrowser`, `createGuardedContext`, `closeBrowserSafely`, `TestDiagnosticsCollector`, and `resolveRunnerLimits`.
- Zero edits to Agents 1–4. Zero new dependencies.

## Usage

```bash
npm run typecheck
npm run build
npm run test:perf    # Agent 5 tests only
npm test             # Full regression suite (Agents 1–5)

npm run agent:perf -- \
  --url https://example.com \
  --authorized \
  --config agents/performance-testing/examples/sample-perf-suite.json \
  --json
```

## Known Limitations
- Small samples (`< 5` for `p95`, `< 20` for `p99`) intentionally return `null` with `percentileNote` to prevent misleading tail-latency claims.
- Browser measurements run against a single Chromium navigation; multi-user load testing and distributed telemetry belong to dedicated external infrastructure, not this bounded agent.
- Optional AI summarization is not wired inside Agent 5; core metrics and bottleneck findings are 100% deterministic.

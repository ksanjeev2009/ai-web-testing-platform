# Agent 1 — AI Browser Testing Agent

Independent, production-minded Playwright browser testing module for authorized websites and web applications. Designed as **Agent 1 of 10** inside the AI Web App Testing Platform.

> **Important:** Only test websites you own or have explicit permission to test. Agent 1 requires `authorization.confirmed = true` (or `--authorized` in the CLI) before launching a browser.

---

## Architecture

```text
agents/browser-testing/
├── src/
│   ├── types.ts                  # Shared SpecialistAgent interface + all Agent 1 I/O & error types
│   ├── security/
│   │   └── url-validator.ts      # SSRF guard, scheme/creds/metadata/RFC1918/DNS checks, origin scoping
│   ├── browser/
│   │   └── lifecycle.ts          # Isolated BrowserContext per test, route interceptor, safe teardown
│   ├── test-cases/
│   │   └── validation.ts         # Limits resolver, config validation, default smoke-test suite
│   ├── diagnostics/
│   │   ├── redactor.ts           # Token/API-key/JWT/cookie/query redaction & text sanitization
│   │   └── collector.ts          # Console/pageerror/network capture + bounded PNG screenshots
│   ├── ai/
│   │   └── analyzer.ts           # Optional advisory-only AI failure analyzer (Noop default + Gemini REST)
│   ├── runner/
│   │   ├── assertions.ts         # Deterministic assertions (HTTP, URL, title, DOM, links, forms, console)
│   │   └── execute.ts            # Fault-isolated test runner with timeouts & immutable status
│   ├── result/
│   │   └── formatter.ts          # JSON & Markdown summary formatters
│   ├── agent.ts                  # BrowserTestingAgent class implementing SpecialistAgent
│   ├── cli.ts                    # Local CLI entrypoint
│   └── index.ts                  # Public barrel exports
├── examples/
│   ├── sample-suite.json         # Example declarative test suite
│   └── email-dataset.json        # Synthetic 12-case email validation dataset (no real PII)
└── tests/
    ├── fixture/demo-server.ts    # Controlled local HTTP demo site (zero external deps)
    ├── run-demo.ts               # Convenience demo script
    ├── email-dataset.test.ts     # Data-driven synthetic email test suite
    └── agent.test.ts             # Core automated test suite (node:test + node:assert/strict)
```

### Design Guarantees
1. **Deterministic verification first:** Pass/fail/error status is determined strictly by Playwright execution and explicit assertions. A test with zero assertions is rejected so `PASS` is never claimed without verification.
2. **Advisory AI only:** Optional AI explanations run *after* deterministic status is finalized, carry `advisoryOnly: true`, never override `PASS` / `FAIL` / `ERROR`, and gracefully return `null` on outage.
3. **Fault isolation:** Each test executes in its own isolated `BrowserContext`. A failure, missing element, or timeout in one test never crashes subsequent tests.
4. **Target safety & SSRF protection:** Every initial URL, test URL, navigation, redirect hop, sub-resource request, and `noBrokenLinks` check is validated against `http`/`https`, authorization scope, private/loopback/link-local/CGNAT/metadata IP ranges, IPv4-mapped IPv6 addresses, and DNS lookup results.
5. **Zero secret leakage:** Redacts Bearer/Basic headers, cookies, JWTs, common API key prefixes, and sensitive query/hash parameters from URLs, console errors, network summaries, and AI payloads.
6. **Guaranteed cleanup:** Contexts and browser instances always close in `finally` blocks, tracked inside `result.cleanup`.

---

## Setup & Local Execution

### Prerequisites
- Node.js `>= 20` (tested on `v24.21.0`)
- Google Chrome installed (default `BROWSER_CHANNEL=chrome`), **or** install Playwright's Chromium binary:
  ```bash
  npx playwright-core install chromium
  ```

### Install & Verify
```bash
npm install
npm run typecheck
npm run build
npm test                  # Runs core + synthetic email dataset tests
npm run test:emails       # Runs only the 12-case synthetic email dataset suite
npm run agent:browser:demo
```

### Run the CLI Against an Authorized Target
```bash
# Default smoke test suite
npm run agent:browser -- --url https://example.com --authorized

# Custom configurable test suite + JSON output file
npm run agent:browser -- \
  --url https://example.com \
  --authorized \
  --scope "owner-production-smoke" \
  --config agents/browser-testing/examples/sample-suite.json \
  --output artifacts/report.json \
  --json
```

### CLI Flags
| Flag | Description |
| :--- | :--- |
| `--url <url>` | Target `http://` or `https://` URL (required) |
| `--authorized` | Explicitly confirms ownership or permission to test (required) |
| `--scope <note>` | Optional note stored in `authorizationScope` |
| `--config <path>` | Path to a JSON file containing `testCases` |
| `--output <path>` | Write full JSON result to disk |
| `--headed` | Show browser window (default is headless) |
| `--allow-loopback` | Explicit opt-in for local fixtures (`127.0.0.1` / `localhost`) only |
| `--ai` | Enable optional advisory AI failure analysis (when `AI_PROVIDER` + key are set) |
| `--json` | Emit JSON instead of Markdown summary |

---

## Environment Variables

Copy `.env.example` to `.env` if you want to override defaults (do **not** commit `.env`):

| Variable | Placeholder / Default | Purpose |
| :--- | :--- | :--- |
| `BROWSER_CHANNEL` | `chrome` | `chrome`, `msedge`, or blank for bundled Chromium |
| `BROWSER_EXECUTABLE_PATH` | *(empty)* | Explicit path to Chrome/Chromium binary |
| `BROWSER_HEADLESS` | `true` | Run headless (`true` \| `false`) |
| `ALLOW_LOOPBACK_FOR_LOCAL_TESTING` | `false` | **Must stay `false` in production/server deployments** |
| `BROWSER_AGENT_ARTIFACTS_DIR` | `./artifacts` | Directory for failure screenshots (gitignored) |
| `AI_PROVIDER` | `none` | `none` \| `gemini` |
| `GEMINI_API_KEY` | `your_gemini_api_key_here` | Optional free-tier Gemini API key (only used if `AI_PROVIDER=gemini`) |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model ID for advisory failure explanations |
| `AI_ANALYSIS_TIMEOUT_MS` | `15000` | Timeout for optional AI request |

---

## Example Input (Programmatic)

```ts
import { BrowserTestingAgent } from "./agents/browser-testing/src/index.js";

const agent = new BrowserTestingAgent();
const result = await agent.run({
  targetUrl: "https://example.com",
  authorization: {
    confirmed: true,
    scopeNote: "owner-smoke-test",
  },
  limits: {
    navigationTimeoutMs: 15_000,
    testTimeoutMs: 30_000,
    maxRequestsPerTest: 100,
  },
  testCases: [
    {
      id: "home-smoke",
      name: "Homepage loads cleanly",
      description: "Verifies HTTP 200, visible heading, and zero console errors.",
      assertions: [
        { type: "httpStatus", equals: 200 },
        { type: "elementVisible", selector: "h1" },
        { type: "noConsoleErrors" },
      ],
    },
  ],
});
```

## Example Output (Truncated)

```json
{
  "runId": "5c1d7e2a-4c32-4f82-9a19-1c2d3e4f5a6b",
  "agent": {
    "id": "agent-01-browser-testing",
    "name": "AI Browser Testing Agent",
    "version": "0.1.0",
    "slot": 1
  },
  "targetUrl": "https://example.com/",
  "authorizationScope": "owner-smoke-test",
  "startedAt": "2026-12-27T09:30:00.000Z",
  "completedAt": "2026-12-27T09:30:01.420Z",
  "durationMs": 1420,
  "overallStatus": "PASS",
  "totalTests": 1,
  "passedTests": 1,
  "failedTests": 0,
  "errorTests": 0,
  "aiAnalysisEnabled": false,
  "tests": [
    {
      "id": "home-smoke",
      "name": "Homepage loads cleanly",
      "status": "PASS",
      "expectedBehavior": "All 3 assertion(s) pass.",
      "actualBehavior": "All 3 assertion(s) passed.",
      "diagnostics": {
        "finalUrl": "https://example.com/",
        "pageTitle": "Example Domain",
        "httpStatus": 200,
        "requestsSent": 1,
        "redirectsFollowed": 0,
        "blockedRequests": 0,
        "consoleErrors": [],
        "networkIssues": [],
        "screenshots": []
      }
    }
  ],
  "cleanup": {
    "browserLaunched": true,
    "browserClosed": true,
    "contextsOpened": 1,
    "contextsClosed": 1
  }
}
```

---

## Current Limitations
- Runs locally/in-process with a single Chromium instance (no distributed job queue or container sandbox yet).
- DNS resolution checks reduce DNS rebinding risk, but true server-side multi-tenant isolation requires running browsers inside ephemeral containers/egress-filtered network namespaces.
- Does not handle authenticated login flows, MFA, or CAPTCHAs (by design — never bypasses security controls).
- Screenshots are stored on the local filesystem under `artifacts/` (gitignored), not uploaded to object storage yet.
- Does not persist runs to Supabase yet (deliberately decoupled so the engine works standalone).

## Future Integration Points
- **Master Orchestrator & Agents 2–10:** Reuse `AgentDescriptor` and `SpecialistAgent<TInput, TOutput>` from `src/types.ts`.
- **Backend API:** Call `BrowserTestingAgent.run(input)` behind an authenticated job worker with strict rate limits and `allowLoopbackForLocalTesting: false`.
- **Central Dashboard:** Stream live progress via `hooks` (`onBrowserLaunched`, `onTestCompleted`, etc.) and render `BrowserTestRunResult` JSON directly.
- **Supabase Persistence:** Add a separate repository adapter that stores `runId`, summary counts, timestamps, target URL, and artifact keys without modifying the core browser engine.

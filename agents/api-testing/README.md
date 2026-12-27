# Agent 2 — AI API & Backend Testing Agent

Modular, deterministic HTTP API testing agent for authorized APIs and backend endpoints. Built as **Agent 2 of 10** inside the AI Web App Testing Platform.

> **Important:** Only test APIs you own or have explicit permission to test. Agent 2 requires `authorization.confirmed = true` (or `--authorized` in the CLI) before sending any HTTP request. It does **not** perform penetration testing, load testing, destructive fuzzing, or authentication bypass.

---

## Architecture

```text
agents/api-testing/
├── src/
│   ├── types.ts                  # Typed inputs, outputs, assertions, limits & shared contract re-exports
│   ├── errors/
│   │   └── handler.ts            # Structured ApiAgentError & category serializer (assertion/network/timeout/security/validation/execution)
│   ├── security/
│   │   └── target-guard.ts       # URL validation (reuses Agent 1 SSRF guard), method allowlist, sensitive header redaction
│   ├── test-cases/
│   │   └── validation.ts         # Limits resolver & test suite definition validator
│   ├── http/
│   │   └── client.ts             # Bounded native fetch executor, manual redirect hopping, timeout & streaming size caps
│   ├── validation/
│   │   └── response.ts           # Safe JSON parsing & prototype-pollution-safe dot-path lookup
│   ├── assertions/
│   │   └── evaluator.ts          # Status, Content-Type, headers, JSON structure, required fields & value assertions
│   ├── runner/
│   │   └── execute.ts            # Fault-isolated test runner (independent per-test execution)
│   ├── result/
│   │   └── formatter.ts          # JSON & Markdown summary formatters
│   ├── agent.ts                  # ApiTestingAgent implementing SpecialistAgent<ApiTestRunInput, ApiTestRunResult>
│   ├── cli.ts                    # Local CLI entrypoint
│   └── index.ts                  # Public barrel exports
├── examples/
│   └── sample-api-suite.json     # Example reusable API test suite
└── tests/
    ├── fixture/api-server.ts     # Controlled local HTTP mock API server (zero external deps)
    └── api-agent.test.ts         # Automated test suite (node:test + node:assert/strict)
```

---

## Setup & Usage

Requires Node.js `>= 20` and **zero extra dependencies** (uses native `fetch`, `AbortController`, `ReadableStream`, and `node:test`). Does not require Supabase or Playwright to run locally.

```bash
# Typecheck, build, and run all tests (Agent 1 + Agent 2)
npm run typecheck
npm run build
npm test

# Run only Agent 2 tests
npm run test:api

# Run Agent 2 CLI against an authorized API
npm run agent:api -- \
  --url https://api.example.com \
  --service example-api \
  --authorized \
  --methods GET,POST \
  --config agents/api-testing/examples/sample-api-suite.json \
  --output artifacts/api-report.json \
  --json
```

### CLI Flags
| Flag | Description |
| :--- | :--- |
| `--url <url>` | Base URL of authorized target API (`http://` or `https://`, required) |
| `--config <path>` | JSON file containing `testCases[]` (required) |
| `--authorized` | Explicitly confirms ownership or permission to test (required) |
| `--service <name>` | Optional friendly service name in reports |
| `--scope <note>` | Optional authorization note |
| `--methods <list>` | Optional comma-separated allowlist (e.g., `GET,POST`) |
| `--allow-loopback` | Explicit opt-in for local fixtures (`127.0.0.1` / `localhost`) only |
| `--output <path>` | Save structured JSON report to file |
| `--json` | Emit JSON instead of Markdown summary |

---

## Input & Output Format

### Example Input (Programmatic)
```ts
import { ApiTestingAgent } from "./agents/api-testing/src/index.js";

const agent = new ApiTestingAgent();
const result = await agent.run({
  targetUrl: "https://api.example.com",
  serviceName: "example-api",
  authorization: { confirmed: true, scopeNote: "owner-staging" },
  permittedMethods: ["GET", "POST"],
  limits: {
    requestTimeoutMs: 10_000,
    maxResponseBytes: 1_048_576,
    maxRequestsPerRun: 50,
  },
  testCases: [
    {
      id: "health",
      name: "Health endpoint responds 200",
      description: "Checks status, Content-Type, and JSON status field.",
      method: "GET",
      pathOrUrl: "/api/health",
      expectedStatus: 200,
      expectedContentType: "application/json",
      requiredJsonFields: ["status"],
      jsonAssertions: [{ type: "equals", path: "status", expected: "ok" }],
    },
  ],
});
```

### Output Structure (`ApiTestRunResult`)
Returns:
- `runId`, `agent` (`AgentDescriptor`, slot `2`, id `"agent-02-api-testing"`), `targetService`, `targetUrl`, `authorizationScope`
- `startedAt`, `completedAt`, `durationMs`
- `overallStatus` (`"PASS" | "FAIL" | "SKIPPED" | "ERROR"`)
- `totalTests`, `passedTests`, `failedTests`, `skippedTests`, `errorTests`, `requestsSent`, `blockedRequests`
- `tests[]`: each containing `id`, `name`, `description`, `endpoint` (query tokens redacted), `method`, `expectedStatus`, `actualStatus`, `status` (`"PASS" | "FAIL" | "SKIPPED" | "ERROR"`), `durationMs`, `expectedBehavior`, `actualBehavior`, `assertions[]`, `responseMeta` (`contentType`, `bytesRead`, `redirectsFollowed`, `sanitizedHeaders`), `failureExplanation?`, `recommendation?`, and `error?` (`code`, `category`, `message`, `retryable`, `details`).

Raw response bodies are **not** stored in the report.

---

## Security Behaviour
- **Authorization & SSRF:** Reuses Agent 1's `validateTargetUrl` on the base URL, every test endpoint, and every manual `3xx` redirect hop (`redirect: "manual"`). Blocks `localhost`/loopback (unless explicit local fixture opt-in), RFC1918 private networks, cloud metadata (`169.254.169.254`, `metadata.google.internal`, `fd00:ec2::254`), IPv4-mapped IPv6, non-`http(s)` schemes, embedded credentials, and disallowed external origins.
- **Method Allowlist & Destructive Safeguard:** Restricts requests to `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, further filterable via `permittedMethods`. `DELETE` requests require explicit opt-in via either `options.allowDestructiveMethods = true` or listing `"DELETE"` explicitly in `permittedMethods`.
- **Secret Env References:** Use `headerEnvRefs` (e.g., `{ "Authorization": "API_AUTH_TOKEN" }`) so credentials come from environment variables at runtime instead of being hardcoded in test suite JSON configs.
- **TLS Verification:** Always left enabled (never disabled).
- **Redaction:** Sensitive headers (`Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, any header containing `token`/`secret`/`password`/`auth`/`api-key`/`cookie`/`session`) are redacted to `[REDACTED]`. Query params/tokens in URLs and error messages are sanitized via Agent 1's `sanitizeUrl` / `sanitizeText`.
- **Resource Limits:** Per-request `AbortController` timeout, `maxRequestsPerRun`, `maxRedirects`, and streaming `maxResponseBytes` cap (cancels oversized bodies immediately).
- **Untrusted Responses:** API responses are parsed strictly as data; prototype-pollution keys (`__proto__`, `constructor`, `prototype`) are blocked during JSON path lookup.

## Limitations & Future Work
- Supports JSON request/response bodies; multipart file uploads, GraphQL-specific AST assertions, and OpenAPI/Swagger auto-import are not yet implemented.
- Does not include an AI failure-explanation provider yet (easy to attach later using the same advisory-only pattern as Agent 1).
- DNS lookup mitigates basic DNS rebinding, but production multi-tenant server execution should still enforce OS/container-level egress firewalling.
- Runs locally/in-process with no Supabase persistence yet.

## Integration with Agent 1 & Future Orchestrator
- Implements the exact same `SpecialistAgent<TInput, TOutput>` interface as Agent 1 (`agent-01-browser-testing`), exposing `AgentDescriptor` (`slot: 2`) and progress `hooks` (`onTestStarted`, `onTestCompleted`).
- Zero Chromium dependency means Agent 2 can run directly inside **Vercel Hobby** serverless API routes alongside the future orchestrator, while Agent 1 runs Playwright jobs on GitHub Actions.
- Complements Agent 1 cleanly: Agent 1 verifies UI/DOM/form workflows in Chrome; Agent 2 validates backend API endpoints, status codes, headers, and JSON contracts directly.

# Agent 6 — AI Security & Privacy Testing Agent

Modular, non-destructive security and privacy configuration auditor for authorized web applications and APIs (`slot: 6`, `id: "agent-06-security-privacy"`).

## Capabilities

- **Security headers & caching:** HSTS (HTTPS targets), CSP unsafe directives (`'unsafe-inline'`, `'unsafe-eval'`, `*`), `X-Content-Type-Options: nosniff`, framing protection (`X-Frame-Options` / `frame-ancestors`), `Referrer-Policy`, `Permissions-Policy`, server/framework version disclosure (`Server`, `X-Powered-By`, etc.), and `Cache-Control` on cookie-issuing responses.
- **Cookie flags:** Inspects `HttpOnly`, `Secure`, `SameSite`, and `SameSite=None` without `Secure`. Cookie **values** are unconditionally discarded/redacted.
- **CORS configuration:** Passive check plus optional benign `Origin` reflection probe (`https://untrusted-audit-probe.invalid`), flagging wildcard+credentials and arbitrary origin reflection.
- **HTML & privacy hygiene:** Mixed `http://` content on HTTPS pages, cross-origin scripts missing Subresource Integrity (SRI), `target="_blank"` missing `rel="noopener"`, accidental credential/API-key pattern exposure (matched types only; values never logged), and caller-supplied `syntheticPrivacyMarkers` exposure checks (values never echoed).
- **Optional sensitive config path check:** Probes `/.env` and `/.git/config` when explicitly enabled (`checkSensitiveConfigPaths: true`), reporting status/structure only without recording file contents.
- **Authorized access-control matrix:** Unauthenticated access gate, positive authorized role control, forbidden lower-privilege role check (RBAC), and cross-user isolation check (owner vs. second synthetic user) using runtime `headerEnvRefs`.
- **Harmless canary reflection check:** Sends a benign non-executable marker (`agent6<canary>probe`) via GET query parameter and reports unencoded HTML reflection as `suspected` (not proof of exploitability).
- **Deterministic scoring & reporting:** Deduplicates findings, computes 0–100 score (`A`–`F`), tracks severity (`critical` | `high` | `medium` | `low` | `info`) and disposition (`confirmed` | `suspected` | `inconclusive` | `passed` | `not_tested`), and lists `explicitLimitations` and `checksNotPerformed` honestly.

## Safety & SSRF Controls

- Requires explicit `authorization.confirmed = true` before any network call.
- Strictly read-only HTTP `GET` requests only; zero exploitation, brute-forcing, or destructive actions.
- Reuses Agent 2's `validateApiTargetUrl` and `executeHttpRequestSafely` (`redirect: "manual"`, per-hop redirect validation, loopback/private/cloud-metadata rejection, origin scoping, request/redirect/response-size/timeout budgets).
- Reuses Agent 1's `sanitizeText` and `sanitizeUrl` so secrets, tokens, cookies, and query credentials are redacted.
- Zero external paid dependencies and no LLM API key required.

## Usage

### CLI

```bash
# Passive audit against an authorized target
npm run agent:security -- --url https://example.com --authorized

# With a JSON suite config and file output
npm run agent:security -- --config agents/security-privacy/examples/sample-security-suite.json --output security-report.json
```

### Programmatic

```ts
import { SecurityPrivacyAgent } from "./agents/security-privacy/src/index.js";

const agent = new SecurityPrivacyAgent();
const result = await agent.run({
  targetUrl: "https://example.com",
  authorization: { confirmed: true, scopeNote: "Authorized passive audit" },
  paths: ["/"],
  options: { checkCorsReflection: true, failOnSeverity: "medium" },
});
```

### Run Tests

```bash
npm run test:security
```

## Integration Points

- **Shared contract:** Implements `SpecialistAgent<SecurityPrivacyInput, SecurityPrivacyResult>` with `AgentDescriptor` (`slot: 6`).
- **Agent 1 (`browser-testing`):** Reuses `sanitizeText` and `sanitizeUrl`.
- **Agent 2 (`api-testing`):** Reuses `executeHttpRequestSafely`, `validateApiTargetUrl`, `buildEndpointUrl`, `resolveHeaderEnvRefs`, `ApiAgentError`, and `serializeApiError`.
- **Agents 3–5:** Unmodified; future Master Orchestrator can combine Agent 6 findings with Agents 1–5 results via the shared `SpecialistAgent` contract.

## Known Limitations

- Does not perform active exploitation (SQLi/XSS/command injection payloads), credential brute-forcing, or destructive tests.
- DNS rebinding mitigation checks resolved IPs prior to fetch; kernel-level socket IP pinning is not yet implemented.
- TLS cipher-suite grading, certificate chain auditing, and port scanning require dedicated network tooling outside this agent.
- A passing check does not prove the entire application is free of vulnerabilities.

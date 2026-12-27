# Agent 3 — AI File Upload & Media Testing Agent

Modular, security-conscious testing agent for authorized `multipart/form-data` file uploads, validation rules, boundary conditions, media/thumbnail retrieval, and rendered preview verification. Built as **Agent 3 of 10** inside the AI Web App Testing Platform.

> **Important:** Only test authorized targets using harmless test fixtures. Never upload real users' files, executable payloads, or untrusted files to public systems. Requires `authorization.confirmed = true` (or `--authorized` in the CLI).

---

## Architecture

```text
agents/media-upload-testing/
├── src/
│   ├── types.ts                  # Typed inputs, outputs, categories, media & preview checks
│   ├── security/
│   │   └── filename-guard.ts     # Path traversal blocking, Unicode-safe sanitization, MIME/ext & magic-byte checks
│   ├── storage/
│   │   └── temp-workspace.ts     # Isolated per-run temp directory with boundary-checked cleanup
│   ├── test-cases/
│   │   └── validation.ts         # Limits resolver & strict suite config validation
│   ├── http/
│   │   └── multipart-client.ts   # Native FormData/Blob/fetch uploader, manual SSRF redirects & size caps
│   ├── assertions/
│   │   └── evaluator.ts          # Status, headers, MIME match, JSON checks & Agent 2 media GET retrieval
│   ├── browser/
│   │   └── preview-check.ts      # Real Agent 1 (Playwright/Chrome) adapter for rendered media preview pages
│   ├── runner/
│   │   └── execute.ts            # Fault-isolated runner guaranteeing temp cleanup & SKIPPED integrity
│   ├── result/
│   │   └── formatter.ts          # JSON & Markdown summary formatters
│   ├── agent.ts                  # MediaUploadTestingAgent implementing SpecialistAgent (slot 3)
│   ├── cli.ts                    # Local CLI entrypoint
│   └── index.ts                  # Public barrel exports
├── examples/
│   └── sample-upload-suite.json  # Example configurable suite (base64 1x1 PNG)
└── tests/
    ├── fixture/harmless-bytes.ts # Harmless deterministic PNG/JPEG/PDF/WAV/MP4/corrupted fixtures
    ├── fixture/upload-server.ts  # Controlled local multipart + media + preview HTTP server
    └── upload-agent.test.ts      # Functional, security, integration & regression test suite
```

## Integration with Agents 1 & 2 (Zero Duplication)
- **Agent 1 (`agents/browser-testing/`):** Reuses `BrowserTestingAgent` inside `browser/preview-check.ts` to verify rendered `<img>`/`<video>`/`<audio>` preview pages in real Chrome, and reuses `sanitizeText`, `sanitizeUrl`, and `toSafeFilename`.
- **Agent 2 (`agents/api-testing/`):** Reuses `executeHttpRequestSafely` for SSRF-safe media/thumbnail `GET` retrieval, plus `validateApiTargetUrl`, `sanitizeHeaders`, `resolveHeaderEnvRefs`, `buildEndpointUrl`, `normalizeExpectedStatuses`, `getJsonPath`, `detectJsonValueType`, `parseJsonSafely`, `ApiAgentError`, `serializeApiError`, and shared result types.
- **Zero edits** were made to Agent 1 or Agent 2 source files.

## Running Locally

Requires Node.js `>= 20` and **zero extra dependencies**.

```bash
npm run typecheck
npm run build
npm run test:upload   # Agent 3 tests only
npm test              # Full regression suite (Agents 1, 2 & 3)

npm run agent:upload -- \
  --url https://app.example.com \
  --service my-app \
  --authorized \
  --config agents/media-upload-testing/examples/sample-upload-suite.json \
  --output artifacts/upload-report.json \
  --json
```

## Example Usage (Programmatic)

```ts
import { MediaUploadTestingAgent } from "./agents/media-upload-testing/src/index.js";

const agent = new MediaUploadTestingAgent();
const result = await agent.run({
  targetUrl: "https://app.example.com",
  serviceName: "media-service",
  authorization: { confirmed: true, scopeNote: "owner-staging" },
  testCases: [
    {
      id: "avatar-upload",
      name: "Upload avatar PNG and verify retrieval",
      description: "Uploads a harmless 1x1 PNG and verifies media GET retrieval.",
      category: "single-upload",
      pathOrUrl: "/api/upload",
      files: [
        {
          fieldName: "file",
          filename: "avatar.png",
          contentType: "image/png",
          content: pngBytes,
        },
      ],
      expectedStatus: [200, 201],
      expectMimeMatchesExtension: true,
      requiredJsonFields: ["files.0.mediaUrl"],
      mediaRetrievalChecks: [
        {
          urlJsonPath: "files.0.mediaUrl",
          label: "avatar bytes",
          expectedStatus: 200,
          expectedContentType: "image/png",
        },
      ],
    },
  ],
});
```

## Security Controls
- **Authorization & SSRF:** Reuses `validateApiTargetUrl` on base URL, upload endpoint, every manual `3xx` redirect hop, and every `mediaRetrievalCheck` URL (blocking loopback by default, RFC1918, cloud metadata, IPv4-mapped IPv6, invalid schemes, and external origins).
- **Filename & MIME Safety:** Rejects `../`, `..\`, drive prefixes, null bytes, leading slashes, and percent-encoded traversal; preserves legitimate spaces and Unicode (`"résumé final 2026.pdf"`). Rejects CRLF/malformed `Content-Type`.
- **Resource Limits:** `maxFileSizeBytes` (5 MB default), `maxTotalUploadBytesPerTest` (10 MB), `maxFilesPerTest` (10), `maxResponseBytes` (1 MB streaming cancel), `maxRequestsPerRun` (100), `maxRedirects` (5), and `AbortController` timeouts.
- **No Raw Bytes or Secret Leakage:** Raw uploaded contents, cookies, tokens, and sensitive headers are never emitted in reports; `headerEnvRefs` resolves secrets from `process.env` at runtime.
- **Isolated Cleanup:** Per-run temp directory under `os.tmpdir()/ai-web-testing-agent3/run-<id>` with containment assertion before write/remove, cleaned in `finally`.

## Known Limitations
- **Browser `<input type="file">` automation:** Agent 1's declarative `TestAction` union does not yet include a `setInputFiles` action, so browser integration currently verifies rendered preview pages (`<img>`, `<video>`, `<audio>`) after API multipart upload rather than clicking a native OS file picker.
- **Background worker / transcoding queue:** Not yet implemented — runs in-process against the target HTTP endpoint.
- **Format magic-byte sniffing:** Covers PNG, JPEG, GIF, WebP, PDF, WAV, and MP4 headers; deeper codec/frame validation (e.g., `ffprobe`) is out of scope.
- **Production multi-tenant isolation:** True SSRF defense-in-depth on cloud servers requires container/egress firewalling beyond app-level DNS/IP checks.
- **AI explanations:** Optional LLM explanations are not wired inside Agent 3; deterministic results work with zero API keys.

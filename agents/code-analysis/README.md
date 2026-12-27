# Agent 7 — AI Source Code Analysis & Fix Suggestion Agent

Read-only, AST-backed static source code analyzer with secret redaction and minimal **suggest-only** fix proposals (`slot: 7`, `id: "agent-07-code-analysis"`).

## Capabilities

- **Scoped file discovery:** Enforces strict root-directory containment via `fs.realpath`, blocks `..` traversal and escaping symlinks, respects `.gitignore`, excludes `.git`, `node_modules`, `dist`, `artifacts`, binary files, and `.env*` secret files (never reads `.env*` contents), and enforces `maxFiles`, `maxFileBytes`, and `maxTotalBytes`.
- **Real TypeScript/JS AST analysis (`ts.createSourceFile`, zero code execution):**
  - Parser syntax diagnostics (`syntax-error`)
  - Dangerous dynamic evaluation (`eval`, `new Function`)
  - Dynamic shell command interpolation (`exec` / `execSync`)
  - Raw HTML sinks (`dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`)
  - Disabled TLS verification (`rejectUnauthorized: false`)
  - Wildcard CORS combined with credentials
  - SQL string concatenation / template interpolation heuristic
  - Empty `catch` blocks, leftover `debugger;`, loose equality (`==`/`!=`)
  - Maintainability signals: long files, long functions, excessive nesting, `TODO`/`FIXME`/`HACK` markers
- **JSON syntax validation:** Deterministic `JSON.parse` diagnostics with line/column mapping.
- **Secret pattern scanning:** Detects credential/API-key/private-key patterns across code and text config files **without ever echoing matched secret values**.
- **Optional `tsc --noEmit` diagnostics:** Invokes local TypeScript safely via `execFile` (no shell interpolation, bounded timeout) when `runTscDiagnostics: true`.
- **Minimal, reviewable fix suggestions:** Attaches `FixSuggestion` guidance (`autoApplied: false` always). Agent 7 **never** modifies, writes, or commits changes to analyzed target repositories.
- **Optional advisory AI hook:** Disabled by default unless caller passes `advisor` **and** explicitly sets `options.allowExternalAi = true`. Strictly read-only: cannot override deterministic `severity`, `disposition`, or `status`.

## Safety & Privacy Controls

- Requires explicit `authorization.confirmed = true`.
- **Never** executes, imports, or evaluates target repository code.
- Treats source comments and string literals strictly as untrusted data.
- Reports only relative paths (`filePath`) and basename (`rootLabel`) — never leaks host home directory paths.
- Zero new npm dependencies and no paid LLM API required.

## Usage

### CLI

```bash
# Suggest-only scan of an authorized local directory
npm run agent:code -- --root . --authorized

# With tsconfig diagnostics and JSON output
npm run agent:code -- --root . --authorized --tsc --output code-report.json
```

### Programmatic

```ts
import { CodeAnalysisAgent } from "./agents/code-analysis/src/index.js";

const agent = new CodeAnalysisAgent();
const result = await agent.run({
  rootDir: ".",
  projectName: "my-app",
  authorization: { confirmed: true, scopeNote: "Suggest-only static analysis" },
  options: { failOnSeverity: "medium", runTscDiagnostics: false },
});
```

### Run Tests

```bash
npm run test:code
```

## Integration Points

- **Shared contract:** Implements `SpecialistAgent<CodeAnalysisInput, CodeAnalysisResult>` with `AgentDescriptor` (`slot: 7`).
- **Agent 1 (`browser-testing`):** Reuses `sanitizeText`.
- **Agent 2 (`api-testing`):** Reuses `ApiAgentError` and `serializeApiError`.
- **Agents 3–6:** Unmodified.

## Known Limitations

- Does not perform cross-file/inter-procedural taint analysis or dynamic runtime exploitation.
- Non-TS/JS/JSON languages receive secret-pattern scanning only (full semantic parsing is not implemented for other languages).
- Does not execute package lifecycle scripts or check dependency CVE databases.
- Zero findings does not prove a repository is free of bugs or security vulnerabilities.

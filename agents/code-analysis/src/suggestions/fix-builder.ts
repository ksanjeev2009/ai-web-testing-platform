/**
 * Deterministic, minimal, reviewable fix suggestion generator.
 * Always produces suggest-only proposals (`autoApplied: false`) — never writes target files.
 */

import type { CodeFinding, FixSuggestion } from "../types.js";

const FIX_TEMPLATES: Record<
  string,
  Omit<FixSuggestion, "originalIssue" | "autoApplied">
> = {
  "unsafe-dynamic-eval": {
    title: "Replace dynamic code evaluation with structured parsing or explicit lookup",
    proposedChange:
      "Replace `eval(input)` / `new Function(input)` with `JSON.parse(input)` (for data) or an allowlisted lookup map of functions.",
    rationale:
      "Eliminates arbitrary code execution when untrusted input reaches dynamic evaluation sinks.",
    potentialSideEffects:
      "Callers relying on arbitrary JS expression strings will need an explicit safe expression DSL or allowlist.",
    recommendedTests: [
      "Verify valid structured inputs still produce expected results.",
      "Verify untrusted executable strings are rejected safely.",
    ],
    confidence: "high",
    limitations: "Template guidance only; exact replacement depends on surrounding runtime logic.",
  },
  "unsafe-command-interpolation": {
    title: "Switch shell command string interpolation to `execFile` with argv array",
    proposedChange:
      "Replace `exec(\`cmd ${arg}\`)` with `execFile(\"cmd\", [arg], options)` so arguments are never parsed by a shell.",
    rationale:
      "Prevents shell metacharacter injection by bypassing shell interpretation completely.",
    potentialSideEffects:
      "Shell features like pipes, redirects, or globbing will not run unless implemented in Node directly.",
    recommendedTests: [
      "Test normal arguments execute identically.",
      "Test arguments containing spaces or shell metacharacters are passed literally.",
    ],
    confidence: "high",
    limitations: "Verify Windows `.cmd` executable handling if applicable.",
  },
  "unsafe-html-sink": {
    title: "Avoid raw HTML sinks or sanitize untrusted markup before rendering",
    proposedChange:
      "Use text rendering (`textContent` / JSX interpolation) instead of `innerHTML` / `dangerouslySetInnerHTML`, or sanitize strictly with an allowlist sanitizer.",
    rationale: "Prevents untrusted strings from executing injected markup or scripts in the DOM.",
    potentialSideEffects: "Intentional HTML formatting inside strings will render as literal text unless sanitized.",
    recommendedTests: [
      "Verify plain text renders identically.",
      "Verify angle-bracket HTML input is rendered inertly without executing handlers.",
    ],
    confidence: "medium",
    limitations: "Manual review required if the value is strictly build-time trusted HTML.",
  },
  "tls-verification-disabled": {
    title: "Re-enable TLS certificate verification",
    proposedChange:
      "Remove `rejectUnauthorized: false` and configure a trusted CA bundle via `NODE_EXTRA_CA_CERTS` for internal certificates if needed.",
    rationale: "Disabling certificate verification exposes connections to interception/MITM attacks.",
    potentialSideEffects: "Self-signed dev endpoints will fail until properly trusted via CA config.",
    recommendedTests: [
      "Verify HTTPS requests succeed against valid certificates.",
      "Verify requests fail against invalid/expired certificates.",
    ],
    confidence: "high",
    limitations: "Confirm environment-specific CA trust configuration before deploying.",
  },
  "sql-string-concatenation": {
    title: "Use parameterized SQL queries",
    proposedChange:
      "Replace string-concatenated SQL with parameterized placeholders (e.g. `query(\"SELECT ... WHERE id = $1\", [id])`).",
    rationale: "Separates query structure from untrusted data values.",
    potentialSideEffects: "Query helper signature may need to accept a parameters array.",
    recommendedTests: [
      "Verify normal lookup returns expected rows.",
      "Verify quotes and special characters in inputs are treated purely as data.",
    ],
    confidence: "medium",
    limitations: "Static heuristic; confirm the surrounding helper actually executes SQL.",
  },
  "hardcoded-secret": {
    title: "Move credential to environment variable or secrets manager",
    proposedChange:
      "Replace the literal credential with `process.env.YOUR_SECRET_NAME`, remove it from Git history, and rotate the exposed credential immediately.",
    rationale: "Prevents accidental secret leakage through source control and build artifacts.",
    potentialSideEffects: "Local and CI environments must supply the env var before startup.",
    recommendedTests: [
      "Verify startup fails clearly when the env var is missing.",
      "Verify authenticated flows succeed when the env var is configured.",
    ],
    confidence: "high",
    limitations: "Matched value is redacted; confirm whether the secret is real or synthetic before rotating.",
  },
  "empty-catch-block": {
    title: "Log, handle, or rethrow caught errors explicitly",
    proposedChange:
      "Handle the expected error explicitly or log a sanitized diagnostic message inside the `catch` block instead of swallowing it silently.",
    rationale: "Silent catches hide bugs, timeouts, and security failures during debugging.",
    potentialSideEffects: "Previously suppressed failures may now surface in logs or error paths.",
    recommendedTests: [
      "Verify expected failure cases are logged or propagated cleanly.",
    ],
    confidence: "high",
    limitations: "Intentional best-effort cleanup catches may instead include a clear comment explaining why.",
  },
  "leftover-debugger": {
    title: "Remove leftover `debugger;` statement",
    proposedChange: "Delete the `debugger;` statement.",
    rationale: "Avoids pausing execution unexpectedly when DevTools or debuggers are attached.",
    potentialSideEffects: "None.",
    recommendedTests: ["Run existing unit tests and typecheck."],
    confidence: "high",
    limitations: "None.",
  },
  "cors-wildcard-credentials": {
    title: "Restrict CORS origin allowlist when credentials are enabled",
    proposedChange:
      "Replace wildcard `Access-Control-Allow-Origin: *` with an explicit server-side origin allowlist.",
    rationale: "Wildcard origin combined with credentialed requests represents a misconfigured CORS policy.",
    potentialSideEffects: "Unlisted origins will be blocked by browser CORS checks.",
    recommendedTests: [
      "Verify authorized origins receive expected CORS headers.",
      "Verify untrusted origins are denied.",
    ],
    confidence: "high",
    limitations: "Confirm the exact list of trusted frontend origins.",
  },
  "syntax-error": {
    title: "Fix syntax error reported by parser",
    proposedChange: "Inspect the reported line and column and resolve the parse diagnostic before running further checks.",
    rationale: "Files with syntax errors cannot compile or execute safely.",
    potentialSideEffects: "None.",
    recommendedTests: ["Run `npm run typecheck` and `npm run build`."],
    confidence: "high",
    limitations: "Parser recovery may report cascading errors after the root syntax issue.",
  },
  "json-syntax-error": {
    title: "Fix malformed JSON syntax",
    proposedChange: "Ensure valid double-quoted keys, no trailing commas, and balanced braces/brackets.",
    rationale: "Invalid JSON causes runtime config or dataset loading failures.",
    potentialSideEffects: "None.",
    recommendedTests: ["Re-run Agent 7 or parse the file with `JSON.parse`."],
    confidence: "high",
    limitations: "JSONC files with comments are not standard JSON.",
  },
};

export function buildFixSuggestion(finding: CodeFinding): FixSuggestion | undefined {
  const template = FIX_TEMPLATES[finding.ruleId];
  if (!template) return undefined;
  return {
    ...template,
    originalIssue: `${finding.title} (${finding.filePath}:${finding.line}:${finding.column})`,
    autoApplied: false,
  };
}

/**
 * CLI entrypoint for Agent 7 — AI Source Code Analysis & Fix Suggestion Agent.
 *
 * Example:
 *   npm run agent:code -- --root . --authorized
 */

import { readFile, writeFile } from "node:fs/promises";
import { CodeAnalysisAgent } from "./agent.js";
import {
  formatCodeAnalysisJson,
  formatCodeAnalysisSummary,
} from "./result/formatter.js";
import type { CodeAnalysisInput, CodeSeverity } from "./types.js";

function parseArgs(argv: string[]): Map<string, string | true> {
  const map = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) {
      map.set(key, next);
      i++;
    } else {
      map.set(key, true);
    }
  }
  return map;
}

function printHelp(): void {
  console.log(`Usage: tsx agents/code-analysis/src/cli.ts [options]

Options:
  --root <dir>       Authorized repository/directory path to analyze
  --scope <subpath>  Optional relative subpath inside --root
  --authorized       Confirm you own or are authorized to analyze this codebase
  --config <file>    Path to JSON CodeAnalysisInput config file
  --fail-on <sev>    critical | high | medium | low (default: medium)
  --tsc              Also run safe local \`tsc --noEmit\` if tsconfig.json exists
  --output <file>    Write full JSON report to file
  --json             Print full JSON report to stdout
  --help             Show this help message
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("help")) {
    printHelp();
    return;
  }

  let input: CodeAnalysisInput;
  const configPath = args.get("config");
  if (typeof configPath === "string") {
    const raw = await readFile(configPath, "utf8");
    input = JSON.parse(raw) as CodeAnalysisInput;
  } else {
    const root = args.get("root");
    if (typeof root !== "string" || !root.trim()) {
      console.error("Error: --root or --config is required. Run with --help for usage.");
      process.exitCode = 1;
      return;
    }
    input = {
      rootDir: root.trim(),
      authorization: {
        confirmed: args.has("authorized"),
      },
    };
  }

  if (args.has("authorized")) {
    input.authorization = { ...input.authorization, confirmed: true };
  }

  const scope = args.get("scope");
  if (typeof scope === "string") {
    input.scopeSubpath = scope;
  }

  const failOn = args.get("fail-on");
  if (typeof failOn === "string") {
    input.options = {
      ...input.options,
      failOnSeverity: failOn as Exclude<CodeSeverity, "info">,
    };
  }

  if (args.has("tsc")) {
    input.options = { ...input.options, runTscDiagnostics: true };
  }

  const agent = new CodeAnalysisAgent();
  const result = await agent.run(input);

  const outputPath = args.get("output");
  if (typeof outputPath === "string") {
    await writeFile(outputPath, formatCodeAnalysisJson(result), "utf8");
  }

  if (args.has("json")) {
    console.log(formatCodeAnalysisJson(result));
  } else {
    console.log(formatCodeAnalysisSummary(result));
  }

  if (result.overallStatus === "FAIL" || result.overallStatus === "ERROR") {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Agent 7 CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

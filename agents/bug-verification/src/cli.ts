/**
 * CLI entrypoint for Agent 8 — AI Bug Verification & Quality Assurance Agent.
 */

import { readFile, writeFile } from "node:fs/promises";
import { BugVerificationAgent } from "./agent.js";
import { formatBugVerificationJson, formatBugVerificationSummary } from "./result/formatter.js";
import type { BugVerificationInput } from "./types.js";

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

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("help")) {
    console.log(`Usage: tsx agents/bug-verification/src/cli.ts --config <file> [options]

Options:
  --config <file>    Path to BugVerificationInput JSON config (required)
  --authorized       Confirm target authorization
  --allow-loopback   Allow loopback targets ONLY for local test fixtures
  --output <file>    Write JSON result to file
  --json             Print full JSON result to stdout
  --help             Show help
`);
    return;
  }

  const configPath = args.get("config");
  if (typeof configPath !== "string") {
    console.error("Error: --config is required. Run with --help for usage.");
    process.exitCode = 1;
    return;
  }

  const input = JSON.parse(await readFile(configPath, "utf8")) as BugVerificationInput;
  if (args.has("authorized")) {
    input.authorization = { ...input.authorization, confirmed: true };
  }
  if (args.has("allow-loopback")) {
    input.options = { ...input.options, allowLoopbackForLocalTesting: true };
  }

  const agent = new BugVerificationAgent();
  const result = await agent.run(input);

  const outputPath = args.get("output");
  if (typeof outputPath === "string") {
    await writeFile(outputPath, formatBugVerificationJson(result), "utf8");
  }

  console.log(args.has("json") ? formatBugVerificationJson(result) : formatBugVerificationSummary(result));
  if (result.overallStatus === "FAIL" || result.overallStatus === "ERROR") {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Agent 8 CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

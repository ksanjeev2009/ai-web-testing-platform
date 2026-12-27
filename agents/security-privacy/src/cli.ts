/**
 * CLI entrypoint for Agent 6 — AI Security & Privacy Testing Agent.
 *
 * Example:
 *   npx tsx agents/security-privacy/src/cli.ts --url https://example.com --authorized
 */

import { readFile, writeFile } from "node:fs/promises";
import { SecurityPrivacyAgent } from "./agent.js";
import {
  formatSecurityPrivacyJson,
  formatSecurityPrivacySummary,
} from "./result/formatter.js";
import type { SecurityPrivacyInput, SecuritySeverity } from "./types.js";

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
  console.log(`Usage: tsx agents/security-privacy/src/cli.ts [options]

Options:
  --url <url>          Target URL (required unless provided in --config)
  --authorized         Confirm you own or are authorized to test this target
  --paths <p1,p2>      Comma-separated paths on the target origin to scan
  --config <file>      Path to JSON SecurityPrivacyInput config file
  --fail-on <sev>      critical | high | medium | low (default: medium)
  --no-cors-probe      Disable Origin reflection probe
  --probe-config       Probe /.env and /.git/config exposure (status only; no contents logged)
  --allow-loopback     Allow loopback targets ONLY for local test fixtures
  --output <file>      Write JSON result to file
  --json               Print full JSON result to stdout
  --help               Show this help message
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("help")) {
    printHelp();
    return;
  }

  let input: SecurityPrivacyInput;
  const configPath = args.get("config");
  if (typeof configPath === "string") {
    const raw = await readFile(configPath, "utf8");
    input = JSON.parse(raw) as SecurityPrivacyInput;
  } else {
    const url = args.get("url");
    if (typeof url !== "string" || !url.trim()) {
      console.error("Error: --url or --config is required. Run with --help for usage.");
      process.exitCode = 1;
      return;
    }
    input = {
      targetUrl: url.trim(),
      authorization: {
        confirmed: args.has("authorized"),
      },
    };
  }

  if (args.has("authorized")) {
    input.authorization = { ...input.authorization, confirmed: true };
  }

  const pathsArg = args.get("paths");
  if (typeof pathsArg === "string") {
    input.paths = pathsArg
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const failOn = args.get("fail-on");
  if (typeof failOn === "string") {
    input.options = {
      ...input.options,
      failOnSeverity: failOn as Exclude<SecuritySeverity, "info">,
    };
  }

  if (args.has("no-cors-probe")) {
    input.options = { ...input.options, checkCorsReflection: false };
  }
  if (args.has("probe-config")) {
    input.options = { ...input.options, checkSensitiveConfigPaths: true };
  }
  if (args.has("allow-loopback")) {
    input.options = { ...input.options, allowLoopbackForLocalTesting: true };
  }

  const agent = new SecurityPrivacyAgent();
  const result = await agent.run(input);

  const outputPath = args.get("output");
  if (typeof outputPath === "string") {
    await writeFile(outputPath, formatSecurityPrivacyJson(result), "utf8");
  }

  if (args.has("json")) {
    console.log(formatSecurityPrivacyJson(result));
  } else {
    console.log(formatSecurityPrivacySummary(result));
  }

  if (result.overallStatus === "FAIL" || result.overallStatus === "ERROR") {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Agent 6 CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

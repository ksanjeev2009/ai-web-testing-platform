/**
 * CLI entrypoint for Agent 1 (AI Browser Testing Agent).
 *
 * Example:
 *   npm run agent:browser -- --url https://example.com --authorized
 *   npm run agent:browser -- --url https://example.com --authorized --config agents/browser-testing/examples/sample-suite.json --output artifacts/report.json
 */

import fs from "node:fs/promises";
import path from "node:path";
import { BrowserTestingAgent } from "./agent.js";
import { formatRunResultJson, formatRunResultSummary } from "./result/formatter.js";
import type { TestCaseDefinition } from "./types.js";

interface CliArgs {
  url?: string;
  configPath?: string;
  outputPath?: string;
  authorized: boolean;
  scopeNote?: string;
  headless: boolean;
  allowLoopback: boolean;
  enableAi: boolean;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    authorized: false,
    headless: true,
    allowLoopback: false,
    enableAi: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    switch (token) {
      case "--url":
        args.url = argv[++i];
        break;
      case "--config":
        args.configPath = argv[++i];
        break;
      case "--output":
        args.outputPath = argv[++i];
        break;
      case "--scope":
        args.scopeNote = argv[++i];
        break;
      case "--authorized":
        args.authorized = true;
        break;
      case "--headed":
        args.headless = false;
        break;
      case "--headless":
        args.headless = true;
        break;
      case "--allow-loopback":
        args.allowLoopback = true;
        break;
      case "--ai":
        args.enableAi = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
    }
  }
  return args;
}

function printHelp(): void {
  console.log(`AI Browser Testing Agent (Agent 1)

Usage:
  npm run agent:browser -- --url <https://target> --authorized [options]

Options:
  --url <url>           Target website URL (http/https only)
  --authorized          Confirm you own or have permission to test the target (required)
  --scope <note>        Optional authorization note (e.g. "owner-staging")
  --config <path>       Optional JSON file containing testCases[]
  --output <path>       Optional file path to save the full JSON result
  --headed              Show browser window instead of headless mode
  --allow-loopback      Explicit opt-in for local test fixtures (127.0.0.1 / localhost)
  --ai                  Enable optional advisory AI failure analysis (requires AI_PROVIDER + key)
  --json                Print full JSON result to stdout instead of Markdown summary
  -h, --help            Show this help message
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exitCode = 0;
    return;
  }

  if (!args.url) {
    console.error("Error: --url <url> is required. Run with --help for usage.");
    process.exitCode = 1;
    return;
  }

  let testCases: TestCaseDefinition[] | undefined;
  if (args.configPath) {
    const raw = await fs.readFile(path.resolve(args.configPath), "utf8");
    const parsed = JSON.parse(raw) as { testCases?: unknown } | unknown[];
    const candidate = Array.isArray(parsed) ? parsed : parsed?.testCases;
    if (!Array.isArray(candidate) || candidate.length === 0) {
      throw new Error(
        `Config file "${args.configPath}" must be a non-empty testCases array or an object with a non-empty "testCases" array.`
      );
    }
    testCases = candidate as TestCaseDefinition[];
  }

  const agent = new BrowserTestingAgent();
  const result = await agent.run({
    targetUrl: args.url,
    authorization: {
      confirmed: args.authorized,
      scopeNote: args.scopeNote ?? (args.authorized ? "cli-confirmed" : undefined),
    },
    testCases,
    enableAiAnalysis: args.enableAi,
    browser: {
      headless: args.headless,
      allowLoopbackForLocalTesting: args.allowLoopback,
    },
  });

  if (args.outputPath) {
    const fullOutput = path.resolve(args.outputPath);
    await fs.mkdir(path.dirname(fullOutput), { recursive: true });
    await fs.writeFile(fullOutput, formatRunResultJson(result, true), "utf8");
  }

  if (args.json) {
    console.log(formatRunResultJson(result, true));
  } else {
    console.log(formatRunResultSummary(result));
  }

  process.exitCode = result.overallStatus === "PASS" ? 0 : 1;
}

main().catch((err) => {
  console.error("Fatal CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

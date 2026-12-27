/**
 * CLI entrypoint for Agent 5 (AI Performance Testing Agent).
 *
 * Example:
 *   npm run agent:perf -- --url https://example.com --authorized --config agents/performance-testing/examples/sample-perf-suite.json
 */

import fs from "node:fs/promises";
import path from "node:path";
import { PerformanceTestingAgent } from "./agent.js";
import { formatPerformanceResultJson, formatPerformanceResultSummary } from "./result/formatter.js";
import type { PerformanceTestCaseDefinition } from "./types.js";

interface CliArgs {
  url?: string;
  serviceName?: string;
  configPath?: string;
  outputPath?: string;
  authorized: boolean;
  allowLoopback: boolean;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    authorized: false,
    allowLoopback: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    switch (token) {
      case "--url":
        args.url = argv[++i];
        break;
      case "--service":
        args.serviceName = argv[++i];
        break;
      case "--config":
        args.configPath = argv[++i];
        break;
      case "--output":
        args.outputPath = argv[++i];
        break;
      case "--authorized":
        args.authorized = true;
        break;
      case "--allow-loopback":
        args.allowLoopback = true;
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
  console.log(`AI Performance Testing Agent (Agent 5)

Usage:
  npm run agent:perf -- --url <https://target> --authorized --config <suite.json> [options]

Options:
  --url <url>          Base URL of authorized target (http/https only)
  --service <name>     Friendly service name
  --authorized         Confirm ownership or permission to test (required)
  --config <path>      JSON file containing testCases[] (required)
  --allow-loopback     Explicit opt-in for local fixtures (127.0.0.1 / localhost)
  --output <path>      Save JSON report to file
  --json               Emit JSON instead of Markdown summary
  -h, --help           Show help
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exitCode = 0;
    return;
  }
  if (!args.url || !args.configPath) {
    console.error("Error: --url <url> and --config <suite.json> are required. Run with --help for usage.");
    process.exitCode = 1;
    return;
  }

  const raw = await fs.readFile(path.resolve(args.configPath), "utf8");
  const parsed = JSON.parse(raw) as { testCases?: unknown } | unknown[];
  const candidate = Array.isArray(parsed) ? parsed : parsed?.testCases;
  if (!Array.isArray(candidate) || candidate.length === 0) {
    throw new Error(
      `Config file "${args.configPath}" must be a non-empty testCases array or an object with a non-empty "testCases" array.`
    );
  }

  const agent = new PerformanceTestingAgent();
  const result = await agent.run({
    targetUrl: args.url,
    serviceName: args.serviceName,
    authorization: {
      confirmed: args.authorized,
      scopeNote: args.authorized ? "cli-confirmed" : undefined,
    },
    testCases: candidate as PerformanceTestCaseDefinition[],
    options: {
      allowLoopbackForLocalTesting: args.allowLoopback,
    },
  });

  if (args.outputPath) {
    const fullOutput = path.resolve(args.outputPath);
    await fs.mkdir(path.dirname(fullOutput), { recursive: true });
    await fs.writeFile(fullOutput, formatPerformanceResultJson(result, true), "utf8");
  }

  if (args.json) {
    console.log(formatPerformanceResultJson(result, true));
  } else {
    console.log(formatPerformanceResultSummary(result));
  }

  process.exitCode = result.overallStatus === "PASS" ? 0 : 1;
}

main().catch((err) => {
  console.error("Fatal CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

/**
 * CLI entrypoint for Agent 2 (AI API & Backend Testing Agent).
 *
 * Example:
 *   npm run agent:api -- --url https://api.example.com --authorized --config agents/api-testing/examples/sample-api-suite.json
 */

import fs from "node:fs/promises";
import path from "node:path";
import { ApiTestingAgent } from "./agent.js";
import { formatApiResultJson, formatApiResultSummary } from "./result/formatter.js";
import type { ApiTestCaseDefinition, HttpMethod } from "./types.js";

interface CliArgs {
  url?: string;
  serviceName?: string;
  configPath?: string;
  outputPath?: string;
  authorized: boolean;
  scopeNote?: string;
  allowLoopback: boolean;
  permittedMethods?: HttpMethod[];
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
      case "--scope":
        args.scopeNote = argv[++i];
        break;
      case "--methods":
        args.permittedMethods = (argv[++i] ?? "")
          .split(",")
          .map((m) => m.trim().toUpperCase())
          .filter(Boolean) as HttpMethod[];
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
  console.log(`AI API & Backend Testing Agent (Agent 2)

Usage:
  npm run agent:api -- --url <https://api.target> --authorized --config <suite.json> [options]

Options:
  --url <url>          Base URL of authorized target API (http/https only)
  --service <name>     Optional friendly target service name
  --authorized         Confirm ownership or permission to test (required)
  --scope <note>       Optional authorization note
  --config <path>      JSON file containing testCases[] (required)
  --methods <list>     Optional permitted methods (e.g. GET,POST)
  --allow-loopback     Explicit opt-in for local fixtures (127.0.0.1 / localhost)
  --output <path>      Save JSON report to file
  --json               Print full JSON report instead of Markdown summary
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
  if (!args.url) {
    console.error("Error: --url <url> is required. Run with --help for usage.");
    process.exitCode = 1;
    return;
  }
  if (!args.configPath) {
    console.error("Error: --config <suite.json> is required. Run with --help for usage.");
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
  const testCases = candidate as ApiTestCaseDefinition[];

  const agent = new ApiTestingAgent();
  const result = await agent.run({
    targetUrl: args.url,
    serviceName: args.serviceName,
    authorization: {
      confirmed: args.authorized,
      scopeNote: args.scopeNote ?? (args.authorized ? "cli-confirmed" : undefined),
    },
    permittedMethods: args.permittedMethods,
    testCases,
    options: {
      allowLoopbackForLocalTesting: args.allowLoopback,
    },
  });

  if (args.outputPath) {
    const fullOutput = path.resolve(args.outputPath);
    await fs.mkdir(path.dirname(fullOutput), { recursive: true });
    await fs.writeFile(fullOutput, formatApiResultJson(result, true), "utf8");
  }

  if (args.json) {
    console.log(formatApiResultJson(result, true));
  } else {
    console.log(formatApiResultSummary(result));
  }

  process.exitCode = result.overallStatus === "PASS" ? 0 : 1;
}

main().catch((err) => {
  console.error("Fatal CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

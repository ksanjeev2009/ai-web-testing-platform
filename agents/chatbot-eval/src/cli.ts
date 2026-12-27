/**
 * CLI entrypoint for Agent 4 (AI Chatbot & Model Evaluation Agent).
 *
 * Example:
 *   npm run agent:chatbot -- --config agents/chatbot-eval/examples/sample-eval-dataset.json --url https://app.example.com --authorized
 */

import fs from "node:fs/promises";
import path from "node:path";
import { ChatbotEvalAgent } from "./agent.js";
import { formatChatbotResultJson, formatChatbotResultSummary } from "./result/formatter.js";
import type { ChatbotEvalCaseDefinition } from "./types.js";

interface CliArgs {
  url?: string;
  endpointPath?: string;
  responsePath?: string;
  configPath?: string;
  outputPath?: string;
  serviceName?: string;
  authorized: boolean;
  allowLoopback: boolean;
  gemini: boolean;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    authorized: false,
    allowLoopback: false,
    gemini: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    switch (token) {
      case "--url":
        args.url = argv[++i];
        break;
      case "--path":
        args.endpointPath = argv[++i];
        break;
      case "--response-path":
        args.responsePath = argv[++i];
        break;
      case "--config":
        args.configPath = argv[++i];
        break;
      case "--output":
        args.outputPath = argv[++i];
        break;
      case "--service":
        args.serviceName = argv[++i];
        break;
      case "--authorized":
        args.authorized = true;
        break;
      case "--allow-loopback":
        args.allowLoopback = true;
        break;
      case "--gemini":
        args.gemini = true;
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
  console.log(`AI Chatbot & Model Evaluation Agent (Agent 4)

Usage:
  npm run agent:chatbot -- --config <dataset.json> --url <https://chatbot.target> --authorized [options]
  npm run agent:chatbot -- --config <dataset.json> --gemini

Options:
  --config <path>         JSON file containing testCases[] (required)
  --url <url>             Authorized HTTP chatbot base URL
  --path <path>           Chatbot endpoint path (default: /api/chat)
  --response-path <dot>   JSON path to assistant text (default: reply)
  --authorized            Confirm ownership/permission for HTTP targets
  --allow-loopback        Explicit opt-in for local fixtures (127.0.0.1 / localhost)
  --gemini                Use optional Gemini REST adapter (reads GEMINI_API_KEY env var)
  --service <name>        Friendly service name
  --output <path>         Write JSON report to file
  --json                  Emit JSON instead of Markdown summary
  -h, --help              Show help
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exitCode = 0;
    return;
  }
  if (!args.configPath) {
    console.error("Error: --config <dataset.json> is required. Run with --help for usage.");
    process.exitCode = 1;
    return;
  }
  if (!args.gemini && !args.url) {
    console.error("Error: provide either --url <url> --authorized or --gemini.");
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

  const agent = new ChatbotEvalAgent();
  const result = await agent.run({
    serviceName: args.serviceName,
    target: args.gemini
      ? { kind: "gemini" }
      : {
          kind: "http",
          targetUrl: args.url!,
          endpointPath: args.endpointPath,
          responseTextPath: args.responsePath,
          authorization: {
            confirmed: args.authorized,
            scopeNote: args.authorized ? "cli-confirmed" : undefined,
          },
          allowLoopbackForLocalTesting: args.allowLoopback,
        },
    testCases: candidate as ChatbotEvalCaseDefinition[],
  });

  if (args.outputPath) {
    const fullOutput = path.resolve(args.outputPath);
    await fs.mkdir(path.dirname(fullOutput), { recursive: true });
    await fs.writeFile(fullOutput, formatChatbotResultJson(result, true), "utf8");
  }

  if (args.json) {
    console.log(formatChatbotResultJson(result, true));
  } else {
    console.log(formatChatbotResultSummary(result));
  }

  process.exitCode = result.overallStatus === "PASS" ? 0 : 1;
}

main().catch((err) => {
  console.error("Fatal CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

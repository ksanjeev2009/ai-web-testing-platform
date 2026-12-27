/**
 * CLI entrypoint for Agent 3 (AI File Upload & Media Testing Agent).
 *
 * Example:
 *   npm run agent:upload -- --url https://app.example.com --authorized --config agents/media-upload-testing/examples/sample-upload-suite.json
 */

import fs from "node:fs/promises";
import path from "node:path";
import { MediaUploadTestingAgent } from "./agent.js";
import { formatUploadResultJson, formatUploadResultSummary } from "./result/formatter.js";
import type { UploadTestCaseDefinition } from "./types.js";

interface RawJsonFileSpec {
  fieldName: string;
  filename: string;
  contentType: string;
  contentBase64?: string;
  contentText?: string;
}

interface RawJsonTestCase extends Omit<UploadTestCaseDefinition, "files"> {
  files?: RawJsonFileSpec[];
}

interface CliArgs {
  url?: string;
  serviceName?: string;
  configPath?: string;
  outputPath?: string;
  authorized: boolean;
  scopeNote?: string;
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
      case "--scope":
        args.scopeNote = argv[++i];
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
  console.log(`AI File Upload & Media Testing Agent (Agent 3)

Usage:
  npm run agent:upload -- --url <https://target> --authorized --config <suite.json> [options]

Options:
  --url <url>          Base URL of authorized target app/API (http/https only)
  --service <name>     Optional friendly service name
  --authorized         Confirm ownership or permission to test (required)
  --scope <note>       Optional authorization note
  --config <path>      JSON suite file containing testCases[] (files use contentText or contentBase64)
  --allow-loopback     Explicit opt-in for local fixtures (127.0.0.1 / localhost)
  --output <path>      Save structured JSON report to file
  --json               Print JSON report instead of Markdown summary
  -h, --help           Show help
`);
}

function hydrateTestCases(rawCases: RawJsonTestCase[]): UploadTestCaseDefinition[] {
  return rawCases.map((tc) => ({
    ...tc,
    files: tc.files?.map((f) => ({
      fieldName: f.fieldName,
      filename: f.filename,
      contentType: f.contentType,
      content: f.contentBase64
        ? new Uint8Array(Buffer.from(f.contentBase64, "base64"))
        : new Uint8Array(Buffer.from(f.contentText ?? "", "utf8")),
    })),
  }));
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

  const agent = new MediaUploadTestingAgent();
  const result = await agent.run({
    targetUrl: args.url,
    serviceName: args.serviceName,
    authorization: {
      confirmed: args.authorized,
      scopeNote: args.scopeNote ?? (args.authorized ? "cli-confirmed" : undefined),
    },
    testCases: hydrateTestCases(candidate as RawJsonTestCase[]),
    options: {
      allowLoopbackForLocalTesting: args.allowLoopback,
    },
  });

  if (args.outputPath) {
    const fullOutput = path.resolve(args.outputPath);
    await fs.mkdir(path.dirname(fullOutput), { recursive: true });
    await fs.writeFile(fullOutput, formatUploadResultJson(result, true), "utf8");
  }

  if (args.json) {
    console.log(formatUploadResultJson(result, true));
  } else {
    console.log(formatUploadResultSummary(result));
  }

  process.exitCode = result.overallStatus === "PASS" ? 0 : 1;
}

main().catch((err) => {
  console.error("Fatal CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

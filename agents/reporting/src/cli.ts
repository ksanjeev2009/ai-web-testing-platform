import { readFile, writeFile } from "node:fs/promises";
import { ReportingAgent } from "./agent.js";
import { renderReportJson, renderReportMarkdown } from "./renderers.js";
import type { ReportInput } from "./types.js";

function parseArgs(argv: string[]): Map<string, string | true> {
  const map = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (!t.startsWith("--")) continue;
    const key = t.slice(2);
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
    console.log(`Usage: tsx agents/reporting/src/cli.ts --config <file> [--format json|md] [--output <file>]`);
    return;
  }
  const configPath = args.get("config");
  if (typeof configPath !== "string") {
    console.error("Error: --config is required.");
    process.exitCode = 1;
    return;
  }
  const input = JSON.parse(await readFile(configPath, "utf8")) as ReportInput;
  const result = await new ReportingAgent().run(input);
  const format = args.get("format") === "json" || args.has("json") ? "json" : "md";
  const rendered = format === "json" ? renderReportJson(result) : renderReportMarkdown(result);
  const out = args.get("output");
  if (typeof out === "string") await writeFile(out, rendered, "utf8");
  console.log(rendered);
}

main().catch((err) => {
  console.error("Agent 9 CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

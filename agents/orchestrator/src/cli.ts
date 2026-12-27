import { readFile, writeFile } from "node:fs/promises";
import { MasterOrchestratorAgent } from "./agent.js";
import { createDefaultPlatformRegistry } from "./registry.js";
import { formatOrchestratorJson, formatOrchestratorSummary } from "./result/formatter.js";
import type { OrchestratorInput } from "./types.js";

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
  if (args.has("list-agents")) {
    const reg = createDefaultPlatformRegistry();
    for (const e of reg.list()) {
      console.log(`Slot ${e.descriptor.slot}: ${e.descriptor.id} — ${e.descriptor.name} (available=${e.available})`);
    }
    return;
  }
  if (args.has("help")) {
    console.log(`Usage: tsx agents/orchestrator/src/cli.ts --config <file> [--authorized] [--allow-loopback] [--json] [--output <file>] | --list-agents`);
    return;
  }
  const configPath = args.get("config");
  if (typeof configPath !== "string") {
    console.error("Error: --config or --list-agents is required.");
    process.exitCode = 1;
    return;
  }
  const input = JSON.parse(await readFile(configPath, "utf8")) as OrchestratorInput;
  if (args.has("authorized")) {
    input.authorization = { ...input.authorization, confirmed: true };
  }
  if (args.has("allow-loopback")) {
    input.options = { ...input.options, allowLoopbackForLocalTesting: true };
  }
  const result = await new MasterOrchestratorAgent().run(input);
  const out = args.get("output");
  if (typeof out === "string") await writeFile(out, formatOrchestratorJson(result), "utf8");
  console.log(args.has("json") ? formatOrchestratorJson(result) : formatOrchestratorSummary(result));
  if (result.overallStatus === "FAIL" || result.overallStatus === "ERROR") {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Agent 10 CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

import { readFile, writeFile } from "node:fs/promises";
import {
  UnifiedPlatformCoordinatorAgent,
  type UnifiedCoordinatorInput,
} from "./index.js";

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
  const coordinator = new UnifiedPlatformCoordinatorAgent();

  if (args.has("list-agents")) {
    const all = coordinator.listAllAgents();
    console.log(`Total Platform Agents: ${all.length}`);
    for (const d of all) {
      console.log(`Slot ${String(d.slot).padStart(2, " ")}: ${d.id} — ${d.name}`);
    }
    return;
  }

  const configPath = args.get("config");
  if (typeof configPath !== "string") {
    console.error("Usage: tsx agents/unified-coordinator/src/cli.ts --list-agents | --config <file> [--authorized] [--json] [--output <file>]");
    process.exitCode = 1;
    return;
  }

  const input = JSON.parse(await readFile(configPath, "utf8")) as UnifiedCoordinatorInput;
  if (args.has("authorized")) input.authorization = { ...input.authorization, confirmed: true };
  if (args.has("allow-loopback")) input.options = { ...input.options, allowLoopbackForLocalTesting: true };

  const result = await coordinator.run(input);
  const json = JSON.stringify(result, null, 2);
  const out = args.get("output");
  if (typeof out === "string") await writeFile(out, json, "utf8");
  console.log(args.has("json") ? json : `Unified Run ${result.runId}: state=${result.workflowState}, status=${result.overallStatus}, agents=${result.totalPlatformAgents}`);
  if (result.overallStatus === "FAIL" || result.overallStatus === "ERROR") process.exitCode = 1;
}

main().catch((err) => {
  console.error("Unified Coordinator CLI error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

/**
 * One-command real website scanner CLI.
 * Example:
 *   npm run scan:website -- --url https://your-authorized-site.com --authorized
 */

import { writeFile } from "node:fs/promises";
import { scanLiveWebsite } from "./index.js";
import { renderReportMarkdown } from "../../reporting/src/index.js";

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
  const url = args.get("url");
  if (args.has("help") || typeof url !== "string") {
    console.log(`Usage: npm run scan:website -- --url <https://site> --authorized [--allow-loopback] [--skip-browser] [--output <file.json>] [--md <file.md>] [--json]`);
    if (!args.has("help")) process.exitCode = 1;
    return;
  }

  const res = await scanLiveWebsite({
    targetUrl: url,
    authorization: { confirmed: args.has("authorized"), scopeNote: "CLI live website scan" },
    options: {
      allowLoopbackForLocalTesting: args.has("allow-loopback"),
      skipBrowser: args.has("skip-browser"),
    },
  });

  const outJson = args.get("output");
  if (typeof outJson === "string") await writeFile(outJson, JSON.stringify(res, null, 2), "utf8");
  const outMd = args.get("md");
  if (typeof outMd === "string" && res.report) await writeFile(outMd, renderReportMarkdown(res.report), "utf8");

  if (args.has("json")) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(`=== Live Website Scan: ${res.finalUrl} ===`);
    console.log(`Rendered via Playwright: ${res.renderedViaBrowser} | Duration: ${res.durationMs}ms`);
    if (res.runError) console.log(`Error: [${res.runError.code}] ${res.runError.message}`);
    console.log(`Agents executed: ${res.agentsExecuted.length}`);
    for (const a of res.agentsExecuted) {
      console.log(`  - [Slot ${String(a.slot).padStart(2, " ")}] ${a.agentId}: ${a.status}`);
    }
    if (res.releaseGate) {
      console.log(`Release Gate: ${res.releaseGate.decision}`);
    }
  }

  if (res.runError || res.releaseGate?.decision === "NO_GO") process.exitCode = 1;
}

main().catch((err) => {
  console.error("Live website scanner error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

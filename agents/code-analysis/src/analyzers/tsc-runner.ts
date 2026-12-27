/**
 * Optional safe `tsc --noEmit` integration using `execFile` (no shell interpolation).
 * Never executes arbitrary repository scripts or package lifecycle hooks.
 */

import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { sanitizeText } from "../../../browser-testing/src/index.js";
import type { CodeFinding } from "../types.js";

function parseTscLine(output: string, canonicalRoot: string): CodeFinding[] {
  const findings: CodeFinding[] = [];
  const regex = /^(.+?)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(output)) !== null) {
    const rawFile = match[1]!.trim();
    const line = Number(match[2]);
    const column = Number(match[3]);
    const code = match[4]!;
    const msg = match[5]!.trim();
    const rel = path.relative(canonicalRoot, path.resolve(canonicalRoot, rawFile)).split(path.sep).join("/");
    findings.push({
      id: `tsc-${code}-${findings.length + 1}`,
      ruleId: `tsc-${code}`,
      title: `TypeScript error ${code}`,
      category: "syntax",
      severity: "high",
      confidence: "high",
      disposition: "confirmed",
      status: "FAIL",
      filePath: rel.startsWith("..") ? path.basename(rawFile) : rel,
      line,
      column,
      evidence: sanitizeText(msg, 220),
      explanation: `TypeScript compiler diagnostic ${code}.`,
      conditions: "Reported by `tsc --noEmit` against the project tsconfig.json.",
      remediation: "Resolve the type diagnostic before merging or building.",
      analyzer: "tsc-cli",
      isAiAdvisory: false,
    });
    if (findings.length >= 50) break;
  }
  return findings;
}

export async function runTscDiagnostics(
  canonicalRoot: string,
  timeoutMs: number
): Promise<{ executed: boolean; findings: CodeFinding[]; error?: string }> {
  const tsconfigPath = path.join(canonicalRoot, "tsconfig.json");
  try {
    await access(tsconfigPath);
  } catch {
    return { executed: false, findings: [] };
  }

  const tscBin = path.resolve(process.cwd(), "node_modules", "typescript", "bin", "tsc");
  try {
    await access(tscBin);
  } catch {
    return { executed: false, findings: [], error: "Local TypeScript binary not available." };
  }

  return await new Promise((resolve) => {
    execFile(
      process.execPath,
      [tscBin, "--noEmit", "--pretty", "false", "-p", tsconfigPath],
      { cwd: canonicalRoot, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const combined = `${stdout ?? ""}\n${stderr ?? ""}`;
        const findings = parseTscLine(combined, canonicalRoot);
        if (err && findings.length === 0) {
          resolve({
            executed: true,
            findings: [],
            error: sanitizeText(err.message, 220),
          });
          return;
        }
        resolve({ executed: true, findings });
      }
    );
  });
}

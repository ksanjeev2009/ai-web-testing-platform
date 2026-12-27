/**
 * Deterministic JSON syntax checker (zero code execution).
 */

import { sanitizeText } from "../../../browser-testing/src/index.js";
import type { CodeFinding } from "../types.js";

export function analyzeJsonSyntax(filePath: string, content: string): CodeFinding[] {
  try {
    JSON.parse(content);
    return [];
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON";
    const posMatch = message.match(/position\s+(\d+)/i);
    let line = 1;
    let column = 1;
    if (posMatch) {
      const pos = Number(posMatch[1]);
      if (Number.isFinite(pos) && pos >= 0) {
        const before = content.slice(0, pos);
        const parts = before.split(/\r?\n/);
        line = parts.length;
        column = (parts[parts.length - 1]?.length ?? 0) + 1;
      }
    }
    return [
      {
        id: `json-syntax-1`,
        ruleId: "json-syntax-error",
        title: "Malformed JSON syntax",
        category: "syntax",
        severity: "high",
        confidence: "high",
        disposition: "confirmed",
        status: "FAIL",
        filePath,
        line,
        column,
        evidence: sanitizeText(message, 200),
        explanation: "The file failed standard JSON.parse validation.",
        conditions: "Will throw a SyntaxError whenever loaded as JSON at runtime.",
        remediation: "Correct the JSON syntax (quoted keys, no trailing commas, balanced delimiters).",
        analyzer: "json-syntax",
        isAiAdvisory: false,
      },
    ];
  }
}

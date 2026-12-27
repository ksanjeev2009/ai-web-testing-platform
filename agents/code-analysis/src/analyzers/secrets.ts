/**
 * Secret & credential pattern scanner.
 * NEVER echoes matched secret values in evidence or reports.
 */

import type { CodeFinding } from "../types.js";

const SECRET_RULES: Array<{ label: string; regex: RegExp; severity: "critical" | "high" }> = [
  { label: "API key (sk_/rk_)", regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/, severity: "critical" },
  { label: "Google API key (AIza)", regex: /\bAIza[0-9A-Za-z_-]{30,}\b/, severity: "critical" },
  { label: "GitHub token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/, severity: "critical" },
  { label: "AWS access key (AKIA)", regex: /\bAKIA[0-9A-Z]{16}\b/, severity: "critical" },
  { label: "Private key block", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, severity: "critical" },
  {
    label: "Hardcoded credential assignment",
    regex: /\b(?:password|passwd|api_?key|client_?secret|access_?token)\s*[:=]\s*["'][^"'\s]{10,}["']/i,
    severity: "high",
  },
];

export function scanFileForSecrets(filePath: string, content: string): CodeFinding[] {
  const findings: CodeFinding[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i] ?? "";
    for (const rule of SECRET_RULES) {
      const match = rule.regex.exec(lineText);
      if (!match) continue;
      // Ignore obvious env lookups or placeholder strings
      if (
        rule.label === "Hardcoded credential assignment" &&
        /process\.env|REDACTED|PLACEHOLDER|YOUR_|EXAMPLE|<.*>/i.test(lineText)
      ) {
        continue;
      }

      findings.push({
        id: `sec-${findings.length + 1}-${i + 1}`,
        ruleId: "hardcoded-secret",
        title: `Potential hardcoded secret: ${rule.label}`,
        category: "privacy",
        severity: rule.severity,
        confidence: rule.severity === "critical" ? "high" : "medium",
        disposition: rule.severity === "critical" ? "confirmed" : "suspected",
        status: "FAIL",
        filePath,
        line: i + 1,
        column: match.index + 1,
        evidence: `Matched pattern "${rule.label}" on line ${i + 1} (value [REDACTED])`,
        explanation: "A literal value matching a credential or token pattern appears directly in source code.",
        conditions: "Occurs whenever this file is committed to version control, shared, or bundled.",
        remediation: "Move secrets into environment variables or a secrets manager, and rotate exposed credentials.",
        analyzer: "secret-scan",
        isAiAdvisory: false,
      });
    }
  }

  return findings;
}

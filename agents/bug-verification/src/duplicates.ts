/**
 * Multi-signal duplicate candidate detection.
 * NEVER merges findings solely because titles look similar, and never deletes records.
 */

import type { DuplicateCandidate, NormalizedBugFinding } from "./types.js";

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) {
    if (b.has(item)) shared += 1;
  }
  return shared / (a.size + b.size - shared);
}

export function detectDuplicateCandidates(
  findings: readonly NormalizedBugFinding[]
): Map<string, DuplicateCandidate[]> {
  const result = new Map<string, DuplicateCandidate[]>();
  for (const f of findings) result.set(f.id, []);

  for (let i = 0; i < findings.length; i++) {
    const a = findings[i]!;
    const aTokens = tokenize(`${a.title} ${a.description ?? ""}`);

    for (let j = i + 1; j < findings.length; j++) {
      const b = findings[j]!;
      const bTokens = tokenize(`${b.title} ${b.description ?? ""}`);

      const sameTarget = Boolean(a.target && b.target && a.target.toLowerCase() === b.target.toLowerCase());
      const sameSig = Boolean(
        a.errorSignature &&
          b.errorSignature &&
          a.errorSignature.toLowerCase() === b.errorSignature.toLowerCase()
      );
      const sameAgent = a.sourceAgent === b.sourceAgent;
      const titleSim = jaccard(aTokens, bTokens);

      let score = 0;
      const reasons: string[] = [];

      if (sameTarget) {
        score += 0.35;
        reasons.push("same target");
      }
      if (sameSig) {
        score += 0.45;
        reasons.push("matching error signature");
      }
      if (sameAgent) {
        score += 0.1;
        reasons.push("same source agent");
      }
      if (titleSim >= 0.5) {
        score += 0.25 * titleSim;
        reasons.push(`title overlap ${Math.round(titleSim * 100)}%`);
      }

      // Require at least two corroborating signals (never title alone!)
      const hasCorroboration = sameSig || (sameTarget && (sameAgent || titleSim >= 0.5));
      if (hasCorroboration && score >= 0.55) {
        const confidence = Math.min(0.99, Math.round(score * 100) / 100);
        const reason = reasons.join(", ");
        result.get(a.id)!.push({ findingId: b.id, confidence, reason });
        result.get(b.id)!.push({ findingId: a.id, confidence, reason });
      }
    }
  }

  return result;
}

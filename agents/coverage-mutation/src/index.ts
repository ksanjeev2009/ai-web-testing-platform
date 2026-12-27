/**
 * Test Coverage and Mutation Testing Agent.
 * Parses real LCOV artifacts, evaluates coverage thresholds, and computes exact mutation scores.
 * Never fabricates percentages or modifies production files.
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface CoverageMetrics {
  linesFound: number;
  linesHit: number;
  linePct: number;
  branchesFound: number;
  branchesHit: number;
  branchPct: number;
  functionsFound: number;
  functionsHit: number;
  functionPct: number;
  uncoveredFiles: string[];
}

export interface MutationSummaryInput {
  generated: number;
  killed: number;
  survived: number;
  equivalent?: number;
  timedOut?: number;
}

export interface CoverageMutationInput {
  authorization: TargetAuthorization;
  lcovText?: string;
  minLinePct?: number;
  minBranchPct?: number;
  mutation?: MutationSummaryInput;
  minMutationScorePct?: number;
}

export interface CoverageMutationResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  coverage?: CoverageMetrics;
  mutationScorePct?: number;
  thresholdFailures: string[];
  recommendations: string[];
  runError?: ApiSerializedError;
}

export const COVERAGE_MUTATION_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-coverage-mutation",
  name: "Test Coverage and Mutation Testing Agent",
  version: "0.1.0",
  slot: 28,
  description: "Parses real LCOV coverage artifacts, checks thresholds, and calculates exact mutation scores.",
  capabilities: ["lcov-parsing", "threshold-evaluation", "mutation-score-calculation"],
};

function pct(hit: number, found: number): number {
  return found === 0 ? 100 : Math.round((hit / found) * 10000) / 100;
}

export function parseLcov(lcov: string): CoverageMetrics {
  let lf = 0, lh = 0, brf = 0, brh = 0, fnf = 0, fnh = 0;
  let currentFile = "";
  let fileLf = 0, fileLh = 0;
  const uncoveredFiles: string[] = [];

  for (const raw of lcov.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("SF:")) {
      currentFile = line.slice(3);
      fileLf = 0;
      fileLh = 0;
    } else if (line.startsWith("LF:")) {
      const v = Number(line.slice(3));
      if (Number.isFinite(v)) { lf += v; fileLf += v; }
    } else if (line.startsWith("LH:")) {
      const v = Number(line.slice(3));
      if (Number.isFinite(v)) { lh += v; fileLh += v; }
    } else if (line.startsWith("BRF:")) {
      const v = Number(line.slice(4));
      if (Number.isFinite(v)) brf += v;
    } else if (line.startsWith("BRH:")) {
      const v = Number(line.slice(4));
      if (Number.isFinite(v)) brh += v;
    } else if (line.startsWith("FNF:")) {
      const v = Number(line.slice(4));
      if (Number.isFinite(v)) fnf += v;
    } else if (line.startsWith("FNH:")) {
      const v = Number(line.slice(4));
      if (Number.isFinite(v)) fnh += v;
    } else if (line === "end_of_record") {
      if (currentFile && fileLf > 0 && fileLh === 0) uncoveredFiles.push(currentFile);
      currentFile = "";
    }
  }

  return {
    linesFound: lf,
    linesHit: lh,
    linePct: pct(lh, lf),
    branchesFound: brf,
    branchesHit: brh,
    branchPct: pct(brh, brf),
    functionsFound: fnf,
    functionsHit: fnh,
    functionPct: pct(fnh, fnf),
    uncoveredFiles,
  };
}

export class CoverageMutationAgent implements SpecialistAgent<CoverageMutationInput, CoverageMutationResult> {
  readonly descriptor = COVERAGE_MUTATION_DESCRIPTOR;

  async run(input: CoverageMutationInput): Promise<CoverageMutationResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        thresholdFailures: [],
        recommendations: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }
    if (!input.lcovText && !input.mutation) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        thresholdFailures: [],
        recommendations: [],
        runError: serializeApiError(new ApiAgentError("INVALID_CONFIG", "validation", "Provide lcovText and/or mutation summary.")),
      };
    }

    const thresholdFailures: string[] = [];
    const recommendations: string[] = [];
    let coverage: CoverageMetrics | undefined;
    if (input.lcovText !== undefined) {
      coverage = parseLcov(input.lcovText);
      if (input.minLinePct !== undefined && coverage.linePct < input.minLinePct) {
        thresholdFailures.push(`Line coverage ${coverage.linePct}% < threshold ${input.minLinePct}%.`);
      }
      if (input.minBranchPct !== undefined && coverage.branchPct < input.minBranchPct) {
        thresholdFailures.push(`Branch coverage ${coverage.branchPct}% < threshold ${input.minBranchPct}%.`);
      }
      if (coverage.uncoveredFiles.length > 0) {
        recommendations.push(`Add unit tests for uncovered file(s): ${coverage.uncoveredFiles.slice(0, 5).join(", ")}.`);
      }
    }

    let mutationScorePct: number | undefined;
    if (input.mutation) {
      const denom = input.mutation.killed + input.mutation.survived + (input.mutation.timedOut ?? 0);
      mutationScorePct = denom === 0 ? 0 : Math.round(((input.mutation.killed + (input.mutation.timedOut ?? 0)) / denom) * 10000) / 100;
      if (input.minMutationScorePct !== undefined && mutationScorePct < input.minMutationScorePct) {
        thresholdFailures.push(`Mutation score ${mutationScorePct}% < threshold ${input.minMutationScorePct}%.`);
      }
      if (input.mutation.survived > 0) {
        recommendations.push(`Investigate ${input.mutation.survived} surviving mutation(s) and strengthen assertions.`);
      }
    }

    return {
      agent: this.descriptor,
      overallStatus: thresholdFailures.length > 0 ? "FAIL" : "PASS",
      coverage,
      mutationScorePct,
      thresholdFailures,
      recommendations,
    };
  }
}

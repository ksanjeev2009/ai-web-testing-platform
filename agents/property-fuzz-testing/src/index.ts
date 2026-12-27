/**
 * Property-Based and Fuzz Testing Agent.
 * Deterministic seeded boundary/edge-case generator with strict budgets and failure minimization.
 * Read-only local invariant testing only!
 */

import { sanitizeText } from "../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface PropertyFuzzInput {
  authorization: TargetAuthorization;
  domain: "string" | "number";
  seed?: number;
  maxCases?: number;
  /** Pure deterministic invariant function returning true when property holds. */
  property: (value: string | number) => boolean;
}

export interface PropertyFuzzResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  seed: number;
  casesExecuted: number;
  failingInput?: string;
  minimizedInput?: string;
  runError?: ApiSerializedError;
}

export const PROPERTY_FUZZ_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-property-fuzz",
  name: "Property-Based and Fuzz Testing Agent",
  version: "0.1.0",
  slot: 33,
  description: "Generates bounded deterministic edge-case inputs and shrinks failing counterexamples to minimal repros.",
  capabilities: ["seeded-fuzz-generation", "boundary-values", "counterexample-shrinking"],
};

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const STRING_SEEDS = ["", " ", "0", "a", "A".repeat(256), "héllo 🌍", "<tag>", "line1\nline2", "\t", "null", "undefined"];
const NUMBER_SEEDS = [0, -0, 1, -1, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, 0.1, -99999];

function shrinkString(failing: string, property: (v: string | number) => boolean): string {
  let current = failing;
  while (current.length > 1) {
    const half = current.slice(0, Math.floor(current.length / 2));
    try {
      if (!property(half)) {
        current = half;
        continue;
      }
    } catch {
      current = half;
      continue;
    }
    break;
  }
  return current;
}

export class PropertyFuzzTestingAgent implements SpecialistAgent<PropertyFuzzInput, PropertyFuzzResult> {
  readonly descriptor = PROPERTY_FUZZ_DESCRIPTOR;

  async run(input: PropertyFuzzInput): Promise<PropertyFuzzResult> {
    const seed = input.seed ?? 42;
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        seed,
        casesExecuted: 0,
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const maxCases = Math.min(Math.max(input.maxCases ?? 40, 1), 200);
    const rng = lcg(seed);
    const candidates: Array<string | number> =
      input.domain === "string"
        ? [
            ...STRING_SEEDS,
            ...Array.from({ length: maxCases }, () => {
              const len = Math.floor(rng() * 32);
              return Array.from({ length: len }, () => String.fromCharCode(32 + Math.floor(rng() * 94))).join("");
            }),
          ].slice(0, maxCases)
        : [
            ...NUMBER_SEEDS,
            ...Array.from({ length: maxCases }, () => Math.floor((rng() - 0.5) * 200_000)),
          ].slice(0, maxCases);

    let executed = 0;
    for (const val of candidates) {
      executed += 1;
      let ok = false;
      try {
        ok = Boolean(input.property(val));
      } catch {
        ok = false;
      }
      if (!ok) {
        const min = typeof val === "string" ? shrinkString(val, input.property) : String(val);
        return {
          agent: this.descriptor,
          overallStatus: "FAIL",
          seed,
          casesExecuted: executed,
          failingInput: sanitizeText(String(val), 120),
          minimizedInput: sanitizeText(String(min), 120),
        };
      }
    }

    return {
      agent: this.descriptor,
      overallStatus: "PASS",
      seed,
      casesExecuted: executed,
    };
  }
}

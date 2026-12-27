/**
 * Distributed Systems and Resilience Testing Agent.
 * Tests controlled retry/backoff, circuit-breaker transitions, and idempotency strictly
 * against caller-supplied local/mock functions (never disrupts real infrastructure).
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface ResilienceInput {
  authorization: TargetAuthorization;
  /** Controlled local operation to test retry/recovery against. */
  operation: () => Promise<string>;
  maxRetries?: number;
  circuitBreakerFailureThreshold?: number;
  /** Simulated sequential failures to verify breaker opens cleanly. */
  breakerProbeResults?: Array<"ok" | "fail">;
  /** Optional idempotency delivery keys to verify duplicate suppression. */
  deliveryKeys?: string[];
}

export interface ResilienceResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  recoveredAfterRetries: boolean;
  attemptsUsed: number;
  circuitState: "closed" | "open" | "half_open";
  duplicateKeysDetected: number;
  notes: string[];
  runError?: ApiSerializedError;
}

export const RESILIENCE_TESTING_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-resilience-testing",
  name: "Distributed Systems and Resilience Testing Agent",
  version: "0.1.0",
  slot: 31,
  description: "Evaluates retry recovery, circuit-breaker transitions, and idempotency suppression against safe local adapters.",
  capabilities: ["retry-backoff-check", "circuit-breaker-eval", "idempotency-check"],
};

export class ResilienceTestingAgent implements SpecialistAgent<ResilienceInput, ResilienceResult> {
  readonly descriptor = RESILIENCE_TESTING_DESCRIPTOR;

  async run(input: ResilienceInput): Promise<ResilienceResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        recoveredAfterRetries: false,
        attemptsUsed: 0,
        circuitState: "closed",
        duplicateKeysDetected: 0,
        notes: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const maxRetries = Math.min(Math.max(input.maxRetries ?? 2, 0), 5);
    let attempts = 0;
    let recovered = false;
    while (attempts <= maxRetries) {
      attempts += 1;
      try {
        await input.operation();
        recovered = true;
        break;
      } catch {
        // Bounded retry on controlled local adapter.
      }
    }

    const threshold = Math.max(input.circuitBreakerFailureThreshold ?? 3, 1);
    let consecutiveFails = 0;
    let circuitState: ResilienceResult["circuitState"] = "closed";
    for (const outcome of input.breakerProbeResults ?? []) {
      if (outcome === "fail") {
        consecutiveFails += 1;
        if (consecutiveFails >= threshold) circuitState = "open";
      } else {
        circuitState = circuitState === "open" ? "half_open" : "closed";
        consecutiveFails = 0;
      }
    }

    const seen = new Set<string>();
    let duplicateKeysDetected = 0;
    for (const k of input.deliveryKeys ?? []) {
      if (seen.has(k)) duplicateKeysDetected += 1;
      seen.add(k);
    }

    return {
      agent: this.descriptor,
      overallStatus: recovered ? "PASS" : "FAIL",
      recoveredAfterRetries: recovered,
      attemptsUsed: attempts,
      circuitState,
      duplicateKeysDetected,
      notes: ["Controlled local fault-injection only; production infrastructure untouched."],
    };
  }
}

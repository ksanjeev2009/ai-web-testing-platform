/**
 * WebSocket and Real-Time Communication Testing Agent.
 * Evaluates message schema, sequence ordering, duplicate detection, and heartbeat gaps.
 * Honestly marks unsupported protocols `not_applicable` (`SKIPPED`).
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface RealtimeMessageFrame {
  id: string;
  sequence: number;
  timestampMs: number;
  type: string;
  payload?: Record<string, unknown>;
}

export interface RealtimeWsInput {
  authorization: TargetAuthorization;
  protocolSupported: boolean;
  messages: RealtimeMessageFrame[];
  requiredFields?: string[];
  maxHeartbeatGapMs?: number;
}

export interface RealtimeWsResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  notApplicable: boolean;
  duplicateIds: string[];
  outOfOrderCount: number;
  schemaViolations: string[];
  maxObservedGapMs: number;
  runError?: ApiSerializedError;
}

export const REALTIME_WS_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-realtime-ws",
  name: "WebSocket and Real-Time Communication Testing Agent",
  version: "0.1.0",
  slot: 35,
  description: "Validates real-time message framing, sequence ordering, duplicate suppression, and heartbeat timing.",
  capabilities: ["message-ordering-check", "duplicate-detection", "heartbeat-gap-audit"],
};

export class RealtimeWsTestingAgent implements SpecialistAgent<RealtimeWsInput, RealtimeWsResult> {
  readonly descriptor = REALTIME_WS_DESCRIPTOR;

  async run(input: RealtimeWsInput): Promise<RealtimeWsResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        notApplicable: false,
        duplicateIds: [],
        outOfOrderCount: 0,
        schemaViolations: [],
        maxObservedGapMs: 0,
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    if (!input.protocolSupported) {
      return {
        agent: this.descriptor,
        overallStatus: "SKIPPED",
        notApplicable: true,
        duplicateIds: [],
        outOfOrderCount: 0,
        schemaViolations: [],
        maxObservedGapMs: 0,
      };
    }

    const seen = new Set<string>();
    const duplicateIds: string[] = [];
    const schemaViolations: string[] = [];
    let outOfOrderCount = 0;
    let maxObservedGapMs = 0;

    for (let i = 0; i < input.messages.length; i++) {
      const m = input.messages[i]!;
      if (seen.has(m.id)) duplicateIds.push(m.id);
      seen.add(m.id);

      if (i > 0) {
        const prev = input.messages[i - 1]!;
        if (m.sequence < prev.sequence) outOfOrderCount += 1;
        const gap = m.timestampMs - prev.timestampMs;
        if (gap > maxObservedGapMs) maxObservedGapMs = gap;
      }

      for (const f of input.requiredFields ?? []) {
        if (!m.payload || !(f in m.payload)) {
          schemaViolations.push(`Message "${m.id}" missing required field "${f}".`);
        }
      }
    }

    const heartbeatBreach =
      input.maxHeartbeatGapMs !== undefined && maxObservedGapMs > input.maxHeartbeatGapMs;

    return {
      agent: this.descriptor,
      overallStatus: duplicateIds.length > 0 || outOfOrderCount > 0 || schemaViolations.length > 0 || heartbeatBreach ? "FAIL" : "PASS",
      notApplicable: false,
      duplicateIds,
      outOfOrderCount,
      schemaViolations,
      maxObservedGapMs,
    };
  }
}

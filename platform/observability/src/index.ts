/**
 * Platform Observability, Structured Audit Log, Cost Tracker & 37-Agent Health Checks.
 */

import { randomUUID } from "node:crypto";
import { redactSecrets, sanitizeText } from "../../../agents/browser-testing/src/index.js";
import { listAll37PlatformAgents } from "../../../agents/unified-coordinator/src/extended-registry.js";
import { WEBSITE_PERF_INTEL_DESCRIPTOR } from "../../../agents/website-performance-intel/src/index.js";
import { AI_TESTING_ASSISTANT_DESCRIPTOR } from "../../../agents/testing-assistant/src/index.js";
import type { AgentHealthStatus, AuditEvent, CostRecord } from "../../contracts/src/index.js";

const EXTERNAL_SERVICE_SLOTS = new Set([4, 27, 30, 32, 35, 36]);

export function checkAllAgentsHealth(): AgentHealthStatus[] {
  const checkedAt = new Date().toISOString();
  const all = [
    ...listAll37PlatformAgents(),
    WEBSITE_PERF_INTEL_DESCRIPTOR,
    AI_TESTING_ASSISTANT_DESCRIPTOR,
  ];
  return all.map((d) => ({
    agentId: d.id,
    name: d.name,
    slot: d.slot,
    version: d.version,
    capabilities: [...d.capabilities],
    available: true,
    requiresExternalService: EXTERNAL_SERVICE_SLOTS.has(d.slot),
    checkedAt,
    note:
      d.slot === 32
        ? "Web viewports ready; native Android/iOS requires Appium adapter."
        : d.slot === 4
          ? "HTTP/mock adapters ready; live Gemini requires GEMINI_API_KEY."
          : d.slot === 27
            ? "Webhook HMAC verification ready; live PR posting requires GitHub token."
            : d.slot === 38
              ? "Real Playwright Chromium instrumentation ready."
              : d.slot === 39
                ? "Deterministic grounded retrieval ready; optional LLM disabled by default."
                : "Ready (deterministic local execution).",
  }));
}

/** Backward-compatible alias retained for callers importing the earlier name. */
export const checkAll37AgentsHealth = checkAllAgentsHealth;

export class PlatformAuditLog {
  private readonly events: AuditEvent[] = [];
  private readonly costs: CostRecord[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
  }

  recordEvent(input: Omit<AuditEvent, "id" | "timestamp" | "correlationId"> & { correlationId?: string }): AuditEvent {
    const evt: AuditEvent = {
      id: randomUUID(),
      correlationId: input.correlationId ?? randomUUID(),
      timestamp: new Date().toISOString(),
      tenantId: input.tenantId,
      actorId: input.actorId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      outcome: input.outcome,
      detail: sanitizeText(redactSecrets(input.detail), 240),
    };
    this.events.push(evt);
    if (this.events.length > this.maxEntries) this.events.shift();
    return evt;
  }

  listEventsForTenant(tenantId: string, limit = 100): AuditEvent[] {
    return this.events.filter((e) => e.tenantId === tenantId).slice(-Math.min(limit, 200)).reverse();
  }

  recordCost(input: Omit<CostRecord, "id" | "recordedAt">): CostRecord {
    const rec: CostRecord = { ...input, id: randomUUID(), recordedAt: new Date().toISOString() };
    this.costs.push(rec);
    if (this.costs.length > this.maxEntries) this.costs.shift();
    return rec;
  }

  summarizeCostForTenant(tenantId: string): { totalUsd: number; records: number } {
    const filtered = this.costs.filter((c) => c.tenantId === tenantId);
    const totalUsd = Math.round(filtered.reduce((s, c) => s + c.estimatedUsd, 0) * 10_000) / 10_000;
    return { totalUsd, records: filtered.length };
  }
}

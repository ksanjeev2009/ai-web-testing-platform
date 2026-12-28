/**
 * Extended Platform Registry unifying:
 * - Original Core Agents 1–10 (completely untouched!)
 * - Previously added Extended Specialist Agents 11–24 + Agent 25 Coordinator (untouched!)
 * - Directive Specialist Agents 26–37 (Visual Regression, CI/CD PR, Coverage/Mutation,
 *   Advanced AI Security, DB Integrity, Resilience, Mobile/Device, Property Fuzz,
 *   Identity/Auth, Realtime WS, Notification Sandbox, Observability Intelligence)
 *
 * Total unified discoverable & runnable agents: 37 (all coordinated through Agent 10's engine).
 */

import {
  type AgentDescriptor,
  type AgentRegistry,
  type SpecialistAgent,
} from "../../orchestrator/src/index.js";
import { createUnified25AgentRegistry, UNIFIED_COORDINATOR_DESCRIPTOR } from "./index.js";
import { VisualRegressionAgent } from "../../visual-regression/src/index.js";
import { CicdPrTestingAgent } from "../../cicd-pr-testing/src/index.js";
import { CoverageMutationAgent } from "../../coverage-mutation/src/index.js";
import { AiSecurityEvaluationAgent } from "../../ai-security-eval/src/index.js";
import { DbIntegrityAgent } from "../../db-integrity/src/index.js";
import { ResilienceTestingAgent } from "../../resilience-testing/src/index.js";
import { MobileDeviceTestingAgent } from "../../mobile-device-testing/src/index.js";
import { PropertyFuzzTestingAgent } from "../../property-fuzz-testing/src/index.js";
import { IdentityAuthTestingAgent } from "../../identity-auth-testing/src/index.js";
import { RealtimeWsTestingAgent } from "../../realtime-ws-testing/src/index.js";
import { NotificationTestingAgent } from "../../notification-testing/src/index.js";
import { ObservabilityIntelligenceAgent } from "../../observability-intelligence/src/index.js";
import { WebsitePerformanceIntelligenceAgent } from "../../website-performance-intel/src/index.js";
import { AITestingAssistantAgent } from "../../testing-assistant/src/index.js";

export function createFullPlatformRegistry(): AgentRegistry {
  const registry = createUnified25AgentRegistry();

  const extras: Array<{ agent: SpecialistAgent<unknown, unknown>; retrySafe: boolean }> = [
    { agent: new VisualRegressionAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new CicdPrTestingAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new CoverageMutationAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new AiSecurityEvaluationAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new DbIntegrityAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new ResilienceTestingAgent() as SpecialistAgent<unknown, unknown>, retrySafe: false },
    { agent: new MobileDeviceTestingAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new PropertyFuzzTestingAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new IdentityAuthTestingAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new RealtimeWsTestingAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new NotificationTestingAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new ObservabilityIntelligenceAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
    { agent: new WebsitePerformanceIntelligenceAgent() as SpecialistAgent<unknown, unknown>, retrySafe: false },
    { agent: new AITestingAssistantAgent() as SpecialistAgent<unknown, unknown>, retrySafe: true },
  ];

  for (const { agent, retrySafe } of extras) {
    registry.register({
      descriptor: agent.descriptor,
      dependencies: [],
      available: true,
      retrySafe,
      invoke: (input) => agent.run(input),
    });
  }

  return registry;
}

/** Returns ALL 39 platform agents (Slots 1–39), including Agent 25 coordinator metadata. */
export function listAllPlatformAgents(): AgentDescriptor[] {
  return [...createFullPlatformRegistry().list().map((e) => e.descriptor), UNIFIED_COORDINATOR_DESCRIPTOR].sort(
    (a, b) => a.slot - b.slot
  );
}

/** Backward-compatible accessor returning strictly Slots 1–37 (unchanged contract). */
export function listAll37PlatformAgents(): AgentDescriptor[] {
  return listAllPlatformAgents().filter((d) => d.slot <= 37);
}

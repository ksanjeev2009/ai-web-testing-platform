/**
 * Agent 5 — AI Performance Testing Agent class wrapper.
 */

import type {
  AgentDescriptor,
  PerformanceTestRunInput,
  PerformanceTestRunResult,
  SpecialistAgent,
} from "./types.js";
import { PERFORMANCE_AGENT_DESCRIPTOR, runPerformanceTests } from "./runner/execute.js";

export class PerformanceTestingAgent
  implements SpecialistAgent<PerformanceTestRunInput, PerformanceTestRunResult>
{
  readonly descriptor: AgentDescriptor = PERFORMANCE_AGENT_DESCRIPTOR;

  async run(input: PerformanceTestRunInput): Promise<PerformanceTestRunResult> {
    return runPerformanceTests(input);
  }
}

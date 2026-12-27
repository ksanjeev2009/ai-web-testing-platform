/**
 * Agent 2 — AI API & Backend Testing Agent class wrapper.
 * Implements the shared `SpecialistAgent` interface used across the platform.
 */

import type {
  AgentDescriptor,
  ApiTestRunInput,
  ApiTestRunResult,
  SpecialistAgent,
} from "./types.js";
import { API_TESTING_AGENT_DESCRIPTOR, runApiTests } from "./runner/execute.js";

export class ApiTestingAgent implements SpecialistAgent<ApiTestRunInput, ApiTestRunResult> {
  readonly descriptor: AgentDescriptor = API_TESTING_AGENT_DESCRIPTOR;

  async run(input: ApiTestRunInput): Promise<ApiTestRunResult> {
    return runApiTests(input);
  }
}

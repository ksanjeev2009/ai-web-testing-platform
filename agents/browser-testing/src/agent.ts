/**
 * Agent 1 — AI Browser Testing Agent class wrapper.
 * Implements the shared `SpecialistAgent` interface so future
 * orchestrators, APIs, and dashboards can invoke it uniformly.
 */

import type {
  AgentDescriptor,
  BrowserTestRunInput,
  BrowserTestRunResult,
  FailureAnalysisProvider,
  SpecialistAgent,
} from "./types.js";
import { BROWSER_TESTING_AGENT_DESCRIPTOR, runBrowserTests } from "./runner/execute.js";

export class BrowserTestingAgent
  implements SpecialistAgent<BrowserTestRunInput, BrowserTestRunResult>
{
  readonly descriptor: AgentDescriptor = BROWSER_TESTING_AGENT_DESCRIPTOR;
  private readonly aiProvider?: FailureAnalysisProvider;

  constructor(options?: { aiProvider?: FailureAnalysisProvider }) {
    this.aiProvider = options?.aiProvider;
  }

  async run(input: BrowserTestRunInput): Promise<BrowserTestRunResult> {
    return runBrowserTests(input, { aiProvider: this.aiProvider });
  }
}

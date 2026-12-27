/**
 * Central Agent Registry covering all real specialist agents (Agents 1–9).
 * Uses actual public SpecialistAgent implementations — zero duplicate agent logic.
 */

import { BrowserTestingAgent } from "../../browser-testing/src/index.js";
import { ApiTestingAgent } from "../../api-testing/src/index.js";
import { MediaUploadTestingAgent } from "../../media-upload-testing/src/index.js";
import { ChatbotEvalAgent } from "../../chatbot-eval/src/index.js";
import { PerformanceTestingAgent } from "../../performance-testing/src/index.js";
import { SecurityPrivacyAgent } from "../../security-privacy/src/index.js";
import { CodeAnalysisAgent } from "../../code-analysis/src/index.js";
import { BugVerificationAgent } from "../../bug-verification/src/index.js";
import { ReportingAgent } from "../../reporting/src/index.js";
import type { RegistryAgentEntry } from "./types.js";

export class AgentRegistry {
  private readonly entries = new Map<string, RegistryAgentEntry>();

  register(entry: RegistryAgentEntry): void {
    this.entries.set(entry.descriptor.id, entry);
  }

  get(agentId: string): RegistryAgentEntry | undefined {
    return this.entries.get(agentId);
  }

  list(): RegistryAgentEntry[] {
    return Array.from(this.entries.values()).sort((a, b) => a.descriptor.slot - b.descriptor.slot);
  }

  ids(): string[] {
    return this.list().map((e) => e.descriptor.id);
  }
}

export function createDefaultPlatformRegistry(): AgentRegistry {
  const registry = new AgentRegistry();

  const browser = new BrowserTestingAgent();
  const api = new ApiTestingAgent();
  const upload = new MediaUploadTestingAgent();
  const chatbot = new ChatbotEvalAgent();
  const perf = new PerformanceTestingAgent();
  const security = new SecurityPrivacyAgent();
  const code = new CodeAnalysisAgent();
  const qa = new BugVerificationAgent();
  const report = new ReportingAgent();

  registry.register({
    descriptor: browser.descriptor,
    dependencies: [],
    available: true,
    retrySafe: true,
    invoke: (input) => browser.run(input as Parameters<typeof browser.run>[0]),
  });
  registry.register({
    descriptor: api.descriptor,
    dependencies: [],
    available: true,
    retrySafe: false, // Caller may configure mutating HTTP methods
    invoke: (input) => api.run(input as Parameters<typeof api.run>[0]),
  });
  registry.register({
    descriptor: upload.descriptor,
    dependencies: [],
    available: true,
    retrySafe: false,
    invoke: (input) => upload.run(input as Parameters<typeof upload.run>[0]),
  });
  registry.register({
    descriptor: chatbot.descriptor,
    dependencies: [],
    available: true,
    retrySafe: true,
    invoke: (input) => chatbot.run(input as Parameters<typeof chatbot.run>[0]),
  });
  registry.register({
    descriptor: perf.descriptor,
    dependencies: [],
    available: true,
    retrySafe: false, // Avoid doubling performance traffic
    invoke: (input) => perf.run(input as Parameters<typeof perf.run>[0]),
  });
  registry.register({
    descriptor: security.descriptor,
    dependencies: [],
    available: true,
    retrySafe: true, // Strictly read-only GET
    invoke: (input) => security.run(input as Parameters<typeof security.run>[0]),
  });
  registry.register({
    descriptor: code.descriptor,
    dependencies: [],
    available: true,
    retrySafe: true, // Read-only suggest_only
    invoke: (input) => code.run(input as Parameters<typeof code.run>[0]),
  });
  registry.register({
    descriptor: qa.descriptor,
    dependencies: [],
    available: true,
    retrySafe: true,
    invoke: (input) => qa.run(input as Parameters<typeof qa.run>[0]),
  });
  registry.register({
    descriptor: report.descriptor,
    dependencies: [qa.descriptor.id],
    available: true,
    retrySafe: true,
    invoke: (input) => report.run(input as Parameters<typeof report.run>[0]),
  });

  return registry;
}

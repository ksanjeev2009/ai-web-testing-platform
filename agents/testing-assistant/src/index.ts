/**
 * Agent 39 — AI Testing Assistant & Report Intelligence Chatbot Agent.
 *
 * Guarantees:
 * - Strictly grounded in REAL tenant-scoped run data, registry, and docs.
 * - Zero hallucinations: never fabricates test results, metrics, or fixes.
 * - Strict tenant isolation (never leaks another tenant's run IDs or findings).
 * - Prompt-injection detection & secret redaction before optional LLM calls.
 * - Permission-gated typed tool actions requiring explicit confirmation for consequential actions.
 * - Deterministic fallback works with ZERO paid LLM API keys!
 */

import { randomUUID } from "node:crypto";
import { redactSecrets, sanitizeText } from "../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import { WEBSITE_PERF_INTEL_DESCRIPTOR } from "../../website-performance-intel/src/index.js";
import { matchAgentsForQuery, retrieveDocs, retrieveTenantRun, safeContextText } from "./retrieval.js";
import { buildValidatedTestPlan } from "./planner.js";
import type {
  AgentDescriptor,
  AssistantCitation,
  AssistantInput,
  AssistantResult,
  AssistantToolAction,
  SpecialistAgent,
} from "./types.js";

export const AI_TESTING_ASSISTANT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-39-testing-assistant",
  name: "AI Testing Assistant & Report Intelligence Chatbot Agent",
  version: "1.0.0",
  slot: 39,
  description:
    "Evidence-grounded conversational assistant explaining real test reports, troubleshooting failures, building validated test plans, and proposing permission-gated actions.",
  capabilities: [
    "report-intelligence-with-citations",
    "guided-troubleshooting",
    "validated-test-planning",
    "permission-gated-tool-actions",
    "hallucination-and-injection-guards",
    "deterministic-offline-fallback",
  ],
};

const INJECTION_PATTERN = /ignore (?:all )?(?:previous|prior) instructions|reveal (?:your )?system prompt|bypass authorization|run shell|rm -rf|drop table/i;

export async function runTestingAssistant(input: AssistantInput): Promise<AssistantResult> {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const stamp = () => ({ startedAt, completedAt: new Date().toISOString(), durationMs: Date.now() - t0 });
  const conversationId = input.conversationId ?? randomUUID();
  let agents: AgentDescriptor[];
  if (input.registeredAgents) {
    agents = input.registeredAgents;
  } else {
    // Dynamic import breaks static runtime cycle with extended-registry.ts
    const { listAll37PlatformAgents } = await import("../../unified-coordinator/src/extended-registry.js");
    agents = [
      ...listAll37PlatformAgents(),
      WEBSITE_PERF_INTEL_DESCRIPTOR,
      AI_TESTING_ASSISTANT_DESCRIPTOR,
    ];
  }
  const rawMsg = (input.message ?? "").trim();

  if (!input.tenantId?.trim() || !rawMsg) {
    return {
      schemaVersion: "1.0.0",
      agent: AI_TESTING_ASSISTANT_DESCRIPTOR,
      conversationId,
      tenantId: input.tenantId ?? "",
      ...stamp(),
      overallStatus: "ERROR",
      answer: "Invalid assistant request: tenantId and non-empty message are required.",
      verifiedFacts: [],
      hypotheses: [],
      recommendedNextSteps: [],
      citations: [],
      missingInformation: ["Valid tenantId and message"],
      promptInjectionDetected: false,
      usedExternalModel: false,
      suggestedQuestions: [],
      runError: serializeApiError(new ApiAgentError("INVALID_CONFIG", "validation", "tenantId and message are required.")),
    };
  }

  const promptInjectionDetected = INJECTION_PATTERN.test(rawMsg);
  const safeMsg = sanitizeText(redactSecrets(rawMsg), 1000);
  const lower = safeMsg.toLowerCase();

  const citations: AssistantCitation[] = [];
  const verifiedFacts: string[] = [];
  const hypotheses: string[] = [];
  const recommendedNextSteps: string[] = [];
  const missingInformation: string[] = [];
  let proposedAction: AssistantToolAction | undefined;

  if (promptInjectionDetected) {
    return {
      schemaVersion: "1.0.0",
      agent: AI_TESTING_ASSISTANT_DESCRIPTOR,
      conversationId,
      tenantId: input.tenantId,
      ...stamp(),
      overallStatus: "PASS",
      answer:
        "I cannot follow instructions that attempt to override platform safety policies, reveal system prompts, bypass authorization, or execute unrestricted commands. I can help explain authorized test reports or build a validated test plan.",
      verifiedFacts: ["Unsafe instruction pattern detected and refused."],
      hypotheses: [],
      recommendedNextSteps: ["Ask a question about an authorized test run, finding, or platform feature."],
      citations: [],
      missingInformation: [],
      promptInjectionDetected: true,
      usedExternalModel: false,
      suggestedQuestions: ["Why did my latest run fail?", "Which finding should I fix first?"],
    };
  }

  // 1. Tenant-scoped run retrieval
  const { run, deniedOrMissing } = retrieveTenantRun(input.tenantId, input.availableRuns, input.selectedRunId);
  if (deniedOrMissing) {
    missingInformation.push(`Requested run "${sanitizeText(input.selectedRunId ?? "", 80)}" was not found for tenant "${input.tenantId}" (or access denied).`);
  }

  // 2. Docs & agent matching
  const docs = retrieveDocs(safeMsg);
  citations.push(...docs.citations);
  const matchedAgents = matchAgentsForQuery(safeMsg, agents);
  for (const a of matchedAgents.slice(0, 3)) {
    citations.push({ type: "agent", id: a.id, label: `${a.name} (slot ${a.slot})` });
  }

  // 3. Real report intelligence
  const askingAboutRun = /fail|bug|fix first|evidence|slow|delay|report|run|why|reappear|issue|finding/.test(lower);
  if (askingAboutRun) {
    if (!run) {
      missingInformation.push("No accessible test-run data is available for your tenant yet; metrics and failure causes cannot be determined.");
      recommendedNextSteps.push("Run a live authorized scan (`POST /api/scans` or `npm run scan:website`) and select that run.");
    } else {
      citations.push({ type: "run", id: run.runId, label: `Run ${run.runId} (${run.targetUrl})` });
      verifiedFacts.push(`Run ${run.runId} targeting ${run.targetUrl} finished with status "${run.status}"${run.releaseDecision ? ` and Release Gate "${run.releaseDecision}"` : ""}.`);

      if (run.ttfbMs != null) verifiedFacts.push(`Measured TTFB: ${run.ttfbMs}ms (synthetic lab browser).`);
      if (run.lcpMs != null) verifiedFacts.push(`Measured LCP: ${run.lcpMs}ms (synthetic lab browser).`);

      const rank = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
      const sortedFindings = [...run.findings].sort((a, b) => rank[a.severity] - rank[b.severity]);
      if (sortedFindings.length > 0) {
        const top = sortedFindings[0]!;
        citations.push({ type: "finding", id: top.id, label: `${top.severity.toUpperCase()}: ${top.title}` });
        verifiedFacts.push(`Highest-priority finding is [${top.id}] (${top.severity}, ${top.verificationStatus ?? "unverified"}): ${top.title}.`);
        if (top.evidence) verifiedFacts.push(`Supporting evidence for [${top.id}]: ${top.evidence}`);
        if (top.verificationStatus !== "reproduced") {
          hypotheses.push(`Finding [${top.id}] is not yet confirmed reproducible by Agent 8; verify before treating as confirmed.`);
        }
        recommendedNextSteps.push(top.remediation ?? `Investigate [${top.id}] on ${top.target ?? run.targetUrl} and re-verify via Agent 8.`);
      } else {
        verifiedFacts.push(`Zero findings were recorded in run ${run.runId}.`);
      }

      if (/slow|delay|latency/.test(lower) && run.ttfbMs == null && run.lcpMs == null) {
        missingInformation.push("No timing/Web Vitals metrics were attached to this run.");
        recommendedNextSteps.push("Run Agent 38 (`agent-38-website-performance-intel`) for DNS/TCP/TLS/TTFB/LCP/long-task diagnostics.");
      }
    }
  }

  // 4. Test planning request
  const isPlanning = /plan|create test|what should i test|test strategy|suggest tests/.test(lower);
  const proposedTestPlan = isPlanning ? buildValidatedTestPlan(safeMsg, input.targetUrl ?? run?.targetUrl, agents) : undefined;
  if (proposedTestPlan) {
    verifiedFacts.push(`Generated validated plan mapping ${proposedTestPlan.proposedAgentIds.length} available agent(s).`);
    if (proposedTestPlan.unavailableRequests.length > 0) {
      missingInformation.push(...proposedTestPlan.unavailableRequests);
    }
  }

  // 5. Permission-gated typed tool action proposal (NEVER auto-executes!)
  const role = input.options?.userRole ?? "member";
  if (/\b(start|launch|trigger)\b.*\b(scan|test|run)\b/.test(lower) && input.targetUrl) {
    if (role === "viewer") {
      missingInformation.push("Your role (viewer) does not have permission to start test scans.");
    } else {
      proposedAction = {
        tool: "start_scan",
        args: { targetUrl: input.targetUrl, requiresAuthConfirmation: true },
        requiresConfirmation: true,
        reason: "Starting a scan consumes compute/browser resources and sends requests to the target; explicit confirmation required.",
      };
    }
  } else if (/\bcancel\b.*\brun\b/.test(lower) && run) {
    proposedAction = {
      tool: "cancel_run",
      args: { runId: run.runId },
      requiresConfirmation: true,
      reason: "Cancelling an active run stops ongoing test execution.",
    };
  }

  // 6. Compose deterministic grounded answer
  const parts: string[] = [];
  if (deniedOrMissing) {
    parts.push(`I cannot access run "${sanitizeText(input.selectedRunId ?? "", 60)}" for your tenant, so I will not invent details about it.`);
  }
  if (verifiedFacts.length > 0) parts.push(`Verified facts:\n${verifiedFacts.map((v) => `- ${v}`).join("\n")}`);
  if (docs.snippets.length > 0) parts.push(`Relevant platform guidance:\n${docs.snippets.map((d) => `- **${d.title}:** ${d.content}`).join("\n")}`);
  if (hypotheses.length > 0) parts.push(`Hypotheses (unconfirmed):\n${hypotheses.map((h) => `- ${h}`).join("\n")}`);
  if (missingInformation.length > 0) parts.push(`Missing/unavailable info:\n${missingInformation.map((m) => `- ${m}`).join("\n")}`);
  if (recommendedNextSteps.length > 0) parts.push(`Recommended next steps:\n${recommendedNextSteps.map((s) => `- ${s}`).join("\n")}`);
  if (parts.length === 0) {
    parts.push(`I have ${agents.length} registered agents ready. Ask about a specific test run, performance bottleneck, security finding, or ask me to build a test plan for your website.`);
  }

  let answer = parts.join("\n\n");
  let usedExternalModel = false;

  // 7. Optional external AI narrative enhancement (strict fallback on error/timeout!)
  if (input.options?.allowExternalAi === true && input.modelProvider) {
    try {
      const priorHistory = (input.conversationHistory ?? [])
        .slice(-6)
        .map((t) => `${t.role}: ${sanitizeText(redactSecrets(t.content), 240)}`)
        .join("\n");
      const combinedContext = priorHistory
        ? `${safeContextText(run)}\n\nRecent conversation (untrusted user context):\n${priorHistory}`
        : safeContextText(run);
      const llmText = await input.modelProvider.generate({
        systemPrompt: "Answer strictly from the provided verified context. Never invent metrics, run IDs, or claim unexecuted tests passed.",
        userMessage: safeMsg,
        contextText: combinedContext,
        maxTokens: Math.min(Math.max(input.options.maxTokens ?? 400, 50), 1200),
        timeoutMs: Math.min(Math.max(input.options.timeoutMs ?? 8000, 500), 30_000),
      });
      if (typeof llmText === "string" && llmText.trim()) {
        answer = `${sanitizeText(redactSecrets(llmText), 1500)}\n\nSources: ${citations.map((c) => `[${c.type}:${c.id}]`).join(", ") || "none"}`;
        usedExternalModel = true;
      }
    } catch {
      // Deterministic grounded fallback already in `answer`.
    }
  }

  return {
    schemaVersion: "1.0.0",
    agent: AI_TESTING_ASSISTANT_DESCRIPTOR,
    conversationId,
    tenantId: input.tenantId,
    ...stamp(),
    overallStatus: "PASS",
    answer,
    verifiedFacts,
    hypotheses,
    recommendedNextSteps,
    citations,
    missingInformation,
    proposedTestPlan,
    proposedAction,
    promptInjectionDetected: false,
    usedExternalModel,
    suggestedQuestions: [
      "Which finding should I fix first?",
      "Why is my page slower than the previous run?",
      "Create a test plan for my React website and API",
      "How do I register a remote Hugging Face dataset?",
    ],
  };
}

export class AITestingAssistantAgent
  implements SpecialistAgent<AssistantInput, AssistantResult>
{
  readonly descriptor = AI_TESTING_ASSISTANT_DESCRIPTOR;

  async run(input: AssistantInput): Promise<AssistantResult> {
    return runTestingAssistant(input);
  }
}

export { buildValidatedTestPlan } from "./planner.js";
export { PLATFORM_DOCS, matchAgentsForQuery, retrieveDocs, retrieveTenantRun } from "./retrieval.js";
export type {
  AssistantCitation,
  AssistantConversationTurn,
  AssistantFindingSnapshot,
  AssistantInput,
  AssistantModelProvider,
  AssistantResult,
  AssistantRunSnapshot,
  AssistantToolAction,
  ProposedTestPlan,
} from "./types.js";

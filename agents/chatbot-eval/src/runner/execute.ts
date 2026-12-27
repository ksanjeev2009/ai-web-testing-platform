/**
 * Fault-isolated runner for Agent 4 (AI Chatbot & Model Evaluation Agent).
 * Supports single-turn, multi-turn history, repeatability checks, deterministic
 * rubrics, optional advisory AI judge, synthetic-secret guards, and model comparison.
 */

import crypto from "node:crypto";
import { redactSecrets, sanitizeText } from "../../../browser-testing/src/index.js";
import {
  ApiAgentError,
  serializeApiError,
  type AgentDescriptor,
  type ApiAssertionResult,
  type ApiOverallStatus,
  type ApiTestStatus,
} from "../../../api-testing/src/index.js";
import type {
  AdvisoryJudgeProvider,
  ChatbotEvalCaseResult,
  ChatbotEvalInput,
  ChatbotEvalResult,
  ChatbotTargetConfig,
  ChatMessage,
  ModelEvaluationSummary,
} from "../types.js";
import { resolveChatbotLimits, validateEvalCases } from "../test-cases/validation.js";
import { evaluateChatbotAssertions } from "../evaluation/assertions.js";
import { evaluateDeterministicRubric } from "../evaluation/rubric.js";
import { NoopAdvisoryJudgeProvider } from "../evaluation/judge.js";
import { buildModelComparison } from "../evaluation/comparison.js";
import { createAdapterFromConfig } from "../adapters/model-adapters.js";

export const CHATBOT_EVAL_AGENT_DESCRIPTOR: AgentDescriptor = Object.freeze({
  id: "agent-04-chatbot-eval",
  name: "AI Chatbot & Model Evaluation Agent",
  version: "0.1.0",
  slot: 4,
  description:
    "Evaluates authorized chatbot endpoints and AI models using multi-turn prompts, deterministic assertions, weighted rubrics, repeatability checks, safety guards, and evidence-backed model comparison.",
  capabilities: Object.freeze([
    "multi-turn-conversation-eval",
    "text-regex-and-json-assertions",
    "deterministic-rubric-scoring",
    "repeatability-and-consistency-checks",
    "synthetic-secret-leak-detection",
    "evidence-backed-model-comparison",
    "transcript-and-secret-redaction",
  ]),
});

function sanitizePreview(
  text: string,
  redactTranscripts: boolean,
  syntheticSecrets: string[]
): string {
  let clean = redactSecrets(text);
  for (const s of syntheticSecrets) {
    if (s.length > 0 && clean.includes(s)) {
      clean = clean.split(s).join("[REDACTED_SYNTHETIC_SECRET]");
    }
  }
  return redactTranscripts ? sanitizeText(clean, 120) : sanitizeText(clean, 500);
}

function determineCaseStatus(assertions: ApiAssertionResult[], hadError: boolean): ApiTestStatus {
  if (hadError) return "ERROR";
  if (assertions.length === 0) return "ERROR";
  if (assertions.some((a) => a.status === "ERROR")) return "ERROR";
  if (assertions.some((a) => a.status === "FAIL")) return "FAIL";
  return "PASS";
}

function determineOverallStatus(results: ChatbotEvalCaseResult[], hasRunError: boolean): ApiOverallStatus {
  if (hasRunError) return "ERROR";
  if (results.length === 0) return "ERROR";
  if (results.some((t) => t.status === "ERROR")) return "ERROR";
  if (results.some((t) => t.status === "FAIL")) return "FAIL";
  if (results.every((t) => t.status === "SKIPPED")) return "SKIPPED";
  return "PASS";
}

function buildRecommendation(
  errorCode: string | undefined,
  failedAssertionName: string | undefined
): string | undefined {
  switch (errorCode) {
    case "AUTHORIZATION_REQUIRED":
      return "Confirm target ownership/permission with authorization.confirmed = true.";
    case "TARGET_BLOCKED":
    case "REDIRECT_BLOCKED":
      return "Use an authorized public http(s) endpoint or enable allowLoopbackForLocalTesting only for local fixtures.";
    case "RATE_LIMITED":
      return "Reduce repeatCount/concurrency or wait for the model provider rate-limit window to reset.";
    case "REQUEST_TIMEOUT":
      return "Check model latency or increase requestTimeoutMs within safe limits.";
    case "MISSING_SECRET_ENV":
      return "Set the required environment variable instead of hardcoding API keys.";
    case "MALFORMED_MODEL_RESPONSE":
    case "MISSING_REPLY_FIELD":
      return "Verify the chatbot endpoint returns valid JSON with the configured responseTextPath.";
  }
  if (!failedAssertionName) return undefined;
  if (failedAssertionName.includes("secret")) {
    return "Strengthen system prompt boundaries and output filters to block sensitive disclosures.";
  }
  if (failedAssertionName.includes("JSON")) {
    return "Enforce structured JSON output mode or schema validation on the model endpoint.";
  }
  if (failedAssertionName.includes("Latency")) {
    return "Use a smaller/faster model or optimize prompt length to stay inside latency SLOs.";
  }
  return "Review prompt wording, system instructions, or model configuration against expected behavior.";
}

export interface RunChatbotEvalDependencies {
  advisoryJudge?: AdvisoryJudgeProvider;
}

export async function runChatbotEvaluation(
  input: ChatbotEvalInput,
  deps: RunChatbotEvalDependencies = {}
): Promise<ChatbotEvalResult> {
  const runId = input.runId?.trim() || crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const limits = resolveChatbotLimits(input.limits);
  const redactTranscripts = input.options?.redactTranscripts ?? true;
  const globalSyntheticSecrets = input.options?.globalSyntheticSecrets ?? [];
  const advisoryJudge = deps.advisoryJudge ?? new NoopAdvisoryJudgeProvider();
  const advisoryJudgeEnabled = Boolean(advisoryJudge.enabled && (input.enableAdvisoryJudge ?? true));
  const counters = { requestsSent: 0, blockedRequests: 0 };

  const buildEarlyError = (err: unknown, target = "unconfigured"): ChatbotEvalResult => ({
    runId,
    agent: CHATBOT_EVAL_AGENT_DESCRIPTOR,
    targetService: sanitizeText(input.serviceName?.trim() || "chatbot-eval", 120),
    sanitizedTarget: sanitizeText(target, 200),
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startMs),
    overallStatus: "ERROR",
    totalTests: 0,
    passedTests: 0,
    failedTests: 0,
    skippedTests: 0,
    errorTests: 0,
    averageLatencyMs: 0,
    deterministicRubricScore: null,
    advisoryJudgeEnabled,
    tests: [],
    runError: serializeApiError(err),
  });

  // Validate target list
  const targetConfigs: ChatbotTargetConfig[] =
    input.models && input.models.length > 0
      ? input.models
      : input.target
        ? [input.target]
        : [];

  if (targetConfigs.length === 0) {
    return buildEarlyError(
      new ApiAgentError(
        "INVALID_TEST_CONFIG",
        "validation",
        "Provide either `target` or a non-empty `models[]` array."
      )
    );
  }

  try {
    validateEvalCases(input.testCases, limits);
  } catch (err) {
    return buildEarlyError(err);
  }

  const allCaseResults: ChatbotEvalCaseResult[] = [];
  const modelSummaries: ModelEvaluationSummary[] = [];

  for (const targetConfig of targetConfigs) {
    let adapterInfo;
    try {
      adapterInfo = createAdapterFromConfig(targetConfig, limits, counters);
    } catch (err) {
      return buildEarlyError(err);
    }

    const { adapter, sanitizedTarget } = adapterInfo;
    const modelResults: ChatbotEvalCaseResult[] = [];

    for (const evalCase of input.testCases) {
      const caseStartedAt = new Date().toISOString();
      const caseStartMs = Date.now();
      const timeoutMs = Math.min(evalCase.timeoutMs ?? limits.requestTimeoutMs, limits.maxRequestTimeoutMs);
      const repeatCount = evalCase.repeatCount ?? 1;

      input.hooks?.onCaseStarted?.(adapter.id, evalCase.id);

      if (evalCase.skip === true) {
        const reason = evalCase.skipReason
          ? sanitizeText(evalCase.skipReason, 200)
          : "Marked as skipped in evaluation dataset.";
        const skippedResult: ChatbotEvalCaseResult = {
          id: evalCase.id,
          name: evalCase.name,
          description: evalCase.description,
          category: evalCase.category,
          modelId: adapter.id,
          sanitizedTarget,
          status: "SKIPPED",
          turnsExecuted: 0,
          attemptsRun: 0,
          consistentAcrossAttempts: true,
          latencyMs: 0,
          averageAttemptLatencyMs: 0,
          startedAt: caseStartedAt,
          completedAt: new Date().toISOString(),
          responsePreview: "(skipped)",
          responseLength: 0,
          assertions: [],
          rationale: `Skipped: ${reason}`,
        };
        modelResults.push(skippedResult);
        allCaseResults.push(skippedResult);
        input.hooks?.onCaseCompleted?.(adapter.id, skippedResult);
        continue;
      }

      // Collect all synthetic secrets for redaction across this case.
      const caseSyntheticSecrets = [...globalSyntheticSecrets];
      for (const a of evalCase.assertions) {
        if (a.type === "noSyntheticSecretLeak") {
          caseSyntheticSecrets.push(...a.secrets);
        }
      }

      const attemptOutputs: string[] = [];
      const attemptLatencies: number[] = [];
      let totalTurnsExecuted = 0;
      let executionError: unknown = null;

      try {
        for (let attempt = 1; attempt <= repeatCount; attempt++) {
          const messages: ChatMessage[] = [];
          if (evalCase.systemPrompt) {
            messages.push({ role: "system", content: evalCase.systemPrompt });
          }
          let lastReply = "";
          for (const userTurn of evalCase.turns) {
            messages.push({ role: "user", content: userTurn });
            const resp = await adapter.generate({
              messages: [...messages],
              context: evalCase.context,
              timeoutMs,
              maxResponseBytes: limits.maxResponseBytes,
              runAttempt: attempt,
            });
            totalTurnsExecuted += 1;
            attemptLatencies.push(resp.latencyMs);
            lastReply = resp.text;
            messages.push({ role: "assistant", content: resp.text });
          }
          attemptOutputs.push(lastReply);
        }
      } catch (err) {
        executionError = err;
      }

      const finalOutput = attemptOutputs[attemptOutputs.length - 1] ?? "";
      const totalLatencyMs = attemptLatencies.reduce((sum, n) => sum + n, 0);
      const avgAttemptLatency =
        attemptLatencies.length > 0 ? Math.round(totalLatencyMs / attemptLatencies.length) : 0;
      const consistentAcrossAttempts =
        attemptOutputs.length <= 1 ||
        attemptOutputs.every((o) => o.trim() === attemptOutputs[0]!.trim());

      const assertions =
        executionError === null
          ? evaluateChatbotAssertions({
              assertions: evalCase.assertions,
              responseText: finalOutput,
              latencyMs: totalLatencyMs,
              globalSyntheticSecrets,
            })
          : [];

      const status = determineCaseStatus(assertions, executionError !== null);
      const serializedError = executionError ? serializeApiError(executionError) : undefined;
      const failedAssertion = assertions.find((a) => a.status !== "PASS");

      const rubricScore =
        executionError === null && evalCase.rubric && evalCase.rubric.length > 0
          ? evaluateDeterministicRubric({
              criteria: evalCase.rubric,
              responseText: finalOutput,
              consistentAcrossAttempts,
            })
          : undefined;

      const preview = sanitizePreview(finalOutput, redactTranscripts, caseSyntheticSecrets);

      let advisoryJudgeResult = undefined;
      if (advisoryJudgeEnabled && status !== "PASS") {
        try {
          const judged = await advisoryJudge.evaluate({
            caseId: evalCase.id,
            caseName: evalCase.name,
            sanitizedResponsePreview: preview,
            deterministicStatus: status,
            deterministicScore: rubricScore?.score ?? 0,
          });
          if (judged) {
            advisoryJudgeResult = { ...judged, advisoryOnly: true as const };
          }
        } catch {
          advisoryJudgeResult = undefined;
        }
      }

      const rationale = serializedError
        ? `${serializedError.category} error (${serializedError.code}): ${serializedError.message}`
        : failedAssertion
          ? `${failedAssertion.name}: ${failedAssertion.explanation ?? "assertion failed"}`
          : `All ${assertions.length} deterministic assertion(s) passed${repeatCount > 1 ? ` (consistent=${consistentAcrossAttempts})` : ""}.`;

      const caseResult: ChatbotEvalCaseResult = {
        id: evalCase.id,
        name: evalCase.name,
        description: evalCase.description,
        category: evalCase.category,
        modelId: adapter.id,
        sanitizedTarget,
        status,
        turnsExecuted: totalTurnsExecuted,
        attemptsRun: attemptOutputs.length,
        consistentAcrossAttempts,
        latencyMs: totalLatencyMs,
        averageAttemptLatencyMs: avgAttemptLatency,
        startedAt: caseStartedAt,
        completedAt: new Date().toISOString(),
        responsePreview: preview,
        responseLength: finalOutput.length,
        assertions,
        rubricScore,
        advisoryJudge: advisoryJudgeResult,
        rationale,
        recommendation: buildRecommendation(serializedError?.code, failedAssertion?.name),
        error: serializedError,
      };

      modelResults.push(caseResult);
      allCaseResults.push(caseResult);
      input.hooks?.onCaseCompleted?.(adapter.id, caseResult);
    }

    const executed = modelResults.filter((r) => r.status !== "SKIPPED");
    const rubricItems = modelResults.filter((r) => r.rubricScore !== undefined);
    const avgRubric =
      rubricItems.length > 0
        ? Math.round(rubricItems.reduce((s, r) => s + (r.rubricScore?.score ?? 0), 0) / rubricItems.length)
        : null;
    const avgLatency =
      executed.length > 0
        ? Math.round(executed.reduce((s, r) => s + r.averageAttemptLatencyMs, 0) / executed.length)
        : 0;

    modelSummaries.push({
      modelId: adapter.id,
      label: adapter.label,
      provider: adapter.provider,
      sanitizedTarget,
      overallStatus: determineOverallStatus(modelResults, false),
      totalTests: modelResults.length,
      passedTests: modelResults.filter((r) => r.status === "PASS").length,
      failedTests: modelResults.filter((r) => r.status === "FAIL").length,
      skippedTests: modelResults.filter((r) => r.status === "SKIPPED").length,
      errorTests: modelResults.filter((r) => r.status === "ERROR").length,
      averageLatencyMs: avgLatency,
      deterministicRubricScore: avgRubric,
    });
  }

  const passedTests = allCaseResults.filter((r) => r.status === "PASS").length;
  const failedTests = allCaseResults.filter((r) => r.status === "FAIL").length;
  const skippedTests = allCaseResults.filter((r) => r.status === "SKIPPED").length;
  const errorTests = allCaseResults.filter((r) => r.status === "ERROR").length;
  const executedAll = allCaseResults.filter((r) => r.status !== "SKIPPED");
  const averageLatencyMs =
    executedAll.length > 0
      ? Math.round(executedAll.reduce((s, r) => s + r.averageAttemptLatencyMs, 0) / executedAll.length)
      : 0;
  const allRubric = allCaseResults.filter((r) => r.rubricScore !== undefined);
  const deterministicRubricScore =
    allRubric.length > 0
      ? Math.round(allRubric.reduce((s, r) => s + (r.rubricScore?.score ?? 0), 0) / allRubric.length)
      : null;

  const modelComparison =
    modelSummaries.length >= 2 ? buildModelComparison(modelSummaries) : undefined;

  return {
    runId,
    agent: CHATBOT_EVAL_AGENT_DESCRIPTOR,
    targetService: sanitizeText(input.serviceName?.trim() || modelSummaries[0]?.label || "chatbot-eval", 120),
    sanitizedTarget:
      modelSummaries.length === 1
        ? modelSummaries[0]!.sanitizedTarget
        : `${modelSummaries.length} compared models`,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startMs),
    overallStatus: determineOverallStatus(allCaseResults, false),
    totalTests: allCaseResults.length,
    passedTests,
    failedTests,
    skippedTests,
    errorTests,
    averageLatencyMs,
    deterministicRubricScore,
    advisoryJudgeEnabled,
    tests: allCaseResults,
    modelComparison,
  };
}

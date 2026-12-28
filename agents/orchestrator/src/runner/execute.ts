/**
 * Master Orchestrator execution engine (Agent 10).
 * Coordinates Agents 1–7 -> Agent 8 (QA) -> Agent 9 (Reporting) with strict state transitions,
 * idempotency, bounded concurrency, bounded retries, timeouts, cancellation, and fault isolation.
 */

import { randomUUID } from "node:crypto";
import { sanitizeText } from "../../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../../api-testing/src/index.js";
import type { BugFindingInput, BugVerificationResult } from "../../../bug-verification/src/types.js";
import type { AgentRunInputSummary, ReportFindingRecord, ReportResult } from "../../../reporting/src/types.js";
import { AgentRegistry, createDefaultPlatformRegistry } from "../registry.js";
import { extractFindingsFromAgentOutput } from "../extract.js";
import { WorkflowStateMachine } from "../state-machine.js";
import { InMemoryRunStore } from "../store.js";
import type {
  AgentDescriptor,
  AgentExecutionRecord,
  ApiOverallStatus,
  OrchestratorInput,
  OrchestratorResult,
  RegistryAgentEntry,
  RunPersistenceStore,
} from "../types.js";

export const ORCHESTRATOR_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-10-orchestrator",
  name: "Master Orchestrator Agent",
  version: "0.1.0",
  slot: 10,
  description:
    "Coordinates Agents 1–9 with central registry discovery, strict state transitions, idempotency, bounded concurrency, retries, timeouts, cancellation, QA verification, and final reporting.",
  capabilities: [
    "central-agent-registry",
    "workflow-state-machine",
    "bounded-parallel-execution",
    "bounded-safe-retries",
    "idempotency-deduplication",
    "abort-cancellation",
    "agent-8-verification-pipeline",
    "agent-9-reporting-pipeline",
  ],
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new ApiAgentError("AGENT_TIMEOUT", "execution", `${label} exceeded timeout of ${timeoutMs}ms.`)
      );
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function classifyAgentOutputStatus(output: unknown): AgentRunInputSummary["status"] {
  if (!output || typeof output !== "object") return "ERROR";
  const obj = output as Record<string, unknown>;
  const status = obj.overallStatus;
  if (status === "PASS" && obj.runError) {
    // Never treat conflicting output (PASS + runError) as a successful execution.
    return "ERROR";
  }
  if (status === "PASS" || status === "FAIL" || status === "ERROR" || status === "SKIPPED") {
    return status;
  }
  return "ERROR";
}

function buildSummaryFromOutput(status: AgentRunInputSummary["status"], output: unknown): string {
  if (!output || typeof output !== "object") return `Invalid output (status=${status})`;
  const obj = output as Record<string, unknown>;
  const err = obj.runError as { message?: string } | undefined;
  if (err?.message) return sanitizeText(err.message, 200);
  if (obj.overallStatus === "PASS" && obj.runError) return "Invalid conflicting output: overallStatus=PASS with runError present";
  return `Completed with overallStatus=${status}`;
}

/**
 * Computes execution batches (topological layers) over `tasks` respecting `entry.dependencies`
 * when dependent agents appear in the same run. Throws on dependency cycles.
 */
function buildDependencyLayers(
  tasks: OrchestratorInput["tasks"],
  registry: AgentRegistry
): Array<Array<{ idx: number; task: OrchestratorInput["tasks"][number] }>> {
  const presentIds = new Set(tasks.map((t) => t.agentId));
  const pending = tasks.map((task, idx) => ({ idx, task }));
  const completedIds = new Set<string>();
  const layers: Array<Array<{ idx: number; task: OrchestratorInput["tasks"][number] }>> = [];

  while (pending.length > 0) {
    const ready: typeof pending = [];
    const remaining: typeof pending = [];
    for (const item of pending) {
      const entry = registry.get(item.task.agentId);
      const deps = (entry?.dependencies ?? []).filter((d) => presentIds.has(d) && d !== item.task.agentId);
      if (deps.every((d) => completedIds.has(d))) ready.push(item);
      else remaining.push(item);
    }
    if (ready.length === 0) {
      throw new ApiAgentError(
        "DEPENDENCY_CYCLE",
        "validation",
        `Circular dependency detected among tasks: ${remaining.map((r) => r.task.agentId).join(", ")}`
      );
    }
    layers.push(ready);
    for (const r of ready) completedIds.add(r.task.agentId);
    pending.length = 0;
    pending.push(...remaining);
  }
  return layers;
}

async function runWithRetry(params: {
  entry: RegistryAgentEntry;
  input: unknown;
  timeoutMs: number;
  maxRetries: number;
  signal?: AbortSignal;
}): Promise<AgentExecutionRecord> {
  const { entry, input, timeoutMs, maxRetries, signal } = params;
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const allowedRetries = entry.retrySafe ? Math.min(Math.max(maxRetries, 0), 2) : 0;

  let attempts = 0;
  let lastError: unknown;

  while (attempts <= allowedRetries) {
    if (signal?.aborted) {
      return {
        agentId: entry.descriptor.id,
        agentName: entry.descriptor.name,
        slot: entry.descriptor.slot,
        status: "SKIPPED",
        attempts,
        startedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        summary: "Cancelled by AbortSignal before execution.",
      };
    }

    attempts += 1;
    try {
      const output = await withTimeout(entry.invoke(input), timeoutMs, entry.descriptor.id);
      const status = classifyAgentOutputStatus(output);
      if (status === "ERROR" && attempts <= allowedRetries) {
        lastError = new Error(buildSummaryFromOutput(status, output));
        continue;
      }
      return {
        agentId: entry.descriptor.id,
        agentName: entry.descriptor.name,
        slot: entry.descriptor.slot,
        status,
        attempts,
        startedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        summary: buildSummaryFromOutput(status, output),
        output,
      };
    } catch (err) {
      lastError = err;
      if (attempts > allowedRetries) break;
    }
  }

  const serialized = serializeApiError(lastError);
  return {
    agentId: entry.descriptor.id,
    agentName: entry.descriptor.name,
    slot: entry.descriptor.slot,
    status: "ERROR",
    attempts,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    summary: serialized.message,
    error: serialized,
  };
}

export interface OrchestratorDependencies {
  registry?: AgentRegistry;
  store?: RunPersistenceStore;
}

export async function runMasterOrchestration(
  input: OrchestratorInput,
  deps?: OrchestratorDependencies
): Promise<OrchestratorResult> {
  const registry = deps?.registry ?? createDefaultPlatformRegistry();
  const store = deps?.store ?? new InMemoryRunStore();
  const runId = input.runId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const fsm = new WorkflowStateMachine();
  const warnings: string[] = [];
  const notify = (msg: string): void => {
    input.options?.onProgress?.(fsm.state, msg);
  };

  // Idempotency check
  if (input.options?.idempotencyKey) {
    const existing = await store.getByIdempotencyKey(input.options.idempotencyKey);
    if (existing) {
      return { ...existing, deduplicatedFromRunId: existing.runId };
    }
  }

  const failEarly = async (err: unknown): Promise<OrchestratorResult> => {
    if (fsm.state !== "failed" && fsm.state !== "cancelled") {
      fsm.transition("failed", err instanceof Error ? err.message : String(err));
    }
    const result: OrchestratorResult = {
      runId,
      projectId: input.projectId ?? "unknown",
      agent: ORCHESTRATOR_AGENT_DESCRIPTOR,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      workflowState: fsm.state,
      overallStatus: "ERROR",
      transitions: fsm.history,
      registeredAgentIds: registry.ids(),
      agentExecutions: [],
      collectedFindings: [],
      warnings,
      explicitLimitations: [
        "Default store is InMemoryRunStore; configure SupabaseRunStore with live SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for durable persistence.",
      ],
      runError: serializeApiError(err),
    };
    try {
      await store.saveRun(result, input.options?.idempotencyKey);
    } catch {
      warnings.push("Failed to persist failed run record to store.");
    }
    return result;
  };

  if (input.options?.signal?.aborted) {
    fsm.transition("cancelled", "Aborted prior to validation");
    const cancelled: OrchestratorResult = {
      runId,
      projectId: input.projectId ?? "unknown",
      agent: ORCHESTRATOR_AGENT_DESCRIPTOR,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      workflowState: fsm.state,
      overallStatus: "SKIPPED",
      transitions: fsm.history,
      registeredAgentIds: registry.ids(),
      agentExecutions: [],
      collectedFindings: [],
      warnings: ["Run cancelled before execution."],
      explicitLimitations: ["No agents were executed."],
    };
    await store.saveRun(cancelled, input.options?.idempotencyKey).catch(() => undefined);
    return cancelled;
  }

  fsm.transition("validating", "Validating authorization and requested agents");
  notify("Validating request");

  if (!input.projectId?.trim()) {
    return failEarly(new ApiAgentError("INVALID_CONFIG", "validation", "projectId is required."));
  }
  if (!input.authorization || input.authorization.confirmed !== true) {
    return failEarly(
      new ApiAgentError(
        "AUTHORIZATION_REQUIRED",
        "security",
        "Explicit target authorization (authorization.confirmed = true) is required."
      )
    );
  }
  if (!Array.isArray(input.tasks)) {
    return failEarly(new ApiAgentError("INVALID_CONFIG", "validation", "tasks must be an array."));
  }

  // Validate all requested agents exist, are available, and have valid registered dependencies
  for (const task of input.tasks) {
    const entry = registry.get(task.agentId);
    if (!entry) {
      return failEarly(
        new ApiAgentError("UNKNOWN_AGENT", "validation", `Agent "${sanitizeText(task.agentId, 60)}" is not registered.`)
      );
    }
    if (!entry.available) {
      return failEarly(
        new ApiAgentError("AGENT_UNAVAILABLE", "execution", `Agent "${entry.descriptor.id}" is marked unavailable.`)
      );
    }
    for (const depId of entry.dependencies) {
      if (!registry.get(depId)) {
        return failEarly(
          new ApiAgentError(
            "MISSING_DEPENDENCY",
            "validation",
            `Agent "${entry.descriptor.id}" declares missing dependency "${sanitizeText(depId, 60)}".`
          )
        );
      }
    }
  }

  let layers: ReturnType<typeof buildDependencyLayers>;
  try {
    layers = buildDependencyLayers(input.tasks, registry);
  } catch (err) {
    return failEarly(err);
  }

  const defaultTimeout = Math.min(Math.max(input.limits?.agentTimeoutMs ?? 30_000, 100), 120_000);
  const defaultRetries = Math.min(Math.max(input.limits?.maxRetriesPerAgent ?? 1, 0), 2);
  const concurrency = Math.min(Math.max(input.limits?.maxConcurrency ?? 2, 1), 4);

  fsm.transition("running", `Executing ${input.tasks.length} testing agent(s) across ${layers.length} dependency layer(s)`);
  notify(`Running ${input.tasks.length} agent(s)`);

  // Bounded worker pool execution respecting topological dependency layers
  const agentExecutions: AgentExecutionRecord[] = new Array(input.tasks.length);
  for (const layer of layers) {
    if (input.options?.signal?.aborted) break;
    let cursor = 0;
    const runWorker = async (): Promise<void> => {
      while (cursor < layer.length) {
        const item = layer[cursor++]!;
        const entry = registry.get(item.task.agentId)!;
        agentExecutions[item.idx] = await runWithRetry({
          entry,
          input: item.task.input,
          timeoutMs: item.task.timeoutMs ?? defaultTimeout,
          maxRetries: item.task.maxRetries ?? defaultRetries,
          signal: input.options?.signal,
        });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(1, layer.length)) }, () => runWorker())
    );
  }
  const executedRecords = agentExecutions.filter((e): e is AgentExecutionRecord => Boolean(e));

  // Check if cancelled mid-run
  if (input.options?.signal?.aborted) {
    fsm.transition("cancelled", "Cancelled during agent execution");
    const cancelledRes: OrchestratorResult = {
      runId,
      projectId: input.projectId,
      agent: ORCHESTRATOR_AGENT_DESCRIPTOR,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      workflowState: fsm.state,
      overallStatus: "SKIPPED",
      transitions: fsm.history,
      registeredAgentIds: registry.ids(),
      agentExecutions: executedRecords,
      collectedFindings: [],
      warnings: ["Run cancelled; partial agent records preserved."],
      explicitLimitations: ["Verification and reporting skipped due to cancellation."],
    };
    await store.saveRun(cancelledRes, input.options?.idempotencyKey).catch(() => undefined);
    return cancelledRes;
  }

  // Extract findings from all testing agents
  const bugInputs: BugFindingInput[] = [...(input.extraFindings ?? [])];
  const collectedFindings: ReportFindingRecord[] = [];
  for (const exec of executedRecords) {
    if (exec.output) {
      const extracted = extractFindingsFromAgentOutput(exec.agentId, exec.output);
      bugInputs.push(...extracted.bugInputs);
      collectedFindings.push(...extracted.reportRecords);
    }
  }
  for (const extra of input.extraFindings ?? []) {
    collectedFindings.push({
      id: extra.id,
      sourceAgent: extra.sourceAgent,
      title: extra.title,
      severity: extra.severity,
      confidence: extra.confidence ?? "medium",
      target: extra.target,
      actual: extra.actual,
    });
  }

  const anyAgentErrored = agentExecutions.some((e) => e.status === "ERROR");
  const anyAgentFailed = agentExecutions.some((e) => e.status === "FAIL");
  if (anyAgentErrored && agentExecutions.some((e) => e.status === "PASS" || e.status === "FAIL")) {
    fsm.transition("partially_completed", "Some agents errored while others returned results");
    warnings.push("One or more agents errored; partial results preserved.");
  }

  // Agent 8 — Bug Verification & QA
  let verificationResult: BugVerificationResult | undefined;
  const qaEntry = registry.get("agent-08-bug-verification");
  if (input.options?.runVerification !== false && bugInputs.length > 0 && qaEntry?.available) {
    fsm.transition("verifying_findings", `Verifying ${bugInputs.length} finding(s) via Agent 8`);
    notify("Verifying findings with Agent 8");
    const qaExec = await runWithRetry({
      entry: qaEntry,
      input: {
        projectId: input.projectId,
        authorization: input.authorization,
        findings: bugInputs,
        options: {
          allowLoopbackForLocalTesting: input.options?.allowLoopbackForLocalTesting,
          skipDnsLookup: input.options?.skipDnsLookup,
        },
      },
      timeoutMs: defaultTimeout,
      maxRetries: 0,
      signal: input.options?.signal,
    });
    agentExecutions.push(qaExec);
    if (qaExec.status !== "ERROR" && qaExec.output) {
      verificationResult = qaExec.output as BugVerificationResult;
    } else {
      warnings.push("Agent 8 verification failed; verification outcomes were NOT fabricated.");
    }
  }

  // Agent 9 — Reporting & Recommendations
  let reportResult: ReportResult | undefined;
  const reportEntry = registry.get("agent-09-reporting");
  if (input.options?.runReporting !== false && reportEntry?.available) {
    fsm.transition("generating_report", "Generating report via Agent 9");
    notify("Generating report with Agent 9");
    const agentRuns: AgentRunInputSummary[] = agentExecutions.map((e) => ({
      agentId: e.agentId,
      agentName: e.agentName,
      slot: e.slot,
      status: e.status,
      durationMs: e.durationMs,
      summary: e.summary,
      errorSummary: e.error?.message,
    }));
    const repExec = await runWithRetry({
      entry: reportEntry,
      input: {
        projectId: input.projectId,
        testRunId: runId,
        authorization: input.authorization,
        agentRuns,
        findings: collectedFindings,
        verificationResult,
      },
      timeoutMs: defaultTimeout,
      maxRetries: 0,
      signal: input.options?.signal,
    });
    agentExecutions.push(repExec);
    if (repExec.status !== "ERROR" && repExec.output) {
      reportResult = repExec.output as ReportResult;
    } else {
      warnings.push("Agent 9 report generation failed; final report was NOT marked generated.");
    }
  }

  // Final truthful state
  const finalHasError = agentExecutions.some((e) => e.status === "ERROR");
  const finalAllErrored = agentExecutions.length > 0 && agentExecutions.every((e) => e.status === "ERROR");
  let overallStatus: ApiOverallStatus = "PASS";
  if (finalAllErrored) {
    fsm.transition("failed", "All executed agents errored");
    overallStatus = "ERROR";
  } else if (finalHasError || warnings.length > 0 || anyAgentFailed) {
    fsm.transition("completed_with_warnings", "Completed with failures, errors, or warnings");
    overallStatus = anyAgentFailed ? "FAIL" : finalHasError ? "ERROR" : "PASS";
  } else {
    fsm.transition("completed", "All requested stages succeeded");
    overallStatus = "PASS";
  }

  const result: OrchestratorResult = {
    runId,
    projectId: input.projectId,
    agent: ORCHESTRATOR_AGENT_DESCRIPTOR,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    workflowState: fsm.state,
    overallStatus,
    transitions: fsm.history,
    registeredAgentIds: registry.ids(),
    agentExecutions,
    collectedFindings,
    verificationResult,
    reportResult,
    warnings,
    explicitLimitations: [
      "Default persistence is InMemoryRunStore; live Supabase durability requires configured SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
      "Web control plane & dashboard live in platform/server/; Agent 10 itself exposes programmatic and CLI entrypoints.",
      "Does not automatically apply Agent 7 code-fix suggestions.",
    ],
  };

  try {
    await store.saveRun(result, input.options?.idempotencyKey);
  } catch {
    result.warnings.push("Failed to persist final run record to store.");
  }

  return result;
}

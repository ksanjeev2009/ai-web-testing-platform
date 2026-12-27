/**
 * In-memory persistence adapter for local/test execution.
 * Production Supabase / job-queue persistence requires external schema & worker setup.
 */

import type { OrchestratorResult, RunPersistenceStore } from "./types.js";

export class InMemoryRunStore implements RunPersistenceStore {
  private readonly runs = new Map<string, OrchestratorResult>();
  private readonly idempotencyIndex = new Map<string, string>();

  async getByIdempotencyKey(key: string): Promise<OrchestratorResult | undefined> {
    const runId = this.idempotencyIndex.get(key);
    return runId ? this.runs.get(runId) : undefined;
  }

  async saveRun(result: OrchestratorResult, idempotencyKey?: string): Promise<void> {
    this.runs.set(result.runId, result);
    if (idempotencyKey) {
      this.idempotencyIndex.set(idempotencyKey, result.runId);
    }
  }

  async getRun(runId: string): Promise<OrchestratorResult | undefined> {
    return this.runs.get(runId);
  }
}

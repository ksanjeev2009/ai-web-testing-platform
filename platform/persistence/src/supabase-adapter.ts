/**
 * Supabase REST implementation of Agent 10's `RunPersistenceStore`.
 * SERVER-SIDE ONLY: uses SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (never exposed to browser).
 * Fails explicitly when unconfigured — never pretends writes succeeded!
 */

import type { OrchestratorResult, RunPersistenceStore } from "../../../agents/orchestrator/src/index.js";

export interface SupabaseStoreConfig {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  tenantId: string;
  fetchImpl?: typeof fetch;
}

export class SupabaseRunStore implements RunPersistenceStore {
  private readonly url: string;
  private readonly key: string;
  private readonly tenantId: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: SupabaseStoreConfig) {
    this.url = (config.supabaseUrl ?? process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
    this.key = config.serviceRoleKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
    this.tenantId = config.tenantId;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private assertConfigured(): void {
    if (!this.url || !this.key) {
      throw new Error(
        "SUPABASE_NOT_CONFIGURED: Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY server-side before using SupabaseRunStore."
      );
    }
  }

  private headers(): Record<string, string> {
    return {
      apikey: this.key,
      Authorization: `Bearer ${this.key}`,
      "Content-Type": "application/json",
    };
  }

  async getByIdempotencyKey(key: string): Promise<OrchestratorResult | undefined> {
    this.assertConfigured();
    const u = `${this.url}/rest/v1/test_runs?idempotency_key=eq.${encodeURIComponent(key)}&tenant_id=eq.${encodeURIComponent(this.tenantId)}&select=result_json&limit=1`;
    const res = await this.fetchImpl(u, { headers: this.headers() });
    if (!res.ok) throw new Error(`Supabase query failed (HTTP ${res.status}).`);
    const rows = (await res.json()) as Array<{ result_json: OrchestratorResult }>;
    return rows[0]?.result_json;
  }

  async saveRun(result: OrchestratorResult, idempotencyKey?: string): Promise<void> {
    this.assertConfigured();
    const res = await this.fetchImpl(`${this.url}/rest/v1/test_runs`, {
      method: "POST",
      headers: { ...this.headers(), Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({
        run_id: result.runId,
        tenant_id: this.tenantId,
        project_id: result.projectId,
        idempotency_key: idempotencyKey ?? null,
        workflow_state: result.workflowState,
        overall_status: result.overallStatus,
        result_json: result,
        started_at: result.startedAt,
        completed_at: result.completedAt,
      }),
    });
    if (!res.ok) throw new Error(`Supabase saveRun failed (HTTP ${res.status}).`);
  }

  async getRun(runId: string): Promise<OrchestratorResult | undefined> {
    this.assertConfigured();
    const u = `${this.url}/rest/v1/test_runs?run_id=eq.${encodeURIComponent(runId)}&tenant_id=eq.${encodeURIComponent(this.tenantId)}&select=result_json&limit=1`;
    const res = await this.fetchImpl(u, { headers: this.headers() });
    if (!res.ok) throw new Error(`Supabase getRun failed (HTTP ${res.status}).`);
    const rows = (await res.json()) as Array<{ result_json: OrchestratorResult }>;
    return rows[0]?.result_json;
  }
}

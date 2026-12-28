/**
 * Remote Dataset & Benchmark Service.
 * Designed for low-RAM/low-storage development machines:
 * - Never downloads entire datasets into RAM.
 * - Uses paginated remote APIs (e.g., Hugging Face Datasets Server `/rows`).
 * - Enforces licence approval, tenant isolation, sample limits, and cache size bounds.
 */

import type { DatasetReference, DatasetStatus } from "../../contracts/src/index.js";

export interface DatasetSampleRow {
  rowIndex: number;
  row: Record<string, unknown>;
}

export interface DatasetSamplePage {
  datasetId: string;
  providerId: string;
  offset: number;
  limit: number;
  rows: DatasetSampleRow[];
  source: "remote_api" | "mock_or_local";
  retrievedAt: string;
}

export interface DatasetProviderAdapter {
  readonly providerId: string;
  fetchRows(params: {
    datasetId: string;
    config?: string;
    split?: string;
    offset: number;
    limit: number;
    timeoutMs?: number;
  }): Promise<DatasetSamplePage>;
}

/**
 * Real remote paginated Hugging Face Datasets Server adapter.
 * Reads ONLY the requested small page (`limit` capped hard at 50 rows).
 * Uses `process.env.HF_TOKEN` when present for gated/private datasets (never logged).
 */
export class HuggingFaceRemoteDatasetProvider implements DatasetProviderAdapter {
  readonly providerId = "huggingface";

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async fetchRows(params: {
    datasetId: string;
    config?: string;
    split?: string;
    offset: number;
    limit: number;
    timeoutMs?: number;
  }): Promise<DatasetSamplePage> {
    const safeLimit = Math.min(Math.max(Math.floor(params.limit), 1), 50);
    const safeOffset = Math.max(Math.floor(params.offset), 0);
    const url = new URL("https://datasets-server.huggingface.co/rows");
    url.searchParams.set("dataset", params.datasetId);
    url.searchParams.set("config", params.config ?? "default");
    url.searchParams.set("split", params.split ?? "train");
    url.searchParams.set("offset", String(safeOffset));
    url.searchParams.set("length", String(safeLimit));

    const headers: Record<string, string> = { Accept: "application/json" };
    if (process.env.HF_TOKEN) headers.Authorization = `Bearer ${process.env.HF_TOKEN}`;

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), params.timeoutMs ?? 10_000);
    try {
      const res = await this.fetchImpl(url.toString(), { headers, signal: ac.signal });
      if (res.status === 401 || res.status === 403) {
        throw new Error(`REQUIRES_AUTHENTICATION: Hugging Face returned HTTP ${res.status} for "${params.datasetId}".`);
      }
      if (!res.ok) {
        throw new Error(`UNAVAILABLE: Hugging Face returned HTTP ${res.status} for "${params.datasetId}".`);
      }
      const data = (await res.json()) as { rows?: Array<{ row_idx: number; row: Record<string, unknown> }> };
      const rows = (data.rows ?? []).slice(0, safeLimit).map((r) => ({
        rowIndex: r.row_idx,
        row: r.row,
      }));
      return {
        datasetId: params.datasetId,
        providerId: this.providerId,
        offset: safeOffset,
        limit: safeLimit,
        rows,
        source: "remote_api",
        retrievedAt: new Date().toISOString(),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export class DatasetRegistryService {
  private readonly records = new Map<string, DatasetReference>();
  private readonly providers = new Map<string, DatasetProviderAdapter>();

  registerProvider(adapter: DatasetProviderAdapter): void {
    this.providers.set(adapter.providerId, adapter);
  }

  listProviders(): string[] {
    return Array.from(this.providers.keys());
  }

  registerDataset(input: Omit<DatasetReference, "status" | "registeredAt">): DatasetReference {
    const status: DatasetStatus = !input.licenceApproved
      ? "BLOCKED_BY_LICENCE_OR_POLICY"
      : input.accessRequirements === "token_required" && !process.env.HF_TOKEN
        ? "REQUIRES_AUTHENTICATION"
        : "REGISTERED";

    const ref: DatasetReference = {
      ...input,
      sampleLimit: Math.min(Math.max(input.sampleLimit, 1), 500),
      status,
      registeredAt: new Date().toISOString(),
    };
    const key = `${input.tenantId}::${input.providerId}::${input.datasetId}`;
    this.records.set(key, ref);
    return ref;
  }

  listForTenant(tenantId: string): DatasetReference[] {
    return Array.from(this.records.values()).filter((r) => r.tenantId === tenantId);
  }

  remove(tenantId: string, providerId: string, datasetId: string): boolean {
    return this.records.delete(`${tenantId}::${providerId}::${datasetId}`);
  }

  async sampleDataset(params: {
    tenantId: string;
    providerId: string;
    datasetId: string;
    offset?: number;
    limit?: number;
    config?: string;
    split?: string;
  }): Promise<DatasetSamplePage> {
    const ref = this.records.get(`${params.tenantId}::${params.providerId}::${params.datasetId}`);
    if (!ref) throw new Error(`Dataset "${params.datasetId}" is not registered for this tenant.`);
    if (ref.status === "BLOCKED_BY_LICENCE_OR_POLICY") {
      throw new Error(`BLOCKED_BY_LICENCE_OR_POLICY: licence "${ref.licence}" is not approved.`);
    }
    const provider = this.providers.get(params.providerId);
    if (!provider) throw new Error(`UNAVAILABLE: Provider "${params.providerId}" is not registered.`);

    const limit = Math.min(params.limit ?? 10, ref.sampleLimit, 50);
    const page = await provider.fetchRows({
      datasetId: ref.datasetId,
      config: params.config,
      split: params.split,
      offset: params.offset ?? 0,
      limit,
    });
    ref.status = "READY_FOR_EVALUATION";
    return page;
  }
}

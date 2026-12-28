/**
 * Tenant-scoped Evidence Artifact & Retention Store.
 * Stores artifact metadata + SHA-256 integrity hash + TTL expiry (never stores base64 images in DB rows).
 */

import { createHash, randomUUID } from "node:crypto";
import type { EvidenceArtifact } from "../../contracts/src/index.js";

export interface RegisterArtifactInput {
  tenantId: string;
  projectId: string;
  runId: string;
  agentId: string;
  kind: EvidenceArtifact["kind"];
  mimeType: string;
  content: Uint8Array | string;
  storageKey: string;
  ttlHours?: number;
}

export class EvidenceArtifactStore {
  private readonly artifacts = new Map<string, EvidenceArtifact>();
  private readonly contents = new Map<string, Buffer>();
  private readonly maxBytesPerArtifact: number;

  constructor(options?: { maxBytesPerArtifact?: number }) {
    this.maxBytesPerArtifact = options?.maxBytesPerArtifact ?? 5 * 1024 * 1024;
  }

  register(input: RegisterArtifactInput): EvidenceArtifact {
    const buf = typeof input.content === "string" ? Buffer.from(input.content, "utf8") : Buffer.from(input.content);
    if (buf.byteLength > this.maxBytesPerArtifact) {
      throw new Error(`Artifact exceeds max allowed size (${this.maxBytesPerArtifact} bytes).`);
    }
    const sha256 = createHash("sha256").update(buf).digest("hex");
    const createdAt = new Date();
    const ttlHours = Math.min(Math.max(input.ttlHours ?? 24 * 7, 1), 24 * 90);
    const expiresAt = new Date(createdAt.getTime() + ttlHours * 3600_000);

    const record: EvidenceArtifact = {
      id: randomUUID(),
      tenantId: input.tenantId,
      projectId: input.projectId,
      runId: input.runId,
      agentId: input.agentId,
      kind: input.kind,
      mimeType: input.mimeType,
      sizeBytes: buf.byteLength,
      sha256,
      storageKey: input.storageKey,
      expiresAt: expiresAt.toISOString(),
      createdAt: createdAt.toISOString(),
    };
    this.artifacts.set(record.id, record);
    this.contents.set(record.id, buf);
    return record;
  }

  getForTenant(id: string, tenantId: string, nowMs = Date.now()): EvidenceArtifact | undefined {
    const rec = this.artifacts.get(id);
    if (!rec) return undefined;
    if (rec.tenantId !== tenantId) return undefined; // Strict cross-tenant isolation
    if (Date.parse(rec.expiresAt) <= nowMs) return undefined;
    return rec;
  }

  getContentForTenant(id: string, tenantId: string, nowMs = Date.now()): { artifact: EvidenceArtifact; content: Buffer } | undefined {
    const artifact = this.getForTenant(id, tenantId, nowMs);
    if (!artifact) return undefined;
    const content = this.contents.get(id);
    if (!content) return undefined;
    return { artifact, content };
  }

  listForRun(runId: string, tenantId: string, nowMs = Date.now()): EvidenceArtifact[] {
    return Array.from(this.artifacts.values()).filter(
      (a) => a.runId === runId && a.tenantId === tenantId && Date.parse(a.expiresAt) > nowMs
    );
  }

  purgeExpired(nowMs = Date.now()): number {
    let removed = 0;
    for (const [id, rec] of this.artifacts.entries()) {
      if (Date.parse(rec.expiresAt) <= nowMs) {
        this.artifacts.delete(id);
        this.contents.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}

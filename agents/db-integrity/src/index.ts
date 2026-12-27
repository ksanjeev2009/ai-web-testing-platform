/**
 * Database Integrity and Migration Testing Agent.
 * Validates migration ordering/duplicates, schema constraints, and referential integrity
 * against declarative snapshots (NEVER touches production databases!).
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface MigrationDescriptor {
  version: string;
  filename: string;
  hasRollback: boolean;
}

export interface TableIntegritySnapshot {
  table: string;
  requiredColumns: string[];
  uniqueColumn?: string;
  rows: Array<Record<string, unknown>>;
  foreignKeys?: Array<{ column: string; referencesTable: string; referencesColumn: string }>;
}

export interface DbIntegrityInput {
  authorization: TargetAuthorization;
  migrations?: MigrationDescriptor[];
  tables?: TableIntegritySnapshot[];
}

export interface DbIntegrityResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  issues: string[];
  warnings: string[];
  runError?: ApiSerializedError;
}

export const DB_INTEGRITY_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-db-integrity",
  name: "Database Integrity and Migration Testing Agent",
  version: "0.1.0",
  slot: 30,
  description: "Validates migration ordering, rollback metadata, required/unique constraints, and foreign-key referential integrity.",
  capabilities: ["migration-ordering-check", "unique-null-constraint-check", "foreign-key-integrity"],
};

export class DbIntegrityAgent implements SpecialistAgent<DbIntegrityInput, DbIntegrityResult> {
  readonly descriptor = DB_INTEGRITY_DESCRIPTOR;

  async run(input: DbIntegrityInput): Promise<DbIntegrityResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        issues: [],
        warnings: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const issues: string[] = [];
    const warnings: string[] = [];

    if (input.migrations) {
      const seenVersions = new Set<string>();
      for (const m of input.migrations) {
        if (seenVersions.has(m.version)) issues.push(`Duplicate migration version "${m.version}" (${m.filename}).`);
        seenVersions.add(m.version);
        if (!m.hasRollback) warnings.push(`Migration "${m.filename}" has no documented rollback strategy.`);
      }
      const versions = input.migrations.map((m) => m.version);
      const sorted = [...versions].sort();
      if (versions.join(",") !== sorted.join(",")) {
        issues.push("Migration list is out of ascending version order.");
      }
    }

    const byTable = new Map((input.tables ?? []).map((t) => [t.table, t]));
    for (const tbl of input.tables ?? []) {
      const seenUnique = new Set<unknown>();
      for (let i = 0; i < tbl.rows.length; i++) {
        const row = tbl.rows[i]!;
        for (const col of tbl.requiredColumns) {
          if (row[col] === undefined || row[col] === null) {
            issues.push(`${tbl.table}[${i}].${col}: NOT NULL / required violation.`);
          }
        }
        if (tbl.uniqueColumn) {
          const val = row[tbl.uniqueColumn];
          if (seenUnique.has(val)) issues.push(`${tbl.table}[${i}].${tbl.uniqueColumn}: UNIQUE violation.`);
          seenUnique.add(val);
        }
        for (const fk of tbl.foreignKeys ?? []) {
          const targetTbl = byTable.get(fk.referencesTable);
          if (!targetTbl) continue;
          const val = row[fk.column];
          if (val !== null && val !== undefined && !targetTbl.rows.some((r) => r[fk.referencesColumn] === val)) {
            issues.push(`${tbl.table}[${i}].${fk.column}: orphan foreign key reference to ${fk.referencesTable}.${fk.referencesColumn}.`);
          }
        }
      }
    }

    return {
      agent: this.descriptor,
      overallStatus: issues.length > 0 ? "FAIL" : "PASS",
      issues,
      warnings,
    };
  }
}

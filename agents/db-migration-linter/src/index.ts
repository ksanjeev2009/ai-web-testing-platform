/**
 * Agent 23 — AI Database Migration & SQL Linter Agent.
 * Pure static linter for SQL migrations (NEVER executes SQL or connects to a database!).
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface SqlLintIssue {
  ruleId: string;
  severity: "critical" | "high" | "medium" | "low";
  line: number;
  message: string;
}

export interface DbMigrationLintInput {
  authorization: TargetAuthorization;
  filename: string;
  sql: string;
}

export interface DbMigrationLintResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  filename: string;
  issues: SqlLintIssue[];
  runError?: ApiSerializedError;
}

export const DB_MIGRATION_LINTER_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-23-db-migration-linter",
  name: "AI Database Migration & SQL Linter Agent",
  version: "0.1.0",
  slot: 23,
  description: "Statically lints SQL migrations for destructive DDL, missing WHERE clauses, SELECT *, and hardcoded passwords.",
  capabilities: ["destructive-ddl-check", "missing-where-check", "sql-secret-check"],
};

export function lintSqlMigration(sql: string): SqlLintIssue[] {
  const issues: SqlLintIssue[] = [];
  const lines = sql.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const stripped = raw.replace(/--.*$/, "").trim();
    if (!stripped) continue;

    if (/\bDROP\s+TABLE\b/i.test(stripped) && !/\bIF\s+EXISTS\b/i.test(stripped)) {
      issues.push({ ruleId: "drop-table-without-guard", severity: "critical", line: i + 1, message: "DROP TABLE without IF EXISTS guard is destructive and non-idempotent." });
    }
    if (/\bTRUNCATE\s+TABLE?\b/i.test(stripped)) {
      issues.push({ ruleId: "truncate-table", severity: "critical", line: i + 1, message: "TRUNCATE permanently deletes all table rows." });
    }
    if (/\bDELETE\s+FROM\b/i.test(stripped) && !/\bWHERE\b/i.test(stripped)) {
      issues.push({ ruleId: "delete-without-where", severity: "high", line: i + 1, message: "DELETE FROM statement without WHERE clause deletes all rows." });
    }
    if (/\bUPDATE\s+\w+\s+SET\b/i.test(stripped) && !/\bWHERE\b/i.test(stripped)) {
      issues.push({ ruleId: "update-without-where", severity: "high", line: i + 1, message: "UPDATE statement without WHERE clause modifies all rows." });
    }
    if (/\bCREATE\s+TABLE\b/i.test(stripped) && !/\bIF\s+NOT\s+EXISTS\b/i.test(stripped)) {
      issues.push({ ruleId: "create-table-not-idempotent", severity: "low", line: i + 1, message: "Consider CREATE TABLE IF NOT EXISTS for idempotent migrations." });
    }
    if (/\bSELECT\s+\*/i.test(stripped)) {
      issues.push({ ruleId: "select-star", severity: "low", line: i + 1, message: "Avoid SELECT *; specify explicit columns." });
    }
    if (/\b(?:PASSWORD|WITH\s+PASSWORD)\s+'[^']{4,}'/i.test(stripped)) {
      issues.push({ ruleId: "hardcoded-sql-password", severity: "critical", line: i + 1, message: "Hardcoded SQL password detected (value redacted)." });
    }
  }
  return issues;
}

export class DbMigrationLinterAgent implements SpecialistAgent<DbMigrationLintInput, DbMigrationLintResult> {
  readonly descriptor = DB_MIGRATION_LINTER_AGENT_DESCRIPTOR;

  async run(input: DbMigrationLintInput): Promise<DbMigrationLintResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        filename: input.filename,
        issues: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }
    const issues = lintSqlMigration(input.sql);
    const hasBlocking = issues.some((i) => i.severity === "critical" || i.severity === "high");
    return {
      agent: this.descriptor,
      overallStatus: hasBlocking ? "FAIL" : "PASS",
      filename: input.filename,
      issues,
    };
  }
}

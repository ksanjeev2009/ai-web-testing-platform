/**
 * CI validation script: runs Agent 23 static SQL safety linter across all supabase/migrations/*.sql.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DbMigrationLinterAgent } from "../agents/db-migration-linter/src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "..", "supabase", "migrations");
const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();

if (files.length === 0) {
  console.error("No SQL migration files found.");
  process.exit(1);
}

const linter = new DbMigrationLinterAgent();
let failed = false;

for (const name of files) {
  const sql = await readFile(path.join(migrationsDir, name), "utf8");
  const res = await linter.run({
    authorization: { confirmed: true, scopeNote: "ci-static-migration-lint" },
    filename: name,
    sql,
  });
  console.log(`Checked ${name} -> ${res.overallStatus} (${res.issues.length} issue(s))`);
  if (res.overallStatus !== "PASS") {
    console.error(JSON.stringify(res.issues, null, 2));
    failed = true;
  }
}

if (failed) process.exit(1);

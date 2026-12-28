-- AI Quality Engineering Platform — Additive Performance Indexes & Durable Job Queue Lease Table
-- Strictly additive & idempotent (safe on re-run; never alters or deletes existing rows).
-- Apply to an isolated staging project first; never run unreviewed against production.

CREATE TABLE IF NOT EXISTS test_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES test_runs(run_id) ON DELETE CASCADE,
  idempotency_key TEXT,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'BLOCKED')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 2,
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_test_jobs_tenant_idempotency
  ON test_jobs (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_test_jobs_status_lease
  ON test_jobs (status, lease_expires_at);

CREATE INDEX IF NOT EXISTS idx_test_runs_tenant_started
  ON test_runs (tenant_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_executions_run_id
  ON agent_executions (run_id);

CREATE INDEX IF NOT EXISTS idx_findings_run_severity
  ON findings (run_id, severity);

CREATE INDEX IF NOT EXISTS idx_evidence_artifacts_run_id
  ON evidence_artifacts (run_id);

CREATE INDEX IF NOT EXISTS idx_audit_events_tenant_time
  ON audit_events (tenant_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_perf_intel_runs_tenant_created
  ON perf_intel_runs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_assistant_conversations_tenant_updated
  ON assistant_conversations (tenant_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_assistant_messages_conv_created
  ON assistant_messages (conversation_id, created_at);

ALTER TABLE test_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS test_jobs_tenant_isolation ON test_jobs;
CREATE POLICY test_jobs_tenant_isolation ON test_jobs
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

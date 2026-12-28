-- AI Quality Engineering Platform — Initial Supabase/Postgres Schema
-- Strictly idempotent (CREATE TABLE IF NOT EXISTS) with Row-Level Security (RLS).
-- Apply to an isolated staging project first; never run unreviewed against production.

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_user_id UUID NOT NULL,
  name TEXT NOT NULL,
  authorized_targets JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS test_runs (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  idempotency_key TEXT UNIQUE,
  workflow_state TEXT NOT NULL,
  overall_status TEXT NOT NULL,
  result_json JSONB NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_executions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES test_runs(run_id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  status TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  summary TEXT,
  error_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS findings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES test_runs(run_id) ON DELETE CASCADE,
  source_agent TEXT NOT NULL,
  severity TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending',
  title TEXT NOT NULL,
  target TEXT,
  evidence TEXT,
  remediation TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS datasets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  dataset_id TEXT NOT NULL,
  dataset_version TEXT NOT NULL,
  licence TEXT NOT NULL,
  licence_approved BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL,
  sample_limit INTEGER NOT NULL DEFAULT 10,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evidence_artifacts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES test_runs(run_id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row-Level Security (RLS) on every tenant-scoped table
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE test_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

-- Strict tenant isolation policies using JWT claim tenant_id
CREATE POLICY projects_tenant_isolation ON projects
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

CREATE POLICY test_runs_tenant_isolation ON test_runs
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

CREATE POLICY agent_executions_tenant_isolation ON agent_executions
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

CREATE POLICY findings_tenant_isolation ON findings
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

CREATE POLICY datasets_tenant_isolation ON datasets
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

CREATE POLICY evidence_artifacts_tenant_isolation ON evidence_artifacts
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

CREATE POLICY audit_events_tenant_isolation ON audit_events
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

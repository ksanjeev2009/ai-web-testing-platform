-- AI Quality Engineering Platform — Performance Intelligence, Assistant & Deployments Schema
-- Strictly idempotent (CREATE TABLE IF NOT EXISTS) with Row-Level Security (RLS).

CREATE TABLE IF NOT EXISTS perf_intel_runs (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  target_url TEXT NOT NULL,
  cache_mode TEXT NOT NULL,
  viewport_width INTEGER NOT NULL,
  viewport_height INTEGER NOT NULL,
  overall_status TEXT NOT NULL,
  result_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assistant_conversations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  selected_run_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assistant_messages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  citations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS deployment_records (
  id TEXT PRIMARY KEY,
  environment TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  version_tag TEXT,
  status TEXT NOT NULL,
  smoke_check_passed BOOLEAN NOT NULL DEFAULT FALSE,
  deployed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE perf_intel_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE deployment_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY perf_intel_runs_tenant ON perf_intel_runs
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

CREATE POLICY assistant_conversations_tenant ON assistant_conversations
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

CREATE POLICY assistant_messages_tenant ON assistant_messages
  USING (tenant_id = current_setting('request.jwt.claims', true)::jsonb->>'tenant_id');

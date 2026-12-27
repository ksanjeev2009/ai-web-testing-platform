# Agent 10 — Master Orchestrator Agent

Central orchestration layer (`slot: 10`, `id: "agent-10-orchestrator"`) coordinating all 9 specialist agents (`Agents 1–7` → `Agent 8` QA verification → `Agent 9` reporting) through the shared `SpecialistAgent` contract.

## Capabilities

- **Central Registry (`createDefaultPlatformRegistry`):** Registers Agents 1–9 using their real implementations (zero duplicated agent logic).
- **Strict Workflow State Machine (`WorkflowStateMachine`):** Validates every transition (`queued` → `validating` → `running` → `partially_completed` / `verifying_findings` / `generating_report` → `completed` / `completed_with_warnings` / `failed` / `cancelled`).
- **Bounded Safe Execution:** Worker-pool concurrency (`1–4`), per-agent timeouts, bounded retries only for `retrySafe` read-only agents, `AbortSignal` cancellation, and idempotency key deduplication.
- **Fault Isolation:** Preserves successful agent results if one agent fails/times out; never fabricates Agent 8 verification or Agent 9 report outputs when those stages fail.
- **Pluggable Persistence Boundary (`RunPersistenceStore`):** Ships with `InMemoryRunStore` for local/test execution.

## Usage

```bash
# List all registered specialist agents
npm run agent:orchestrator -- --list-agents

# Execute a configured workflow
npm run agent:orchestrator -- --config agents/orchestrator/examples/sample-workflow.json --authorized

# Run orchestrator & E2E tests
npm run test:orchestrator
```

## Known Limitations

- No Supabase database tables, durable job queue worker, or web dashboard UI exist in this repository yet.
- Does not execute untrusted code or automatically apply Agent 7 code-fix suggestions.

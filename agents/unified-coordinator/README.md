# Agent 25 — Unified 25-Agent Platform Coordinator

Single unified `SpecialistAgent` (`slot: 25`, `id: "agent-25-unified-coordinator"`) composing **existing Agents 1–10 (100% unmodified)** with **new specialist Agents 11–24** so all **25 agents** are discoverable and runnable together under one entrypoint.

## Usage

```bash
# List all 25 agents (Slots 1–25)
npm run agent:unified -- --list-agents

# Run a unified multi-agent workflow
npm run agent:unified -- --config agents/unified-coordinator/examples/sample-unified-workflow.json --authorized

# Run all extended + unified 25-agent tests
npm run test:unified
```

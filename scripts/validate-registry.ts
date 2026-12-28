/**
 * CI validation script: verifies uniqueness, versions, slots, and capabilities of all registered agents.
 */
import { checkAllAgentsHealth } from "../platform/observability/src/index.js";

const agents = checkAllAgentsHealth();
const ids = new Set<string>();
const slots = new Set<number>();
const errors: string[] = [];

if (agents.length < 39) {
  errors.push(`Expected at least 39 registered agents, found ${agents.length}.`);
}

for (const a of agents) {
  if (!a.agentId?.trim()) errors.push(`Missing agentId for slot ${a.slot}`);
  if (ids.has(a.agentId)) errors.push(`Duplicate agentId: ${a.agentId}`);
  ids.add(a.agentId);

  if (slots.has(a.slot)) errors.push(`Duplicate slot: ${a.slot} (${a.agentId})`);
  slots.add(a.slot);

  if (!a.version?.trim()) errors.push(`Missing version for ${a.agentId}`);
  if (!a.capabilities || a.capabilities.length === 0) errors.push(`No capabilities declared for ${a.agentId}`);
}

console.log(`Validated ${agents.length} registered agents (unique IDs=${ids.size}, unique slots=${slots.size}).`);
if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}

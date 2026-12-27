import { ORCHESTRATOR_AGENT_DESCRIPTOR, runMasterOrchestration, type OrchestratorDependencies } from "./runner/execute.js";
import type { OrchestratorInput, OrchestratorResult, SpecialistAgent } from "./types.js";

export class MasterOrchestratorAgent
  implements SpecialistAgent<OrchestratorInput, OrchestratorResult>
{
  readonly descriptor = ORCHESTRATOR_AGENT_DESCRIPTOR;
  constructor(private readonly deps?: OrchestratorDependencies) {}

  async run(input: OrchestratorInput): Promise<OrchestratorResult> {
    return runMasterOrchestration(input, this.deps);
  }
}

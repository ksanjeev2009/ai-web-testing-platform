import { REPORTING_AGENT_DESCRIPTOR, generateReport } from "./runner/execute.js";
import type { ReportInput, ReportResult, SpecialistAgent } from "./types.js";

export class ReportingAgent implements SpecialistAgent<ReportInput, ReportResult> {
  readonly descriptor = REPORTING_AGENT_DESCRIPTOR;

  async run(input: ReportInput): Promise<ReportResult> {
    return generateReport(input);
  }
}

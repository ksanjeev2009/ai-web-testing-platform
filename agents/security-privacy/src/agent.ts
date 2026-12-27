/**
 * Public SpecialistAgent wrapper for Agent 6 — AI Security & Privacy Testing Agent.
 */

import {
  SECURITY_PRIVACY_AGENT_DESCRIPTOR,
  runSecurityPrivacyAudit,
} from "./runner/execute.js";
import type {
  SecurityPrivacyInput,
  SecurityPrivacyResult,
  SpecialistAgent,
} from "./types.js";

export class SecurityPrivacyAgent
  implements SpecialistAgent<SecurityPrivacyInput, SecurityPrivacyResult>
{
  readonly descriptor = SECURITY_PRIVACY_AGENT_DESCRIPTOR;

  async run(input: SecurityPrivacyInput): Promise<SecurityPrivacyResult> {
    return runSecurityPrivacyAudit(input);
  }
}

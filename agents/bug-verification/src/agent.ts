import { BUG_VERIFICATION_AGENT_DESCRIPTOR, runBugVerification } from "./runner/execute.js";
import type {
  BugVerificationInput,
  BugVerificationResult,
  SpecialistAgent,
} from "./types.js";

export class BugVerificationAgent
  implements SpecialistAgent<BugVerificationInput, BugVerificationResult>
{
  readonly descriptor = BUG_VERIFICATION_AGENT_DESCRIPTOR;

  async run(input: BugVerificationInput): Promise<BugVerificationResult> {
    return runBugVerification(input);
  }
}

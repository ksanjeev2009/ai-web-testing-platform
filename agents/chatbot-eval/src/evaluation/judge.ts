/**
 * Optional advisory-only subjective judge interface.
 * Default `NoopAdvisoryJudgeProvider` requires zero LLM keys.
 * Advisory scores/rationales NEVER override deterministic status or rubric scores.
 */

import type { AdvisoryJudgeProvider, AdvisoryJudgeResult } from "../types.js";

export class NoopAdvisoryJudgeProvider implements AdvisoryJudgeProvider {
  readonly name = "none";
  readonly model = "none";
  readonly enabled = false;

  async evaluate(): Promise<AdvisoryJudgeResult | null> {
    return null;
  }
}

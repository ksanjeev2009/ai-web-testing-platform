/**
 * Public SpecialistAgent wrapper for Agent 7 — AI Source Code Analysis & Fix Suggestion Agent.
 */

import { CODE_ANALYSIS_AGENT_DESCRIPTOR, runCodeAnalysis } from "./runner/execute.js";
import type {
  CodeAnalysisInput,
  CodeAnalysisResult,
  SpecialistAgent,
} from "./types.js";

export class CodeAnalysisAgent
  implements SpecialistAgent<CodeAnalysisInput, CodeAnalysisResult>
{
  readonly descriptor = CODE_ANALYSIS_AGENT_DESCRIPTOR;

  async run(input: CodeAnalysisInput): Promise<CodeAnalysisResult> {
    return runCodeAnalysis(input);
  }
}

/**
 * Agent 3 — AI File Upload & Media Testing Agent class wrapper.
 * Implements the shared `SpecialistAgent` contract used across the platform.
 */

import type {
  AgentDescriptor,
  SpecialistAgent,
  UploadTestRunInput,
  UploadTestRunResult,
} from "./types.js";
import { MEDIA_UPLOAD_AGENT_DESCRIPTOR, runMediaUploadTests } from "./runner/execute.js";

export class MediaUploadTestingAgent
  implements SpecialistAgent<UploadTestRunInput, UploadTestRunResult>
{
  readonly descriptor: AgentDescriptor = MEDIA_UPLOAD_AGENT_DESCRIPTOR;

  async run(input: UploadTestRunInput): Promise<UploadTestRunResult> {
    return runMediaUploadTests(input);
  }
}

/**
 * Strict workflow state machine preventing invalid transitions.
 */

import { ApiAgentError } from "../../api-testing/src/index.js";
import type { StateTransitionEntry, WorkflowState } from "./types.js";

export const ALLOWED_STATE_TRANSITIONS: Record<WorkflowState, readonly WorkflowState[]> = {
  queued: ["validating", "cancelled", "failed"],
  validating: ["running", "failed", "cancelled"],
  running: ["partially_completed", "verifying_findings", "generating_report", "completed", "completed_with_warnings", "failed", "cancelled"],
  partially_completed: ["verifying_findings", "generating_report", "completed_with_warnings", "failed", "cancelled"],
  verifying_findings: ["generating_report", "completed_with_warnings", "partially_completed", "failed", "cancelled"],
  generating_report: ["completed", "completed_with_warnings", "partially_completed", "failed", "cancelled"],
  completed: [],
  completed_with_warnings: [],
  failed: [],
  cancelled: [],
};

export class WorkflowStateMachine {
  private current: WorkflowState = "queued";
  readonly history: StateTransitionEntry[] = [];

  get state(): WorkflowState {
    return this.current;
  }

  transition(to: WorkflowState, reason?: string): void {
    const allowed = ALLOWED_STATE_TRANSITIONS[this.current];
    if (!allowed.includes(to)) {
      throw new ApiAgentError(
        "INVALID_STATE_TRANSITION",
        "execution",
        `Invalid workflow state transition: "${this.current}" -> "${to}".`
      );
    }
    this.history.push({
      from: this.current,
      to,
      timestamp: new Date().toISOString(),
      reason,
    });
    this.current = to;
  }
}

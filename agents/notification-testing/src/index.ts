/**
 * Email, SMS and Notification Testing Agent.
 * Strictly sandbox/mock-only! Validates template rendering, missing variables,
 * unsubscribe headers, duplicate suppression, and redacts verification codes/tokens.
 * NEVER sends real emails or SMS.
 */

import { redactSecrets } from "../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface NotificationTestCase {
  id: string;
  channel: "email" | "sms" | "in_app";
  renderedBody: string;
  expectedLinks?: string[];
  hasUnsubscribeHeader?: boolean;
  isMarketing?: boolean;
  userOptedIn?: boolean;
  idempotencyKey?: string;
}

export interface NotificationTestingInput {
  authorization: TargetAuthorization;
  sandboxMode: true;
  notifications: NotificationTestCase[];
}

export interface NotificationTestingResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  realMessagesSent: 0;
  issues: string[];
  duplicateKeys: string[];
  runError?: ApiSerializedError;
}

export const NOTIFICATION_TESTING_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-notification-testing",
  name: "Email, SMS and Notification Testing Agent",
  version: "0.1.0",
  slot: 36,
  description: "Sandbox-only notification validator for template vars, opt-in/unsubscribe policy, duplicates, and secret redaction.",
  capabilities: ["template-variable-check", "unsubscribe-optin-policy", "duplicate-suppression", "sandbox-only-guarantee"],
};

export class NotificationTestingAgent implements SpecialistAgent<NotificationTestingInput, NotificationTestingResult> {
  readonly descriptor = NOTIFICATION_TESTING_DESCRIPTOR;

  async run(input: NotificationTestingInput): Promise<NotificationTestingResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        realMessagesSent: 0,
        issues: [],
        duplicateKeys: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const issues: string[] = [];
    const seenKeys = new Set<string>();
    const duplicateKeys: string[] = [];

    for (const n of input.notifications) {
      const safeBody = redactSecrets(n.renderedBody);
      if (/\{\{[^}]+\}\}|\$\{[^}]+\}/.test(safeBody)) {
        issues.push(`${n.id}: unresolved template placeholder detected.`);
      }
      for (const link of n.expectedLinks ?? []) {
        if (!n.renderedBody.includes(link)) {
          issues.push(`${n.id}: expected link missing from rendered ${n.channel} body.`);
        }
      }
      if (n.isMarketing && n.channel === "email" && !n.hasUnsubscribeHeader) {
        issues.push(`${n.id}: marketing email missing List-Unsubscribe header.`);
      }
      if (n.userOptedIn === false) {
        issues.push(`${n.id}: notification generated for opted-out user.`);
      }
      if (n.idempotencyKey) {
        if (seenKeys.has(n.idempotencyKey)) {
          duplicateKeys.push(n.idempotencyKey);
          issues.push(`${n.id}: duplicate notification idempotencyKey "${n.idempotencyKey}".`);
        }
        seenKeys.add(n.idempotencyKey);
      }
    }

    return {
      agent: this.descriptor,
      overallStatus: issues.length > 0 ? "FAIL" : "PASS",
      realMessagesSent: 0,
      issues,
      duplicateKeys,
    };
  }
}

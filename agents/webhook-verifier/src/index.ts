/**
 * Agent 22 — AI Webhook Signature & Payload Verifier Agent.
 * Uses constant-time HMAC-SHA256 verification and replay-window timestamp checks.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface WebhookVerifyInput {
  authorization: TargetAuthorization;
  rawBody: string;
  /** Hex-encoded HMAC-SHA256 signature (optional `sha256=` prefix stripped). */
  signatureHeader: string;
  /** Env var name holding the webhook signing secret (never hardcoded in configs). */
  secretEnvRef: string;
  /** Optional UNIX epoch seconds timestamp header for replay protection. */
  timestampSeconds?: number;
  nowSeconds?: number;
  maxClockSkewSeconds?: number;
  requiredJsonFields?: string[];
  idempotencyKey?: string;
}

export interface WebhookVerifyResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  signatureValid: boolean;
  timestampFresh: boolean;
  jsonValid: boolean;
  missingFields: string[];
  hasIdempotencyKey: boolean;
  issues: string[];
  runError?: ApiSerializedError;
}

export const WEBHOOK_VERIFIER_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-22-webhook-verifier",
  name: "AI Webhook Signature & Payload Verifier Agent",
  version: "0.1.0",
  slot: 22,
  description: "Verifies webhook HMAC-SHA256 signatures (timing-safe), replay windows, JSON fields, and idempotency keys.",
  capabilities: ["hmac-sha256-verification", "timing-safe-compare", "replay-window-check", "webhook-payload-check"],
};

export function computeWebhookHmac(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export class WebhookVerifierAgent implements SpecialistAgent<WebhookVerifyInput, WebhookVerifyResult> {
  readonly descriptor = WEBHOOK_VERIFIER_AGENT_DESCRIPTOR;

  async run(input: WebhookVerifyInput): Promise<WebhookVerifyResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        signatureValid: false,
        timestampFresh: false,
        jsonValid: false,
        missingFields: [],
        hasIdempotencyKey: false,
        issues: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const secret = process.env[input.secretEnvRef];
    if (!secret) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        signatureValid: false,
        timestampFresh: false,
        jsonValid: false,
        missingFields: [],
        hasIdempotencyKey: false,
        issues: [],
        runError: serializeApiError(new ApiAgentError("MISSING_SECRET_ENV", "validation", `Environment variable "${input.secretEnvRef}" is not set.`)),
      };
    }

    const issues: string[] = [];
    const expectedHex = computeWebhookHmac(input.rawBody, secret);
    const providedHex = input.signatureHeader.replace(/^sha256=/i, "").trim().toLowerCase();
    let signatureValid = false;
    if (/^[0-9a-f]{64}$/.test(providedHex)) {
      signatureValid = timingSafeEqual(Buffer.from(expectedHex, "hex"), Buffer.from(providedHex, "hex"));
    }
    if (!signatureValid) issues.push("HMAC-SHA256 signature mismatch or malformed signature.");

    let timestampFresh = true;
    if (typeof input.timestampSeconds === "number") {
      const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
      const maxSkew = input.maxClockSkewSeconds ?? 300;
      if (Math.abs(now - input.timestampSeconds) > maxSkew) {
        timestampFresh = false;
        issues.push(`Webhook timestamp outside allowed skew window (${maxSkew}s).`);
      }
    }

    let jsonValid = true;
    const missingFields: string[] = [];
    try {
      const parsed = JSON.parse(input.rawBody) as Record<string, unknown>;
      for (const f of input.requiredJsonFields ?? []) {
        if (!(f in parsed) || parsed[f] === undefined) missingFields.push(f);
      }
      if (missingFields.length > 0) issues.push(`Missing required payload field(s): ${missingFields.join(", ")}`);
    } catch {
      jsonValid = false;
      issues.push("Webhook body is not valid JSON.");
    }

    const hasIdempotencyKey = Boolean(input.idempotencyKey?.trim());
    return {
      agent: this.descriptor,
      overallStatus: signatureValid && timestampFresh && jsonValid && missingFields.length === 0 ? "PASS" : "FAIL",
      signatureValid,
      timestampFresh,
      jsonValid,
      missingFields,
      hasIdempotencyKey,
      issues,
    };
  }
}

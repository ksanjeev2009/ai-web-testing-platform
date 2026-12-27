/**
 * Authentication, Authorization and Identity Testing Agent.
 * Validates session expiry, token rotation, OAuth redirect URI allowlists,
 * and cross-tenant isolation matrices using synthetic test records (zero brute-forcing!).
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface IdentityCheckInput {
  authorization: TargetAuthorization;
  oauthRedirectUris?: { configured: string[]; allowed: string[] };
  sessionChecks?: Array<{ label: string; expired: boolean; acceptedByServer: boolean }>;
  tenantAccessMatrix?: Array<{ actorTenant: string; targetTenant: string; httpStatus: number }>;
  refreshTokenRotated?: boolean;
}

export interface IdentityCheckResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  violations: string[];
  checksEvaluated: number;
  runError?: ApiSerializedError;
}

export const IDENTITY_AUTH_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-identity-auth",
  name: "Authentication, Authorization and Identity Testing Agent",
  version: "0.1.0",
  slot: 34,
  description: "Audits OAuth redirect allowlists, expired-session rejection, refresh-token rotation, and cross-tenant isolation matrices.",
  capabilities: ["oauth-redirect-allowlist", "session-expiry-check", "cross-tenant-matrix", "token-rotation-check"],
};

export class IdentityAuthTestingAgent implements SpecialistAgent<IdentityCheckInput, IdentityCheckResult> {
  readonly descriptor = IDENTITY_AUTH_DESCRIPTOR;

  async run(input: IdentityCheckInput): Promise<IdentityCheckResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        violations: [],
        checksEvaluated: 0,
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const violations: string[] = [];
    let checksEvaluated = 0;

    if (input.oauthRedirectUris) {
      const allowed = new Set(input.oauthRedirectUris.allowed);
      for (const uri of input.oauthRedirectUris.configured) {
        checksEvaluated += 1;
        if (uri.includes("*") || !allowed.has(uri)) {
          violations.push(`OAuth redirect URI rejected by allowlist policy: "${uri}".`);
        }
      }
    }

    for (const s of input.sessionChecks ?? []) {
      checksEvaluated += 1;
      if (s.expired && s.acceptedByServer) {
        violations.push(`Expired session "${s.label}" was still accepted by server.`);
      }
    }

    for (const t of input.tenantAccessMatrix ?? []) {
      checksEvaluated += 1;
      if (t.actorTenant !== t.targetTenant && t.httpStatus >= 200 && t.httpStatus < 300) {
        violations.push(`Cross-tenant access allowed: ${t.actorTenant} -> ${t.targetTenant} (HTTP ${t.httpStatus}).`);
      }
    }

    if (input.refreshTokenRotated === false) {
      checksEvaluated += 1;
      violations.push("Refresh token was not rotated on refresh.");
    }

    return {
      agent: this.descriptor,
      overallStatus: violations.length > 0 ? "FAIL" : "PASS",
      violations,
      checksEvaluated,
    };
  }
}

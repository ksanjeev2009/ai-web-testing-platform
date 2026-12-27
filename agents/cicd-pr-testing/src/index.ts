/**
 * CI/CD and Pull Request Testing Agent.
 * Verifies GitHub webhook HMAC-SHA256 signatures, filters authorized repos/events,
 * prevents duplicate delivery replay, and selects affected agents deterministically.
 * Never auto-merges PRs or pushes code.
 */

import { timingSafeEqual } from "node:crypto";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import { computeWebhookHmac } from "../../webhook-verifier/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface CicdPrInput {
  authorization: TargetAuthorization;
  eventType: string;
  deliveryId: string;
  repository: string;
  allowedRepositories: string[];
  rawPayload: string;
  signatureHeader: string;
  secretEnvRef: string;
  seenDeliveryIds?: string[];
  changedFiles?: string[];
}

export interface CicdPrResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  accepted: boolean;
  duplicateEvent: boolean;
  signatureValid: boolean;
  repositoryAuthorized: boolean;
  recommendedAgents: string[];
  statusCheckPayload?: { state: "pending" | "success" | "failure"; context: string; description: string };
  limitations: string[];
  runError?: ApiSerializedError;
}

export const CICD_PR_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-cicd-pr",
  name: "CI/CD and Pull Request Testing Agent",
  version: "0.1.0",
  slot: 27,
  description: "Verifies GitHub webhooks, deduplicates deliveries, authorizes repos, and selects regression agents from changed files.",
  capabilities: ["webhook-hmac-validation", "duplicate-event-guard", "selective-agent-selection", "status-check-builder"],
};

const SUPPORTED_EVENTS = new Set(["pull_request", "push", "deployment_status"]);

export function selectAgentsForChangedFiles(files: readonly string[]): string[] {
  const selected = new Set<string>(["agent-07-code-analysis", "agent-09-reporting"]);
  for (const f of files) {
    const lower = f.toLowerCase();
    if (/\.sql$|migration/.test(lower)) selected.add("agent-23-db-migration-linter");
    if (/\.tsx?$|\.jsx?$|\.css$|\.html$/.test(lower)) {
      selected.add("agent-01-browser-testing");
      selected.add("agent-11-accessibility");
      selected.add("agent-17-css-layout-audit");
    }
    if (/api|route|server|endpoint/.test(lower)) {
      selected.add("agent-02-api-testing");
      selected.add("agent-06-security-privacy");
    }
    if (/package\.json|lock/.test(lower)) selected.add("agent-16-dependency-audit");
    if (/locale|i18n|translation/.test(lower)) selected.add("agent-15-i18n-localization");
    if (/\.env\.example/.test(lower)) selected.add("agent-20-env-config-audit");
  }
  return Array.from(selected);
}

export class CicdPrTestingAgent implements SpecialistAgent<CicdPrInput, CicdPrResult> {
  readonly descriptor = CICD_PR_DESCRIPTOR;

  async run(input: CicdPrInput): Promise<CicdPrResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        accepted: false,
        duplicateEvent: false,
        signatureValid: false,
        repositoryAuthorized: false,
        recommendedAgents: [],
        limitations: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    const secret = process.env[input.secretEnvRef];
    if (!secret) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        accepted: false,
        duplicateEvent: false,
        signatureValid: false,
        repositoryAuthorized: false,
        recommendedAgents: [],
        limitations: ["Live GitHub webhook verification unavailable without secret env var."],
        runError: serializeApiError(new ApiAgentError("MISSING_SECRET_ENV", "validation", `Env var "${input.secretEnvRef}" not set.`)),
      };
    }

    const expected = computeWebhookHmac(input.rawPayload, secret);
    const provided = input.signatureHeader.replace(/^sha256=/i, "").trim().toLowerCase();
    const signatureValid =
      /^[0-9a-f]{64}$/.test(provided) &&
      timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(provided, "hex"));
    const repositoryAuthorized = input.allowedRepositories.includes(input.repository);
    const duplicateEvent = Boolean(input.seenDeliveryIds?.includes(input.deliveryId));
    const eventSupported = SUPPORTED_EVENTS.has(input.eventType);

    if (!signatureValid || !repositoryAuthorized) {
      return {
        agent: this.descriptor,
        overallStatus: "FAIL",
        accepted: false,
        duplicateEvent,
        signatureValid,
        repositoryAuthorized,
        recommendedAgents: [],
        limitations: ["Never executes untrusted PR code or auto-merges."],
      };
    }
    if (duplicateEvent || !eventSupported) {
      return {
        agent: this.descriptor,
        overallStatus: "SKIPPED",
        accepted: false,
        duplicateEvent,
        signatureValid,
        repositoryAuthorized,
        recommendedAgents: [],
        limitations: [duplicateEvent ? "Duplicate delivery ignored safely." : `Unsupported event "${input.eventType}".`],
      };
    }

    const recommendedAgents = selectAgentsForChangedFiles(input.changedFiles ?? []);
    return {
      agent: this.descriptor,
      overallStatus: "PASS",
      accepted: true,
      duplicateEvent: false,
      signatureValid: true,
      repositoryAuthorized: true,
      recommendedAgents,
      statusCheckPayload: {
        state: "pending",
        context: "ai-web-testing-platform",
        description: `Queued ${recommendedAgents.length} selective agent(s).`,
      },
      limitations: ["Status publication adapter builds GitHub payload only; live API posting requires repository write token outside this module."],
    };
  }
}

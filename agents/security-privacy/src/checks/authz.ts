/**
 * Safe, authorized access-control checks (unauthenticated, RBAC, and cross-user isolation).
 *
 * Security guarantees:
 * - Read-only GET requests only.
 * - Credentials come from caller-supplied `headerEnvRefs` resolved at runtime; never hardcoded.
 * - Raw tokens, cookies, and response bodies are NEVER included in findings or logs.
 * - Zero brute-forcing, credential guessing, or auth bypass attempts.
 */

import { sanitizeText, sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  buildEndpointUrl,
  executeHttpRequestSafely,
  resolveHeaderEnvRefs,
  serializeApiError,
  type ResolvedApiRunnerLimits,
} from "../../../api-testing/src/index.js";
import type {
  AccessControlCheckDefinition,
  SecurityFinding,
  TargetAuthorization,
  TestAccountConfig,
} from "../types.js";

function resolveAccountHeaders(account: TestAccountConfig): Record<string, string> {
  const fromEnv = resolveHeaderEnvRefs(account.headerEnvRefs);
  return { ...(account.headers ?? {}), ...fromEnv };
}

function statusMatches(actual: number, expected: readonly number[]): boolean {
  return expected.includes(actual);
}

function buildErrorFinding(
  id: string,
  checkId: string,
  title: string,
  target: string,
  err: unknown
): SecurityFinding {
  const serialized = serializeApiError(err);
  return {
    id,
    checkId,
    title,
    target,
    category: "authz",
    severity: "info",
    disposition: "inconclusive",
    status: "ERROR",
    confidence: "low",
    evidence: `Check could not complete: ${sanitizeText(serialized.message, 220)}`,
    reproductionSteps: `Re-run authorized GET ${target} and verify connectivity/configuration.`,
    impact: "Authorization behavior could not be determined for this check.",
    remediation: "Verify the target endpoint, test account env vars, and network reachability.",
    error: serialized,
  };
}

export async function runAccessControlChecks(params: {
  checks: readonly AccessControlCheckDefinition[];
  targetUrl: string;
  primaryOrigin: string;
  authorization: TargetAuthorization;
  apiLimits: ResolvedApiRunnerLimits;
  maxResponseBytes: number;
  allowLoopbackForLocalTesting: boolean;
  skipDnsLookup: boolean;
  userAgent?: string;
  counters: { requestsSent: number; blockedRequests: number };
  onFinding?: (finding: SecurityFinding) => void;
}): Promise<SecurityFinding[]> {
  const {
    checks,
    targetUrl,
    primaryOrigin,
    authorization,
    apiLimits,
    maxResponseBytes,
    allowLoopbackForLocalTesting,
    skipDnsLookup,
    userAgent,
    counters,
    onFinding,
  } = params;

  const findings: SecurityFinding[] = [];
  const record = (f: SecurityFinding): void => {
    findings.push(f);
    onFinding?.(f);
  };

  for (const check of checks) {
    let endpointUrl: string;
    let safeTarget: string;
    try {
      endpointUrl = buildEndpointUrl(targetUrl, check.pathOrUrl);
      safeTarget = sanitizeUrl(endpointUrl);
    } catch (err) {
      record(
        buildErrorFinding(
          `${check.id}-url`,
          "authz-invalid-target",
          `Invalid target for authz check "${sanitizeText(check.name, 80)}"`,
          sanitizeText(check.pathOrUrl, 120),
          err
        )
      );
      continue;
    }

    if (check.skip) {
      record({
        id: `${check.id}-skipped`,
        checkId: "authz-check-skipped",
        title: `Authz check skipped: ${sanitizeText(check.name, 80)}`,
        target: safeTarget,
        category: "authz",
        severity: "info",
        disposition: "not_tested",
        status: "SKIPPED",
        confidence: "low",
        evidence: check.skipReason ? sanitizeText(check.skipReason, 180) : "Explicitly skipped by config",
        reproductionSteps: "Not executed.",
        impact: "Authorization boundary was not verified.",
        remediation: "Re-enable this check once the prerequisite test account or fixture is ready.",
      });
      continue;
    }

    const doGet = (headers: Record<string, string>) =>
      executeHttpRequestSafely({
        url: endpointUrl,
        method: "GET",
        headers,
        primaryOrigin,
        authorization,
        limits: apiLimits,
        timeoutMs: apiLimits.requestTimeoutMs,
        maxResponseBytes,
        allowLoopbackForLocalTesting,
        skipDnsLookup,
        userAgent,
        counters,
      });

    // 1. Unauthenticated access check
    const unauthExpected = check.unauthenticatedExpectedStatus ?? [401, 403];
    try {
      const res = await doGet({});
      const ok = statusMatches(res.status, unauthExpected);
      record({
        id: `${check.id}-unauth`,
        checkId: ok ? "authz-unauth-denied" : "authz-unauth-accessible",
        title: ok
          ? `Unauthenticated access properly rejected (${sanitizeText(check.name, 60)})`
          : `Unauthenticated request returned unexpected status (${sanitizeText(check.name, 60)})`,
        target: safeTarget,
        category: "authz",
        severity: ok ? "info" : res.status >= 200 && res.status < 300 ? "critical" : "medium",
        disposition: ok ? "passed" : "confirmed",
        status: ok ? "PASS" : "FAIL",
        confidence: "high",
        evidence: `HTTP ${res.status} (expected one of [${unauthExpected.join(", ")}])`,
        reproductionSteps: `Send unauthenticated GET ${safeTarget} and inspect HTTP status.`,
        impact: ok
          ? "Protected route rejects unauthenticated access."
          : "Endpoint may expose protected resources without authentication.",
        remediation: ok
          ? "No action required."
          : "Enforce server-side authentication middleware before returning protected data.",
      });
    } catch (err) {
      record(
        buildErrorFinding(
          `${check.id}-unauth`,
          "authz-unauth-error",
          `Unauthenticated check error (${sanitizeText(check.name, 60)})`,
          safeTarget,
          err
        )
      );
    }

    // 2. Authorized account check (positive control)
    if (check.authorizedAccount) {
      const expected = check.authorizedExpectedStatus ?? [200];
      const label = sanitizeText(check.authorizedAccount.label, 40);
      try {
        const headers = resolveAccountHeaders(check.authorizedAccount);
        const res = await doGet(headers);
        const ok = statusMatches(res.status, expected);
        record({
          id: `${check.id}-authorized`,
          checkId: ok ? "authz-role-allowed" : "authz-role-unexpected-denial",
          title: ok
            ? `Authorized account "${label}" granted access (${sanitizeText(check.name, 50)})`
            : `Authorized account "${label}" received unexpected status (${sanitizeText(check.name, 50)})`,
          target: safeTarget,
          category: "authz",
          severity: ok ? "info" : "medium",
          disposition: ok ? "passed" : "confirmed",
          status: ok ? "PASS" : "FAIL",
          confidence: "high",
          evidence: `Account "${label}" HTTP ${res.status} (expected [${expected.join(", ")}])`,
          reproductionSteps: `Send GET ${safeTarget} using test account "${label}" credentials from env refs.`,
          impact: ok
            ? "Expected positive authorization control succeeded."
            : "Role check may be misconfigured or test fixture credentials may be stale.",
          remediation: ok
            ? "No action required."
            : "Verify RBAC policy and authorized test account permissions.",
        });
      } catch (err) {
        record(
          buildErrorFinding(
            `${check.id}-authorized`,
            "authz-role-error",
            `Authorized account check error (${sanitizeText(check.name, 60)})`,
            safeTarget,
            err
          )
        );
      }
    }

    // 3. Forbidden lower-privilege account check
    if (check.forbiddenAccount) {
      const expected = check.forbiddenExpectedStatus ?? [403];
      const label = sanitizeText(check.forbiddenAccount.label, 40);
      try {
        const headers = resolveAccountHeaders(check.forbiddenAccount);
        const res = await doGet(headers);
        const ok = statusMatches(res.status, expected);
        record({
          id: `${check.id}-forbidden`,
          checkId: ok ? "authz-rbac-enforced" : "authz-rbac-bypass",
          title: ok
            ? `Lower-privilege account "${label}" denied (${sanitizeText(check.name, 50)})`
            : `Lower-privilege account "${label}" accessed restricted endpoint (${sanitizeText(check.name, 50)})`,
          target: safeTarget,
          category: "authz",
          severity: ok ? "info" : res.status >= 200 && res.status < 300 ? "critical" : "high",
          disposition: ok ? "passed" : "confirmed",
          status: ok ? "PASS" : "FAIL",
          confidence: "high",
          evidence: `Account "${label}" HTTP ${res.status} (expected [${expected.join(", ")}])`,
          reproductionSteps: `Send GET ${safeTarget} as lower-privilege test account "${label}".`,
          impact: ok
            ? "Role-based authorization denied forbidden access as expected."
            : "Broken function-level authorization allows unintended role access.",
          remediation: ok
            ? "No action required."
            : "Enforce explicit server-side role/permission checks on this route.",
        });
      } catch (err) {
        record(
          buildErrorFinding(
            `${check.id}-forbidden`,
            "authz-rbac-error",
            `RBAC forbidden check error (${sanitizeText(check.name, 60)})`,
            safeTarget,
            err
          )
        );
      }
    }

    // 4. Cross-user isolation check (owner succeeds, other synthetic user denied)
    if (check.crossUserIsolation) {
      const { ownerAccount, otherUserAccount } = check.crossUserIsolation;
      const ownerExpected = check.crossUserIsolation.ownerExpectedStatus ?? [200];
      const otherExpected = check.crossUserIsolation.otherUserExpectedStatus ?? [403, 404];
      const ownerLabel = sanitizeText(ownerAccount.label, 40);
      const otherLabel = sanitizeText(otherUserAccount.label, 40);
      try {
        const ownerRes = await doGet(resolveAccountHeaders(ownerAccount));
        const otherRes = await doGet(resolveAccountHeaders(otherUserAccount));
        const ownerOk = statusMatches(ownerRes.status, ownerExpected);
        const otherOk = statusMatches(otherRes.status, otherExpected);
        const ok = ownerOk && otherOk;
        const severity = ok
          ? "info"
          : !otherOk && otherRes.status >= 200 && otherRes.status < 300
            ? "critical"
            : "high";

        record({
          id: `${check.id}-cross-user`,
          checkId: ok ? "authz-cross-user-isolated" : "authz-cross-user-exposure",
          title: ok
            ? `Cross-user isolation verified (${sanitizeText(check.name, 50)})`
            : `Cross-user isolation check failed (${sanitizeText(check.name, 50)})`,
          target: safeTarget,
          category: "authz",
          severity,
          disposition: ok ? "passed" : "confirmed",
          status: ok ? "PASS" : "FAIL",
          confidence: ownerOk ? "high" : "medium",
          evidence: `Owner "${ownerLabel}" HTTP ${ownerRes.status} (expected [${ownerExpected.join(", ")}]); other "${otherLabel}" HTTP ${otherRes.status} (expected [${otherExpected.join(", ")}])`,
          reproductionSteps: `Send GET ${safeTarget} as owner "${ownerLabel}" and then as "${otherLabel}" using configured synthetic test accounts.`,
          impact: ok
            ? "Other synthetic test users cannot access the owner's resource."
            : "Potential broken object-level authorization (IDOR) allowing cross-user data access.",
          remediation: ok
            ? "No action required."
            : "Verify resource ownership on the server before returning user-scoped records.",
        });
      } catch (err) {
        record(
          buildErrorFinding(
            `${check.id}-cross-user`,
            "authz-cross-user-error",
            `Cross-user isolation check error (${sanitizeText(check.name, 60)})`,
            safeTarget,
            err
          )
        );
      }
    }
  }

  return findings;
}

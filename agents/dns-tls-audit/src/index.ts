/**
 * Agent 19 — AI DNS & Transport Policy Audit Agent.
 * Inspects HTTPS usage, HSTS preload eligibility, redirect hop count, and /.well-known/security.txt.
 */

import {
  ApiAgentError,
  executeHttpRequestSafely,
  serializeApiError,
  validateApiTargetUrl,
} from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface TransportCheckItem {
  checkId: string;
  passed: boolean;
  detail: string;
}

export interface DnsTlsAuditInput {
  targetUrl: string;
  authorization: TargetAuthorization;
  options?: { allowLoopbackForLocalTesting?: boolean; skipDnsLookup?: boolean; timeoutMs?: number };
}

export interface DnsTlsAuditResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  checks: TransportCheckItem[];
  limitations: string[];
  runError?: ApiSerializedError;
}

export const DNS_TLS_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-19-dns-tls-audit",
  name: "AI DNS & Transport Policy Audit Agent",
  version: "0.1.0",
  slot: 19,
  description: "Checks HTTPS transport, HSTS preload flags, redirect hop hygiene, and security.txt presence via SSRF-safe GET.",
  capabilities: ["https-transport-check", "hsts-preload-check", "security-txt-check"],
};

export class DnsTlsAuditAgent implements SpecialistAgent<DnsTlsAuditInput, DnsTlsAuditResult> {
  readonly descriptor = DNS_TLS_AGENT_DESCRIPTOR;

  async run(input: DnsTlsAuditInput): Promise<DnsTlsAuditResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        checks: [],
        limitations: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    let validated;
    try {
      validated = await validateApiTargetUrl(input.targetUrl, {
        authorization: input.authorization,
        allowLoopbackForLocalTesting: input.options?.allowLoopbackForLocalTesting,
        skipDnsLookup: input.options?.skipDnsLookup,
      });
    } catch (err) {
      return { agent: this.descriptor, overallStatus: "ERROR", checks: [], limitations: [], runError: serializeApiError(err) };
    }

    const checks: TransportCheckItem[] = [];
    const counters = { requestsSent: 0, blockedRequests: 0 };
    const apiLimits = {
      requestTimeoutMs: input.options?.timeoutMs ?? 8000,
      maxRequestTimeoutMs: 30000,
      maxResponseBytes: 64 * 1024,
      maxRequestsPerRun: 6,
      maxRedirects: 5,
      maxTestCases: 1,
    };

    try {
      const res = await executeHttpRequestSafely({
        url: validated.url.toString(),
        method: "GET",
        headers: {},
        primaryOrigin: validated.url.origin,
        authorization: input.authorization,
        limits: apiLimits,
        timeoutMs: apiLimits.requestTimeoutMs,
        maxResponseBytes: apiLimits.maxResponseBytes,
        allowLoopbackForLocalTesting: Boolean(input.options?.allowLoopbackForLocalTesting),
        skipDnsLookup: Boolean(input.options?.skipDnsLookup),
        counters,
      });

      const isHttps = res.finalUrl.startsWith("https://");
      checks.push({ checkId: "https-transport", passed: isHttps, detail: isHttps ? "Target served over HTTPS." : "Target uses plaintext HTTP." });
      checks.push({ checkId: "redirect-hops", passed: res.redirectsFollowed <= 2, detail: `Redirects followed: ${res.redirectsFollowed}` });

      if (isHttps) {
        const hsts = res.headers.get("strict-transport-security") ?? "";
        const maxAge = Number(hsts.match(/max-age\s*=\s*(\d+)/i)?.[1] ?? 0);
        const preloadOk = maxAge >= 31_536_000 && /includesubdomains/i.test(hsts) && /preload/i.test(hsts);
        checks.push({ checkId: "hsts-preload-eligible", passed: preloadOk, detail: preloadOk ? "HSTS preload criteria met." : `HSTS="${hsts || "absent"}"` });
      }

      const secTxtUrl = new URL("/.well-known/security.txt", validated.url.origin).toString();
      const secTxt = await executeHttpRequestSafely({
        url: secTxtUrl,
        method: "GET",
        headers: {},
        primaryOrigin: validated.url.origin,
        authorization: input.authorization,
        limits: apiLimits,
        timeoutMs: apiLimits.requestTimeoutMs,
        maxResponseBytes: 16 * 1024,
        allowLoopbackForLocalTesting: Boolean(input.options?.allowLoopbackForLocalTesting),
        skipDnsLookup: Boolean(input.options?.skipDnsLookup),
        counters,
      });
      checks.push({
        checkId: "security-txt-present",
        passed: secTxt.status === 200 && /contact\s*:/i.test(secTxt.bodyText),
        detail: `/.well-known/security.txt HTTP ${secTxt.status}`,
      });
    } catch (err) {
      return { agent: this.descriptor, overallStatus: "ERROR", checks, limitations: [], runError: serializeApiError(err) };
    }

    return {
      agent: this.descriptor,
      overallStatus: checks.some((c) => !c.passed) ? "FAIL" : "PASS",
      checks,
      limitations: ["Does not perform raw TLS cipher-suite negotiation or DNSSEC chain validation."],
    };
  }
}

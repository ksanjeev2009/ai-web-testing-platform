/**
 * Live Website Scanner — Real-world multi-agent runner for authorized websites.
 *
 * Unlike raw static fetch() scanners that miss JavaScript-rendered SPAs (React/Next.js/Vue),
 * this runner captures the REAL post-JS rendered DOM, real viewport overflow, real touch-target
 * dimensions, and real console/network errors via Playwright (reusing Agent 1's browser/SSRF
 * safeguards), then feeds real observations straight into:
 *   Agent 1 (Browser), Agent 5 (Performance), Agent 6 (Security/Privacy),
 *   Agent 11 (Accessibility), Agent 12 (SEO), Agent 13 (Broken Links),
 *   Agent 17 (CSS/Layout), Agent 18 (Error Logs), Agent 19 (Transport/DNS),
 *   Agent 21 (Cache/Rate-Limit), Agent 32 (Mobile/Viewport),
 *   Agent 8 (Bug Verification/QA), Agent 9 (Reporting), and Agent 24 (Release Gate).
 *
 * Honest boundaries:
 * - Zero destructive actions, zero brute-forcing, zero high-volume load/DDoS testing.
 * - Requires explicit `authorization.confirmed = true`.
 * - Non-web agents (native Android/iOS, DB, SMTP, LCOV, SQL, webhooks) are NOT fabricated.
 */

import { chromium, type Browser, type BrowserContext } from "playwright-core";
import {
  BrowserTestingAgent,
  createDefaultSmokeTestSuite,
  validateTargetUrl,
  sanitizeText,
  sanitizeUrl,
} from "../../browser-testing/src/index.js";
import { PerformanceTestingAgent } from "../../performance-testing/src/index.js";
import { SecurityPrivacyAgent } from "../../security-privacy/src/index.js";
import { AccessibilityTestingAgent } from "../../accessibility/src/index.js";
import { SeoMetadataAgent } from "../../seo-metadata/src/index.js";
import { BrokenLinkCheckerAgent } from "../../link-checker/src/index.js";
import { CssLayoutAuditAgent } from "../../css-layout-audit/src/index.js";
import { ErrorLogAnalyzerAgent } from "../../error-log-analyzer/src/index.js";
import { DnsTlsAuditAgent } from "../../dns-tls-audit/src/index.js";
import { RateLimitCacheAgent } from "../../rate-limit-check/src/index.js";
import { MobileDeviceTestingAgent, type ViewportSnapshot } from "../../mobile-device-testing/src/index.js";
import { BugVerificationAgent, fromSecurityFinding } from "../../bug-verification/src/index.js";
import { ReportingAgent, type AgentRunInputSummary, type ReportFindingRecord, type ReportResult } from "../../reporting/src/index.js";
import { ReleaseReadinessAgent, type ReleaseReadinessResult } from "../../release-readiness/src/index.js";
import { ApiAgentError, serializeApiError, type ApiSerializedError, type TargetAuthorization } from "../../api-testing/src/index.js";

export interface LiveSiteScanInput {
  targetUrl: string;
  authorization: TargetAuthorization;
  options?: {
    allowLoopbackForLocalTesting?: boolean;
    skipDnsLookup?: boolean;
    skipBrowser?: boolean;
    maxLinks?: number;
    perfSampleCount?: number;
    timeoutMs?: number;
  };
}

export interface CapturedBrowserSnapshot {
  renderedHtml: string;
  inlineCss: string;
  consoleErrors: string[];
  failedNetworkUrls: string[];
  mobileViewport: ViewportSnapshot;
  desktopViewport: ViewportSnapshot;
  finalUrl: string;
}

export interface LiveSiteScanResult {
  targetUrl: string;
  finalUrl: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  renderedViaBrowser: boolean;
  agentsExecuted: AgentRunInputSummary[];
  report?: ReportResult;
  releaseGate?: ReleaseReadinessResult;
  notApplicableAgents: string[];
  honestLimitations: string[];
  runError?: ApiSerializedError;
}

async function captureRenderedDom(
  url: string,
  authorization: TargetAuthorization,
  allowLoopback: boolean,
  skipDnsLookup: boolean,
  timeoutMs: number
): Promise<CapturedBrowserSnapshot> {
  const channel = process.env.BROWSER_CHANNEL !== undefined ? process.env.BROWSER_CHANNEL || undefined : "chrome";
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;

  try {
    browser = await chromium.launch({
      headless: true,
      channel,
      executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
    });
    context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    const origin = new URL(url).origin;
    await page.route("**/*", async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) {
        await route.continue();
        return;
      }
      try {
        await validateTargetUrl(reqUrl, {
          authorization,
          primaryOrigin: origin,
          enforceOriginScope: route.request().isNavigationRequest(),
          allowLoopbackForLocalTesting: allowLoopback,
          skipDnsLookup,
        });
        await route.continue();
      } catch {
        await route.abort("blockedbyclient");
      }
    });

    const consoleErrors: string[] = [];
    const failedNetworkUrls: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(sanitizeText(msg.text(), 200));
    });
    page.on("pageerror", (err) => consoleErrors.push(sanitizeText(err.message, 200)));
    page.on("requestfailed", (req) => failedNetworkUrls.push(sanitizeUrl(req.url())));

    await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs }).catch(async () => {
      await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    });

    const measureViewport = async (device: string, width: number, height: number): Promise<ViewportSnapshot> => {
      await page.setViewportSize({ width, height });
      const data = await page.evaluate(() => {
        const scrollWidth = document.documentElement.scrollWidth || document.body?.scrollWidth || 0;
        const els = Array.from(document.querySelectorAll("a, button, input, select, textarea")).slice(0, 40);
        const touchTargets = els
          .map((el) => {
            const r = el.getBoundingClientRect();
            const label = (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 40);
            return { label, width: Math.round(r.width), height: Math.round(r.height) };
          })
          .filter((t) => t.width > 0 && t.height > 0);
        return { scrollWidth, touchTargets };
      });
      return { device, width, height, scrollWidth: data.scrollWidth, touchTargets: data.touchTargets };
    };

    const desktopViewport = await measureViewport("desktop-1280x720", 1280, 720);
    const mobileViewport = await measureViewport("mobile-375x812", 375, 812);

    const extracted = await page.evaluate(() => {
      const css = Array.from(document.querySelectorAll("style"))
        .map((s) => s.textContent || "")
        .join("\n");
      return {
        html: "<!doctype html>\n" + document.documentElement.outerHTML,
        css,
      };
    });

    return {
      renderedHtml: extracted.html,
      inlineCss: extracted.css,
      consoleErrors: consoleErrors.slice(0, 50),
      failedNetworkUrls: failedNetworkUrls.slice(0, 50),
      mobileViewport,
      desktopViewport,
      finalUrl: page.url(),
    };
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

export async function scanLiveWebsite(input: LiveSiteScanInput): Promise<LiveSiteScanResult> {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const allowLoopback = Boolean(input.options?.allowLoopbackForLocalTesting);
  const skipDnsLookup = Boolean(input.options?.skipDnsLookup);
  const timeoutMs = Math.min(Math.max(input.options?.timeoutMs ?? 15_000, 1000), 60_000);

  const notApplicableAgents = [
    "Native Android/iOS physical device agents (Appium/device-farm not configured)",
    "Live database integrity & SQL migration runners (requires authorized DB/SQL input)",
    "Live SMTP/SMS sending (sandbox-only guarantee)",
    "Distributed high-RPS stress/DDoS testing (bounded safety limits enforced)",
    "Static source-code / LCOV / webhook / i18n dictionary agents (require repo/artifact inputs)",
  ];

  const honestLimitations = [
    "Playwright-rendered DOM audits work accurately on modern SPAs (React/Next.js/Vue), but authenticated dashboards require configured test-account headers/sessions.",
    "Security checks are strictly passive/non-destructive; no active SQLi/XSS exploitation or brute-forcing.",
    "Performance tests measure real single-client latency baselines, p50/p95/p99, and Core Web Vitals (FCP/LCP/CLS), NOT 10,000-RPS distributed load.",
    "Computed color contrast and screen-reader announcements still require human/axe manual accessibility review.",
  ];

  if (!input.authorization?.confirmed) {
    return {
      targetUrl: input.targetUrl,
      finalUrl: input.targetUrl,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      renderedViaBrowser: false,
      agentsExecuted: [],
      notApplicableAgents,
      honestLimitations,
      runError: serializeApiError(
        new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")
      ),
    };
  }

  let validated;
  try {
    validated = await validateTargetUrl(input.targetUrl, {
      authorization: input.authorization,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup,
    });
  } catch (err) {
    return {
      targetUrl: sanitizeUrl(input.targetUrl),
      finalUrl: sanitizeUrl(input.targetUrl),
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      renderedViaBrowser: false,
      agentsExecuted: [],
      notApplicableAgents,
      honestLimitations,
      runError: serializeApiError(err),
    };
  }

  const agentsExecuted: AgentRunInputSummary[] = [];
  const findings: ReportFindingRecord[] = [];
  const targetUrl = validated.url.toString();

  // 1. Capture post-JS rendered DOM + real mobile/desktop viewports + console/network errors
  let snapshot: CapturedBrowserSnapshot | undefined;
  let renderedViaBrowser = false;
  if (!input.options?.skipBrowser) {
    try {
      snapshot = await captureRenderedDom(targetUrl, input.authorization, allowLoopback, skipDnsLookup, timeoutMs);
      renderedViaBrowser = true;
    } catch (err) {
      honestLimitations.push(`Browser DOM capture failed (${sanitizeText(err instanceof Error ? err.message : String(err), 120)}); fell back to raw HTTP checks.`);
    }
  }

  // 2. Agent 1 — Browser smoke test
  if (!input.options?.skipBrowser) {
    const a1 = new BrowserTestingAgent();
    const res = await a1.run({
      targetUrl,
      authorization: input.authorization,
      testCases: createDefaultSmokeTestSuite(),
      limits: { testTimeoutMs: timeoutMs, navigationTimeoutMs: timeoutMs },
      browser: { headless: true, allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
    });
    agentsExecuted.push({
      agentId: a1.descriptor.id,
      agentName: a1.descriptor.name,
      slot: 1,
      status: res.overallStatus,
      durationMs: res.durationMs,
      totalChecks: res.totalTests,
      passedChecks: res.passedTests,
      failedChecks: res.failedTests,
      errorChecks: res.errorTests,
    });
  }

  // 3. Agent 5 — Real Performance baseline (bounded HTTP + real Playwright timings when browser enabled)
  const a5 = new PerformanceTestingAgent();
  const perfSamples = Math.min(Math.max(input.options?.perfSampleCount ?? 3, 1), 10);
  const perfRes = await a5.run({
    targetUrl,
    authorization: input.authorization,
    testCases: [
      {
        id: "http-baseline",
        name: "HTTP Latency Baseline",
        description: "Bounded sequential HTTP latency measurement",
        profile: "sequential-repeat",
        pathOrUrl: new URL(targetUrl).pathname || "/",
        sampleCount: perfSamples,
      },
      ...(!input.options?.skipBrowser
        ? [
            {
              id: "browser-vitals",
              name: "Browser Navigation & Web Vitals",
              description: "Real Playwright load timing, FCP/LCP/CLS, and resource observations",
              profile: "browser-page-load" as const,
              pathOrUrl: new URL(targetUrl).pathname || "/",
            },
          ]
        : []),
    ],
    options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
  });
  agentsExecuted.push({
    agentId: a5.descriptor.id,
    agentName: a5.descriptor.name,
    slot: 5,
    status: perfRes.overallStatus,
    durationMs: perfRes.durationMs,
    totalChecks: perfRes.totalTests,
    passedChecks: perfRes.passedTests,
    failedChecks: perfRes.failedTests,
    errorChecks: perfRes.errorTests,
  });

  // 4. Agent 6 — Real Security & Privacy passive audit
  const a6 = new SecurityPrivacyAgent();
  const secRes = await a6.run({
    targetUrl,
    authorization: input.authorization,
    options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
  });
  agentsExecuted.push({
    agentId: a6.descriptor.id,
    agentName: a6.descriptor.name,
    slot: 6,
    status: secRes.overallStatus,
    durationMs: secRes.durationMs,
    totalChecks: secRes.totalChecks,
    passedChecks: secRes.passedChecks,
    failedChecks: secRes.failedChecks,
    skippedChecks: secRes.skippedChecks,
    errorChecks: secRes.errorChecks,
  });
  for (const f of secRes.findings.filter((x) => x.status === "FAIL")) {
    findings.push({
      id: f.id,
      sourceAgent: a6.descriptor.id,
      title: f.title,
      severity: f.severity,
      confidence: f.confidence,
      target: f.target,
      errorSignature: f.checkId,
      evidence: f.evidence,
      remediation: f.remediation,
    });
  }

  // 5. Agents 11, 12, 13 on RENDERED DOM (when available) else safe HTTP fetch
  const htmlForAudit = snapshot?.renderedHtml;
  const a11 = new AccessibilityTestingAgent();
  const a11Res = await a11.run({
    authorization: input.authorization,
    html: htmlForAudit,
    targetUrl: htmlForAudit ? undefined : targetUrl,
    options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs },
  });
  agentsExecuted.push({ agentId: a11.descriptor.id, agentName: a11.descriptor.name, slot: 11, status: a11Res.overallStatus, totalChecks: Math.max(1, a11Res.totalIssues), failedChecks: a11Res.totalIssues });
  for (const f of a11Res.findings) {
    findings.push({ id: f.id, sourceAgent: a11.descriptor.id, title: f.message, severity: f.severity, confidence: "high", target: targetUrl, errorSignature: f.ruleId, evidence: f.evidence, remediation: f.remediation });
  }

  const a12 = new SeoMetadataAgent();
  const a12Res = await a12.run({
    authorization: input.authorization,
    html: htmlForAudit,
    targetUrl: htmlForAudit ? undefined : targetUrl,
    options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs },
  });
  agentsExecuted.push({ agentId: a12.descriptor.id, agentName: a12.descriptor.name, slot: 12, status: a12Res.overallStatus, totalChecks: Math.max(1, a12Res.findings.length), failedChecks: a12Res.findings.length });

  const a13 = new BrokenLinkCheckerAgent();
  const a13Res = await a13.run({
    targetUrl,
    authorization: input.authorization,
    html: htmlForAudit,
    maxLinks: input.options?.maxLinks ?? 15,
    options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs },
  });
  agentsExecuted.push({ agentId: a13.descriptor.id, agentName: a13.descriptor.name, slot: 13, status: a13Res.overallStatus, totalChecks: a13Res.totalChecked, failedChecks: a13Res.brokenCount });

  // 6. Agent 17 (CSS/Layout), Agent 18 (Error Logs), Agent 32 (Real Mobile/Desktop Viewport Metrics)
  if (snapshot) {
    const a17 = new CssLayoutAuditAgent();
    const a17Res = await a17.run({ authorization: input.authorization, html: snapshot.renderedHtml, css: snapshot.inlineCss });
    agentsExecuted.push({ agentId: a17.descriptor.id, agentName: a17.descriptor.name, slot: 17, status: a17Res.overallStatus, totalChecks: Math.max(1, a17Res.issues.length), failedChecks: a17Res.issues.length });

    const a18 = new ErrorLogAnalyzerAgent();
    const logLines = [
      ...snapshot.consoleErrors.map((e) => `ERROR console: ${e}`),
      ...snapshot.failedNetworkUrls.map((u) => `ERROR network failed: ${u}`),
    ].join("\n");
    const a18Res = await a18.run({ authorization: input.authorization, logText: logLines });
    agentsExecuted.push({ agentId: a18.descriptor.id, agentName: a18.descriptor.name, slot: 18, status: a18Res.overallStatus, totalChecks: Math.max(1, a18Res.errorLineCount), failedChecks: a18Res.errorLineCount });

    const a32 = new MobileDeviceTestingAgent();
    const a32Res = await a32.run({
      authorization: input.authorization,
      mode: "web_viewport",
      snapshots: [snapshot.desktopViewport, snapshot.mobileViewport],
    });
    agentsExecuted.push({ agentId: a32.descriptor.id, agentName: a32.descriptor.name, slot: 32, status: a32Res.overallStatus, totalChecks: 2, failedChecks: a32Res.overflowDevices.length + (a32Res.undersizedTargets.length > 0 ? 1 : 0) });
  }

  // 7. Agent 19 (Transport/security.txt) & Agent 21 (Cache/Rate-limit headers)
  const a19 = new DnsTlsAuditAgent();
  const a19Res = await a19.run({ targetUrl, authorization: input.authorization, options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs } });
  agentsExecuted.push({ agentId: a19.descriptor.id, agentName: a19.descriptor.name, slot: 19, status: a19Res.overallStatus, totalChecks: a19Res.checks.length, failedChecks: a19Res.checks.filter((c) => !c.passed).length });

  const a21 = new RateLimitCacheAgent();
  const a21Res = await a21.run({ targetUrl, authorization: input.authorization, probeCount: 2, options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs } });
  agentsExecuted.push({ agentId: a21.descriptor.id, agentName: a21.descriptor.name, slot: 21, status: a21Res.overallStatus, totalChecks: a21Res.probesSent, passedChecks: a21Res.overallStatus === "PASS" ? a21Res.probesSent : 0 });

  // 8. Agent 8 (QA verification on security findings)
  const qaAgent = new BugVerificationAgent();
  const qaRes = await qaAgent.run({
    authorization: input.authorization,
    findings: secRes.findings.filter((f) => f.status === "FAIL").slice(0, 10).map((f) => fromSecurityFinding(f, secRes.runId)),
  });
  agentsExecuted.push({ agentId: qaAgent.descriptor.id, agentName: qaAgent.descriptor.name, slot: 8, status: qaRes.overallStatus, totalChecks: qaRes.totalFindings });

  // 9. Agent 9 (Consolidated Report)
  const reportAgent = new ReportingAgent();
  const report = await reportAgent.run({
    authorization: input.authorization,
    agentRuns: agentsExecuted,
    findings,
    verificationResult: qaRes,
  });

  // 10. Agent 24 (Release Readiness Gate)
  const gateAgent = new ReleaseReadinessAgent();
  const releaseGate = await gateAgent.run({
    authorization: input.authorization,
    versionLabel: sanitizeUrl(targetUrl),
    criticalFindings: findings.filter((f) => f.severity === "critical").length,
    highFindings: findings.filter((f) => f.severity === "high").length,
    agentStatuses: agentsExecuted.map((a) => ({
      agentId: a.agentId,
      status: a.status === "BLOCKED" || a.status === "NOT_EXECUTED" ? "SKIPPED" : a.status,
    })),
  });

  return {
    targetUrl: sanitizeUrl(targetUrl),
    finalUrl: sanitizeUrl(snapshot?.finalUrl ?? targetUrl),
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    renderedViaBrowser,
    agentsExecuted,
    report,
    releaseGate,
    notApplicableAgents,
    honestLimitations,
  };
}

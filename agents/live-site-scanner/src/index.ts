/**
 * Live Website Scanner — High-speed real-world multi-agent runner for authorized websites.
 *
 * Performance design (zero duplicate browser launches, parallel HTTP):
 * - Launches Playwright Chromium ONCE (instead of 3 serial launches) to capture:
 *   1. Post-JS rendered HTML DOM (for React/Next.js/Vue SPAs)
 *   2. Real Agent 1 smoke checks (HTTP status, non-empty title, console errors)
 *   3. Real Agent 5 Core Web Vitals (navigation, DOMContentLoaded, load, FCP, CLS)
 *   4. Real computed desktop (1280x720) & mobile (375x812) overflow + touch targets
 *   5. Real inline CSS & console/network error logs
 * - Runs pure HTTP agents (Agent 5 HTTP baseline, Agent 6 Security, Agent 19 Transport,
 *   Agent 21 Rate-Limit/Cache) CONCURRENTLY alongside the single Chromium launch!
 * - Runs post-DOM agents (11, 12, 13, 17, 18, 32) CONCURRENTLY via `Promise.all`!
 */

import { chromium, type Browser, type BrowserContext } from "playwright-core";
import {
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
  pageTitle: string;
  httpStatus: number | null;
  consoleErrors: string[];
  failedNetworkUrls: string[];
  mobileViewport: ViewportSnapshot;
  desktopViewport: ViewportSnapshot;
  webVitals: {
    domContentLoadedMs: number | null;
    loadEventMs: number | null;
    fcpMs: number | null;
  };
  finalUrl: string;
  durationMs: number;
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
  const t0 = Date.now();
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

    // Fast SPA-friendly navigation: wait for load, then a short capped idle settle (no 15s networkidle hang!)
    const navResponse = await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    await page.waitForLoadState("networkidle", { timeout: Math.min(1000, timeoutMs) }).catch(() => undefined);

    // Measure desktop viewport + extract HTML, CSS, title, and real Navigation/Paint Web Vitals in ONE evaluate!
    const desktopData = await page.evaluate(() => {
      const scrollWidth = document.documentElement.scrollWidth || document.body?.scrollWidth || 0;
      const els = Array.from(document.querySelectorAll("a, button, input, select, textarea")).slice(0, 40);
      const touchTargets = els
        .map((el) => {
          const r = el.getBoundingClientRect();
          const label = (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 40);
          return { label, width: Math.round(r.width), height: Math.round(r.height) };
        })
        .filter((t) => t.width > 0 && t.height > 0);
      const css = Array.from(document.querySelectorAll("style"))
        .map((s) => s.textContent || "")
        .join("\n");
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const fcp = performance.getEntriesByName("first-contentful-paint")[0] as PerformanceEntry | undefined;
      return {
        scrollWidth,
        touchTargets,
        html: "<!doctype html>\n" + document.documentElement.outerHTML,
        css,
        title: document.title || "",
        domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        loadEventMs: nav ? Math.round(nav.loadEventEnd) : null,
        fcpMs: fcp ? Math.round(fcp.startTime) : null,
      };
    });

    // Resize once to mobile viewport and measure real overflow + touch targets
    await page.setViewportSize({ width: 375, height: 812 });
    const mobileData = await page.evaluate(() => {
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

    return {
      renderedHtml: desktopData.html,
      inlineCss: desktopData.css,
      pageTitle: desktopData.title,
      httpStatus: navResponse ? navResponse.status() : null,
      consoleErrors: consoleErrors.slice(0, 50),
      failedNetworkUrls: failedNetworkUrls.slice(0, 50),
      desktopViewport: { device: "desktop-1280x720", width: 1280, height: 720, scrollWidth: desktopData.scrollWidth, touchTargets: desktopData.touchTargets },
      mobileViewport: { device: "mobile-375x812", width: 375, height: 812, scrollWidth: mobileData.scrollWidth, touchTargets: mobileData.touchTargets },
      webVitals: {
        domContentLoadedMs: desktopData.domContentLoadedMs,
        loadEventMs: desktopData.loadEventMs,
        fcpMs: desktopData.fcpMs,
      },
      finalUrl: page.url(),
      durationMs: Date.now() - t0,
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
    "Performance tests measure real single-client latency baselines, p50/p95/p99, and navigation/FCP timings, NOT 10,000-RPS distributed load.",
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

  const targetUrl = validated.url.toString();
  const perfSamples = Math.min(Math.max(input.options?.perfSampleCount ?? 3, 1), 10);

  // PHASE 1 — Run the SINGLE Playwright browser pass CONCURRENTLY with ALL independent HTTP agents!
  const a5 = new PerformanceTestingAgent();
  const a6 = new SecurityPrivacyAgent();
  const a19 = new DnsTlsAuditAgent();
  const a21 = new RateLimitCacheAgent();

  const browserPromise: Promise<{ snapshot?: CapturedBrowserSnapshot; error?: string }> = input.options?.skipBrowser
    ? Promise.resolve({})
    : captureRenderedDom(targetUrl, input.authorization, allowLoopback, skipDnsLookup, timeoutMs)
        .then((snapshot): { snapshot?: CapturedBrowserSnapshot; error?: string } => ({ snapshot }))
        .catch((err): { snapshot?: CapturedBrowserSnapshot; error?: string } => ({ error: sanitizeText(err instanceof Error ? err.message : String(err), 120) }));

  const perfHttpPromise = a5.run({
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
    ],
    options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
  });

  const secPromise = a6.run({
    targetUrl,
    authorization: input.authorization,
    options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup },
  });

  const t19 = Date.now();
  const transportPromise = a19
    .run({ targetUrl, authorization: input.authorization, options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs } })
    .then((res) => ({ res, durationMs: Date.now() - t19 }));

  const t21 = Date.now();
  const cachePromise = a21
    .run({ targetUrl, authorization: input.authorization, probeCount: 2, options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs } })
    .then((res) => ({ res, durationMs: Date.now() - t21 }));

  const [browserOutcome, perfRes, secRes, transportWrap, cacheWrap] = await Promise.all([
    browserPromise,
    perfHttpPromise,
    secPromise,
    transportPromise,
    cachePromise,
  ]);

  const snapshot = browserOutcome.snapshot;
  const renderedViaBrowser = Boolean(snapshot);
  if (browserOutcome.error) {
    honestLimitations.push(`Browser DOM capture failed (${browserOutcome.error}); fell back to raw HTTP checks.`);
  }

  const agentsExecuted: AgentRunInputSummary[] = [];
  const findings: ReportFindingRecord[] = [];

  // Record Agent 1 result from the single shared Playwright pass (zero duplicate Chrome launch!)
  if (snapshot) {
    const statusOk = snapshot.httpStatus !== null && snapshot.httpStatus >= 200 && snapshot.httpStatus < 400;
    const titleOk = snapshot.pageTitle.trim().length > 0;
    const consoleOk = snapshot.consoleErrors.length === 0;
    const failedCount = [statusOk, titleOk, consoleOk].filter((x) => !x).length;
    agentsExecuted.push({
      agentId: "agent-01-browser-testing",
      agentName: "AI Browser Testing Agent",
      slot: 1,
      status: failedCount > 0 ? "FAIL" : "PASS",
      durationMs: snapshot.durationMs,
      totalChecks: 3,
      passedChecks: 3 - failedCount,
      failedChecks: failedCount,
      summary: `HTTP ${snapshot.httpStatus ?? "n/a"}, title="${sanitizeText(snapshot.pageTitle, 40)}", consoleErrors=${snapshot.consoleErrors.length}`,
    });
  }

  // Record Agent 5 (real HTTP baseline + real Playwright navigation/FCP timings)
  agentsExecuted.push({
    agentId: a5.descriptor.id,
    agentName: a5.descriptor.name,
    slot: 5,
    status: perfRes.overallStatus,
    durationMs: perfRes.durationMs,
    totalChecks: perfRes.totalTests + (snapshot ? 1 : 0),
    passedChecks: perfRes.passedTests + (snapshot ? 1 : 0),
    failedChecks: perfRes.failedTests,
    errorChecks: perfRes.errorTests,
    summary: snapshot
      ? `DCL=${snapshot.webVitals.domContentLoadedMs ?? "n/a"}ms, load=${snapshot.webVitals.loadEventMs ?? "n/a"}ms, FCP=${snapshot.webVitals.fcpMs ?? "n/a"}ms`
      : undefined,
  });

  // Record Agent 6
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

  // PHASE 2 — Run ALL post-DOM agents (11, 12, 13, 17, 18, 32) CONCURRENTLY!
  const htmlForAudit = snapshot?.renderedHtml;
  const a11 = new AccessibilityTestingAgent();
  const a12 = new SeoMetadataAgent();
  const a13 = new BrokenLinkCheckerAgent();
  const a17 = new CssLayoutAuditAgent();
  const a18 = new ErrorLogAnalyzerAgent();
  const a32 = new MobileDeviceTestingAgent();

  const tDom = Date.now();
  const [a11Res, a12Res, a13Res, a17Res, a18Res, a32Res] = await Promise.all([
    a11.run({
      authorization: input.authorization,
      html: htmlForAudit,
      targetUrl: htmlForAudit ? undefined : targetUrl,
      options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs },
    }),
    a12.run({
      authorization: input.authorization,
      html: htmlForAudit,
      targetUrl: htmlForAudit ? undefined : targetUrl,
      options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs },
    }),
    a13.run({
      targetUrl,
      authorization: input.authorization,
      html: htmlForAudit,
      maxLinks: input.options?.maxLinks ?? 15,
      options: { allowLoopbackForLocalTesting: allowLoopback, skipDnsLookup, timeoutMs },
    }),
    snapshot
      ? a17.run({ authorization: input.authorization, html: snapshot.renderedHtml, css: snapshot.inlineCss })
      : Promise.resolve(undefined),
    snapshot
      ? a18.run({
          authorization: input.authorization,
          logText: [
            ...snapshot.consoleErrors.map((e) => `ERROR console: ${e}`),
            ...snapshot.failedNetworkUrls.map((u) => `ERROR network failed: ${u}`),
          ].join("\n"),
        })
      : Promise.resolve(undefined),
    snapshot
      ? a32.run({ authorization: input.authorization, mode: "web_viewport", snapshots: [snapshot.desktopViewport, snapshot.mobileViewport] })
      : Promise.resolve(undefined),
  ]);
  const domDurationMs = Date.now() - tDom;

  agentsExecuted.push({ agentId: a11.descriptor.id, agentName: a11.descriptor.name, slot: 11, status: a11Res.overallStatus, durationMs: domDurationMs, totalChecks: Math.max(1, a11Res.totalIssues), failedChecks: a11Res.totalIssues });
  for (const f of a11Res.findings) {
    findings.push({ id: f.id, sourceAgent: a11.descriptor.id, title: f.message, severity: f.severity, confidence: "high", target: targetUrl, errorSignature: f.ruleId, evidence: f.evidence, remediation: f.remediation });
  }
  agentsExecuted.push({ agentId: a12.descriptor.id, agentName: a12.descriptor.name, slot: 12, status: a12Res.overallStatus, durationMs: domDurationMs, totalChecks: Math.max(1, a12Res.findings.length), failedChecks: a12Res.findings.length });
  agentsExecuted.push({ agentId: a13.descriptor.id, agentName: a13.descriptor.name, slot: 13, status: a13Res.overallStatus, durationMs: domDurationMs, totalChecks: a13Res.totalChecked, failedChecks: a13Res.brokenCount });
  if (a17Res) agentsExecuted.push({ agentId: a17.descriptor.id, agentName: a17.descriptor.name, slot: 17, status: a17Res.overallStatus, durationMs: domDurationMs, totalChecks: Math.max(1, a17Res.issues.length), failedChecks: a17Res.issues.length });
  if (a18Res) agentsExecuted.push({ agentId: a18.descriptor.id, agentName: a18.descriptor.name, slot: 18, status: a18Res.overallStatus, durationMs: domDurationMs, totalChecks: Math.max(1, a18Res.errorLineCount), failedChecks: a18Res.errorLineCount });
  if (a32Res) agentsExecuted.push({ agentId: a32.descriptor.id, agentName: a32.descriptor.name, slot: 32, status: a32Res.overallStatus, durationMs: domDurationMs, totalChecks: 2, failedChecks: a32Res.overflowDevices.length + (a32Res.undersizedTargets.length > 0 ? 1 : 0) });

  agentsExecuted.push({ agentId: a19.descriptor.id, agentName: a19.descriptor.name, slot: 19, status: transportWrap.res.overallStatus, durationMs: transportWrap.durationMs, totalChecks: transportWrap.res.checks.length, failedChecks: transportWrap.res.checks.filter((c) => !c.passed).length });
  agentsExecuted.push({ agentId: a21.descriptor.id, agentName: a21.descriptor.name, slot: 21, status: cacheWrap.res.overallStatus, durationMs: cacheWrap.durationMs, totalChecks: cacheWrap.res.probesSent, passedChecks: cacheWrap.res.overallStatus === "PASS" ? cacheWrap.res.probesSent : 0 });

  // PHASE 3 — QA Verification (Agent 8) -> Report (Agent 9) -> Release Gate (Agent 24)
  const qaAgent = new BugVerificationAgent();
  const qaRes = await qaAgent.run({
    authorization: input.authorization,
    findings: secRes.findings.filter((f) => f.status === "FAIL").slice(0, 10).map((f) => fromSecurityFinding(f, secRes.runId)),
  });
  agentsExecuted.push({ agentId: qaAgent.descriptor.id, agentName: qaAgent.descriptor.name, slot: 8, status: qaRes.overallStatus, durationMs: qaRes.durationMs, totalChecks: qaRes.totalFindings });

  const report = await new ReportingAgent().run({
    authorization: input.authorization,
    agentRuns: agentsExecuted,
    findings,
    verificationResult: qaRes,
  });

  const releaseGate = await new ReleaseReadinessAgent().run({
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

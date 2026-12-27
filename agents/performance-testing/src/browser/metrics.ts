/**
 * Browser page-load & resource performance collector reusing Agent 1's
 * real Playwright lifecycle and SSRF route guard.
 *
 * Strictly reports unavailable metrics (e.g., INP without interaction, or LCP/CLS
 * if unsupported in the navigation context) as `null` plus `unavailableMetrics[]`
 * — NEVER fabricates values or reports unavailable metrics as 0.
 */

import { sanitizeUrl } from "../../../browser-testing/src/index.js";
import {
  closeBrowserSafely,
  createGuardedContext,
  launchIsolatedBrowser,
  type CleanupTracker,
} from "../../../browser-testing/src/browser/lifecycle.js";
import { TestDiagnosticsCollector } from "../../../browser-testing/src/diagnostics/collector.js";
import { resolveRunnerLimits } from "../../../browser-testing/src/test-cases/validation.js";
import type { TargetAuthorization } from "../../../api-testing/src/index.js";
import type { BrowserPerformanceMetrics, PerformanceThresholds, ResourceObservation } from "../types.js";
import { round2 } from "../metrics/calculator.js";

export async function collectBrowserPerformanceMetrics(params: {
  url: string;
  primaryOrigin: string;
  authorization: TargetAuthorization;
  timeoutMs: number;
  maxResponseBytes: number;
  allowLoopbackForLocalTesting: boolean;
  skipDnsLookup: boolean;
  headless: boolean;
  thresholds?: PerformanceThresholds;
}): Promise<BrowserPerformanceMetrics> {
  const {
    url,
    primaryOrigin,
    authorization,
    timeoutMs,
    allowLoopbackForLocalTesting,
    skipDnsLookup,
    headless,
    thresholds,
  } = params;

  const slowThreshold = thresholds?.slowResourceThresholdMs ?? 500;
  const largeThreshold = thresholds?.largeResourceThresholdBytes ?? 256 * 1024;

  const browserLimits = resolveRunnerLimits({
    navigationTimeoutMs: timeoutMs,
    testTimeoutMs: Math.max(timeoutMs * 2, 15_000),
    actionTimeoutMs: 5_000,
    maxRequestsPerTest: 80,
  });

  const tracker: CleanupTracker = {
    browserLaunched: false,
    browserClosed: false,
    contextsOpened: 0,
    contextsClosed: 0,
  };

  const diagnostics = new TestDiagnosticsCollector(browserLimits, ".", { count: 0 });
  const browser = await launchIsolatedBrowser(
    { headless, allowLoopbackForLocalTesting, skipDnsLookup },
    browserLimits,
    tracker
  );

  let guarded: Awaited<ReturnType<typeof createGuardedContext>> | null = null;
  try {
    guarded = await createGuardedContext({
      browser,
      testId: "perf-browser-nav",
      primaryOrigin,
      authorization,
      browserOptions: { headless, allowLoopbackForLocalTesting, skipDnsLookup },
      limits: browserLimits,
      diagnostics,
      tracker,
    });

    const { page, getBlockedNavigationError } = guarded;

    // Install lightweight PerformanceObservers for LCP & CLS before navigation.
    await page.addInitScript(() => {
      (window as any).__perfAudit = { lcp: null as number | null, cls: null as number | null };
      try {
        const lcpObs = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) (window as any).__perfAudit.lcp = last.startTime;
        });
        lcpObs.observe({ type: "largest-contentful-paint", buffered: true });
      } catch {
        // Not supported in this context.
      }
      try {
        let clsTotal = 0;
        let sawEntry = false;
        const clsObs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as Array<{ value?: number; hadRecentInput?: boolean }>) {
            if (!entry.hadRecentInput && typeof entry.value === "number") {
              clsTotal += entry.value;
              sawEntry = true;
            }
          }
          if (sawEntry) (window as any).__perfAudit.cls = clsTotal;
        });
        clsObs.observe({ type: "layout-shift", buffered: true });
      } catch {
        // Not supported in this context.
      }
    });

    const navStart = Date.now();
    await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    const blockedErr = getBlockedNavigationError();
    if (blockedErr) throw blockedErr;
    const wallNavMs = Math.max(0, Date.now() - navStart);

    // Allow a tiny tick for paint/LCP observers to flush buffered entries.
    await page.waitForTimeout(150);

    const raw = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const paintEntries = performance.getEntriesByType("paint");
      const fcpEntry = paintEntries.find((e) => e.name === "first-contentful-paint");
      const resources = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).map((r) => ({
        name: r.name,
        initiatorType: r.initiatorType || "other",
        duration: r.duration,
        transferSize: r.transferSize || r.encodedBodySize || 0,
      }));
      const obs = (window as any).__perfAudit ?? { lcp: null, cls: null };

      return {
        domContentLoadedMs: nav && nav.domContentLoadedEventEnd > 0 ? nav.domContentLoadedEventEnd : null,
        loadEventMs: nav && nav.loadEventEnd > 0 ? nav.loadEventEnd : null,
        fcpMs: fcpEntry ? fcpEntry.startTime : null,
        lcpMs: typeof obs.lcp === "number" ? obs.lcp : null,
        cls: typeof obs.cls === "number" ? obs.cls : null,
        resources,
      };
    });

    const unavailableMetrics: string[] = ["inpMs"];
    if (raw.fcpMs === null) unavailableMetrics.push("fcpMs");
    if (raw.lcpMs === null) unavailableMetrics.push("lcpMs");
    if (raw.cls === null) unavailableMetrics.push("cls");
    if (raw.domContentLoadedMs === null) unavailableMetrics.push("domContentLoadedMs");
    if (raw.loadEventMs === null) unavailableMetrics.push("loadEventMs");

    const seenResourceCounts = new Map<string, number>();
    let totalTransferBytes = 0;
    const slowResources: ResourceObservation[] = [];
    const largeResources: ResourceObservation[] = [];

    for (const r of raw.resources) {
      const safeUrl = sanitizeUrl(r.name);
      seenResourceCounts.set(safeUrl, (seenResourceCounts.get(safeUrl) ?? 0) + 1);
      totalTransferBytes += r.transferSize;
      if (r.duration >= slowThreshold) {
        slowResources.push({
          url: safeUrl,
          initiatorType: r.initiatorType,
          durationMs: round2(r.duration),
          transferBytes: r.transferSize,
        });
      }
      if (r.transferSize >= largeThreshold) {
        largeResources.push({
          url: safeUrl,
          initiatorType: r.initiatorType,
          durationMs: round2(r.duration),
          transferBytes: r.transferSize,
        });
      }
    }

    const duplicateResourceUrls = Array.from(seenResourceCounts.entries())
      .filter(([, count]) => count > 1)
      .map(([resUrl]) => resUrl);

    const diagSnap = diagnostics.toSnapshot();

    await guarded.dispose();
    guarded = null;
    await closeBrowserSafely(browser, tracker);

    return {
      navigationDurationMs: round2(wallNavMs),
      domContentLoadedMs: raw.domContentLoadedMs !== null ? round2(raw.domContentLoadedMs) : null,
      loadEventMs: raw.loadEventMs !== null ? round2(raw.loadEventMs) : null,
      fcpMs: raw.fcpMs !== null ? round2(raw.fcpMs) : null,
      lcpMs: raw.lcpMs !== null ? round2(raw.lcpMs) : null,
      cls: raw.cls !== null ? round2(raw.cls) : null,
      inpMs: null,
      resourceCount: raw.resources.length,
      totalTransferBytes,
      failedResourceCount: diagSnap.networkIssues.filter(
        (n) => n.outcome === "failed" || n.outcome === "http_error"
      ).length,
      duplicateResourceUrls,
      slowResources,
      largeResources,
      consoleErrorCount: diagSnap.consoleErrors.length,
      unavailableMetrics,
      cleanup: { ...tracker },
    };
  } finally {
    if (guarded) {
      await guarded.dispose().catch(() => undefined);
    }
    if (!tracker.browserClosed) {
      await closeBrowserSafely(browser, tracker).catch(() => undefined);
    }
  }
}

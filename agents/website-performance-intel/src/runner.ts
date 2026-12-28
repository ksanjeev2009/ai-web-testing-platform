/**
 * Real Playwright Chromium instrumentation runner for Agent 38.
 * Captures DNS, TCP, TLS, TTFB, download, DCL, load, FCP, LCP, CLS, long tasks,
 * resource sizes/render-blocking/repeats/failures, and JS heap (when available).
 */

import { randomUUID } from "node:crypto";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { sanitizeUrl, validateTargetUrl } from "../../browser-testing/src/index.js";
import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import { diagnoseBottlenecks } from "./diagnosis.js";
import { comparePerfIntelRuns } from "./compare.js";
import type {
  AgentDescriptor,
  PerfIntelInput,
  PerfIntelRepetitionSample,
  PerfIntelRunResult,
  ResourceTimingEntry,
} from "./types.js";

export const WEBSITE_PERF_INTEL_DESCRIPTOR: AgentDescriptor = {
  id: "agent-38-website-performance-intel",
  name: "Website Bottleneck, Performance & Latency Intelligence Agent",
  version: "1.0.0",
  slot: 38,
  description:
    "Instruments an authorized target website via Playwright to capture DNS/TCP/TLS/TTFB/FCP/LCP/CLS/long-tasks, slow/repeated/failed resources, cold/warm cache comparisons, and evidence-backed bottleneck diagnosis.",
  capabilities: [
    "full-navigation-latency-breakdown",
    "core-web-vitals-and-long-tasks",
    "cold-and-warm-cache-runs",
    "baseline-regression-comparison",
    "evidence-based-bottleneck-diagnosis",
  ],
};

function buildErrorResult(input: PerfIntelInput, runId: string, startedAt: string, t0: number, err: unknown): PerfIntelRunResult {
  return {
    schemaVersion: "1.0.0",
    runId,
    agent: WEBSITE_PERF_INTEL_DESCRIPTOR,
    targetUrl: input.targetUrl,
    finalUrl: input.targetUrl,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    overallStatus: "ERROR",
    environment: {
      browser: process.env.BROWSER_CHANNEL || "chromium",
      viewport: input.viewport ?? { width: 1280, height: 720 },
      cacheMode: input.cacheMode ?? "cold",
      measurementType: "synthetic_lab",
    },
    repetitionsExecuted: 0,
    samples: [],
    summaryMetrics: {
      medianTtfbMs: null,
      p95TtfbMs: null,
      medianLoadMs: null,
      p95LoadMs: null,
      medianFcpMs: null,
      medianLcpMs: null,
      medianCls: null,
      maxLongTaskBlockingMs: 0,
      maxTransferBytes: 0,
      maxRequestCount: 0,
    },
    findings: [],
    limitations: ["Run did not execute due to validation or authorization failure."],
    runError: serializeApiError(err),
  };
}

export async function runWebsitePerformanceIntelligence(
  input: PerfIntelInput
): Promise<PerfIntelRunResult> {
  const runId = input.runId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const viewport = input.viewport ?? { width: 1280, height: 720 };
  const cacheMode = input.cacheMode ?? "cold";
  const repetitions = Math.min(Math.max(Math.floor(input.repetitions ?? 1), 1), 5);
  const timeoutMs = Math.min(Math.max(input.options?.timeoutMs ?? 15_000, 1000), 60_000);
  const allowLoopback = Boolean(input.options?.allowLoopbackForLocalTesting);
  const skipDnsLookup = Boolean(input.options?.skipDnsLookup);

  if (!input.authorization?.confirmed) {
    return buildErrorResult(
      input,
      runId,
      startedAt,
      t0,
      new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")
    );
  }

  let validated;
  try {
    validated = await validateTargetUrl(input.targetUrl, {
      authorization: input.authorization,
      allowLoopbackForLocalTesting: allowLoopback,
      skipDnsLookup,
    });
  } catch (err) {
    return buildErrorResult(input, runId, startedAt, t0, err);
  }

  const targetUrl = validated.url.toString();
  const channel = process.env.BROWSER_CHANNEL !== undefined ? process.env.BROWSER_CHANNEL || undefined : "chrome";
  let browser: Browser | undefined;
  let sharedContext: BrowserContext | undefined;
  const samples: PerfIntelRepetitionSample[] = [];
  let finalUrl = targetUrl;

  try {
    browser = await chromium.launch({
      headless: true,
      channel,
      executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
    });

    if (cacheMode === "warm") {
      sharedContext = await browser.newContext({ viewport });
    }

    for (let rep = 1; rep <= repetitions; rep++) {
      const ctx = cacheMode === "cold" ? await browser.newContext({ viewport }) : sharedContext!;
      const page = await ctx.newPage();
      page.setDefaultTimeout(timeoutMs);

      try {
        // Strict SSRF route guard on every request inside target page
        await page.route("**/*", async (route) => {
          const reqUrl = route.request().url();
          if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) {
            await route.continue();
            return;
          }
          try {
            await validateTargetUrl(reqUrl, {
              authorization: input.authorization,
              primaryOrigin: validated.url.origin,
              enforceOriginScope: route.request().isNavigationRequest(),
              allowLoopbackForLocalTesting: allowLoopback,
              skipDnsLookup,
            });
            await route.continue();
          } catch {
            await route.abort("blockedbyclient");
          }
        });

        // Install PerformanceObservers BEFORE navigation to capture LCP, CLS, Long Tasks, and LoAF accurately
        await page.addInitScript(() => {
          const w = window as unknown as Record<string, unknown>;
          const obsData = {
            lcp: null as number | null,
            cls: 0,
            longTaskCount: 0,
            longTaskBlockingMs: 0,
            loafCount: 0,
            loafBlockingMs: 0,
          };
          const observers: {
            longtask?: PerformanceObserver;
            loaf?: PerformanceObserver;
            lcp?: PerformanceObserver;
            cls?: PerformanceObserver;
          } = {};
          w.__perfObs = obsData;
          w.__perfObservers = observers;
          try {
            const o = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) obsData.lcp = Math.round(entry.startTime);
            });
            o.observe({ type: "largest-contentful-paint", buffered: true });
            observers.lcp = o;
          } catch {}
          try {
            const o = new PerformanceObserver((list) => {
              for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) {
                if (!entry.hadRecentInput) obsData.cls += entry.value ?? 0;
              }
            });
            o.observe({ type: "layout-shift", buffered: true });
            observers.cls = o;
          } catch {}
          try {
            const o = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                obsData.longTaskCount += 1;
                obsData.longTaskBlockingMs += Math.max(0, Math.round(entry.duration - 50));
              }
            });
            try {
              o.observe({ type: "longtask", buffered: true });
            } catch {
              o.observe({ entryTypes: ["longtask"] });
            }
            observers.longtask = o;
          } catch {}
          try {
            const o = new PerformanceObserver((list) => {
              for (const entry of list.getEntries() as Array<PerformanceEntry & { blockingDuration?: number }>) {
                const bd = Math.round(entry.blockingDuration ?? Math.max(0, entry.duration - 50));
                if (bd > 0) {
                  obsData.loafCount += 1;
                  obsData.loafBlockingMs += bd;
                }
              }
            });
            o.observe({ type: "long-animation-frame", buffered: true });
            observers.loaf = o;
          } catch {}
        });

        let failedResourceCount = 0;
        let consoleErrorCount = 0;
        page.on("requestfailed", () => { failedResourceCount += 1; });
        page.on("response", (res) => { if (res.status() >= 400) failedResourceCount += 1; });
        page.on("console", (msg) => { if (msg.type() === "error") consoleErrorCount += 1; });
        page.on("pageerror", () => { consoleErrorCount += 1; });

        await page.goto(targetUrl, { waitUntil: "load", timeout: timeoutMs });
        // Flush pending LCP, longtask, and long-animation-frame entries by yielding through
        // two animation frames (bounded by a 250ms timeout so throttled pages never hang).
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 250);
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  clearTimeout(t);
                  resolve();
                })
              );
            })
        );
        finalUrl = page.url();

        const collected = await page.evaluate(() => {
          const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
          const fcp = performance.getEntriesByName("first-contentful-paint")[0] as PerformanceEntry | undefined;
          const resources = performance.getEntriesByType("resource") as Array<PerformanceResourceTiming & { renderBlockingStatus?: string }>;
          const w = window as unknown as {
            __perfObs?: {
              lcp: number | null;
              cls: number;
              longTaskCount: number;
              longTaskBlockingMs: number;
              loafCount: number;
              loafBlockingMs: number;
            };
            __perfObservers?: {
              longtask?: PerformanceObserver;
              loaf?: PerformanceObserver;
              lcp?: PerformanceObserver;
              cls?: PerformanceObserver;
            };
          };
          const obs = w.__perfObs ?? {
            lcp: null,
            cls: 0,
            longTaskCount: 0,
            longTaskBlockingMs: 0,
            loafCount: 0,
            loafBlockingMs: 0,
          };
          const observers = w.__perfObservers;
          if (observers?.lcp) {
            for (const entry of observers.lcp.takeRecords()) obs.lcp = Math.round(entry.startTime);
          }
          if (observers?.cls) {
            for (const entry of observers.cls.takeRecords() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) {
              if (!entry.hadRecentInput) obs.cls += entry.value ?? 0;
            }
          }
          if (observers?.longtask) {
            for (const entry of observers.longtask.takeRecords()) {
              obs.longTaskCount += 1;
              obs.longTaskBlockingMs += Math.max(0, Math.round(entry.duration - 50));
            }
          }
          if (observers?.loaf) {
            for (const entry of observers.loaf.takeRecords() as Array<PerformanceEntry & { blockingDuration?: number }>) {
              const bd = Math.round(entry.blockingDuration ?? Math.max(0, entry.duration - 50));
              if (bd > 0) {
                obs.loafCount += 1;
                obs.loafBlockingMs += bd;
              }
            }
          }
          const finalLongTaskCount = obs.longTaskCount > 0 ? obs.longTaskCount : obs.loafCount;
          const finalLongTaskBlockingMs = obs.longTaskBlockingMs > 0 ? obs.longTaskBlockingMs : obs.loafBlockingMs;
          const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
          const urlCounts = new Map<string, number>();
          let totalTransferBytes = 0;
          const resList = resources.map((r) => {
            totalTransferBytes += r.transferSize || 0;
            urlCounts.set(r.name, (urlCounts.get(r.name) ?? 0) + 1);
            return {
              url: r.name,
              initiatorType: r.initiatorType,
              durationMs: Math.round(r.duration),
              transferBytes: r.transferSize || 0,
              renderBlocking: r.renderBlockingStatus === "blocking",
            };
          });
          const repeated = Array.from(urlCounts.entries())
            .filter(([, count]) => count > 1)
            .map(([url]) => url);

          return {
            latency: {
              dnsLookupMs: nav && nav.domainLookupStart > 0 && nav.domainLookupEnd >= nav.domainLookupStart ? Math.round(nav.domainLookupEnd - nav.domainLookupStart) : null,
              tcpConnectMs: nav && nav.connectStart > 0 && nav.connectEnd >= nav.connectStart ? Math.round(nav.connectEnd - nav.connectStart) : null,
              tlsHandshakeMs: nav && nav.secureConnectionStart > 0 && nav.connectEnd >= nav.secureConnectionStart ? Math.round(nav.connectEnd - nav.secureConnectionStart) : null,
              requestToResponseMs: nav && nav.requestStart > 0 && nav.responseStart >= nav.requestStart ? Math.round(nav.responseStart - nav.requestStart) : null,
              ttfbMs: nav ? Math.round(nav.responseStart) : null,
              downloadMs: nav && nav.responseStart > 0 && nav.responseEnd >= nav.responseStart ? Math.round(nav.responseEnd - nav.responseStart) : null,
              domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
              loadEventMs: nav ? Math.round(nav.loadEventEnd) : null,
              source: "synthetic_lab_browser" as const,
            },
            vitals: {
              fcpMs: fcp ? Math.round(fcp.startTime) : null,
              lcpMs: obs.lcp,
              cls: Math.round(obs.cls * 1000) / 1000,
              inpMs: null, // Requires real user interactions (CrUX/field data)
              longTaskCount: finalLongTaskCount,
              longTaskBlockingMs: finalLongTaskBlockingMs,
              usedJsHeapBytes: mem ? mem.usedJSHeapSize : null,
            },
            requestCount: resources.length + 1,
            totalTransferBytes: totalTransferBytes + (nav?.transferSize || 0),
            repeatedResourceUrls: repeated.slice(0, 20),
            slowestResources: resList.sort((a, b) => b.durationMs - a.durationMs).slice(0, 10),
          };
        });

        samples.push({
          repetition: rep,
          latency: collected.latency,
          vitals: collected.vitals,
          requestCount: collected.requestCount,
          totalTransferBytes: collected.totalTransferBytes,
          failedResourceCount,
          repeatedResourceUrls: collected.repeatedResourceUrls,
          consoleErrorCount,
          slowestResources: collected.slowestResources as ResourceTimingEntry[],
        });
      } finally {
        await page.close().catch(() => undefined);
        if (cacheMode === "cold") await ctx.close().catch(() => undefined);
      }
    }
  } catch (err) {
    return buildErrorResult(input, runId, startedAt, t0, err);
  } finally {
    await sharedContext?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }

  const { summaryMetrics, findings } = diagnoseBottlenecks({
    targetUrl: sanitizeUrl(finalUrl),
    samples,
    budgets: input.budgets,
    backendTelemetry: input.backendTelemetry,
  });

  const baselineComparison = input.baselineRun
    ? comparePerfIntelRuns({ environment: { browser: channel || "chromium", viewport, cacheMode, measurementType: "synthetic_lab" }, summaryMetrics }, input.baselineRun)
    : undefined;

  const hasBlocking =
    findings.some((f) => f.severity === "critical" || f.severity === "high") ||
    baselineComparison?.verdict === "regressed";

  return {
    schemaVersion: "1.0.0",
    runId,
    agent: WEBSITE_PERF_INTEL_DESCRIPTOR,
    targetUrl: sanitizeUrl(targetUrl),
    finalUrl: sanitizeUrl(finalUrl),
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    overallStatus: hasBlocking ? "FAIL" : "PASS",
    environment: {
      browser: channel || "chromium",
      viewport,
      cacheMode,
      measurementType: "synthetic_lab",
    },
    repetitionsExecuted: samples.length,
    samples,
    summaryMetrics,
    findings,
    baselineComparison,
    limitations: [
      "Synthetic lab measurements collected via headless Playwright Chromium (NOT real-user CrUX field data).",
      "INP is reported as null because valid INP requires real user interactions.",
      "Private backend/database bottlenecks are NOT inferred from public URLs; supply authorized backendTelemetry when available.",
      "Cross-origin resources without Timing-Allow-Origin may hide detailed DNS/TCP/TLS/download timings.",
    ],
  };
}

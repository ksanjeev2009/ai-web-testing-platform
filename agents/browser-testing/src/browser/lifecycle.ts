/**
 * Playwright browser lifecycle manager with strict isolation,
 * request/redirect URL validation, and guaranteed cleanup.
 */

import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright-core";
import {
  BrowserAgentError,
  type BrowserOptions,
  type BrowserRunHooks,
  type ResolvedRunnerLimits,
  type TargetAuthorization,
} from "../types.js";
import { validateTargetUrl } from "../security/url-validator.js";
import { TestDiagnosticsCollector } from "../diagnostics/collector.js";

export interface CleanupTracker {
  browserLaunched: boolean;
  browserClosed: boolean;
  contextsOpened: number;
  contextsClosed: number;
}

export interface ContextGuardResult {
  context: BrowserContext;
  page: Page;
  getBlockedNavigationError: () => BrowserAgentError | null;
  dispose: () => Promise<void>;
}

const DEFAULT_USER_AGENT = "AI-WebTesting-BrowserAgent/0.1 (+authorized-testing-only)";

function resolveBrowserChannel(options: BrowserOptions): "chrome" | "msedge" | "chromium" | undefined {
  if (options.executablePath) return undefined;
  if (options.channel) return options.channel;
  const envChannel = process.env.BROWSER_CHANNEL?.trim();
  if (envChannel === "chrome" || envChannel === "msedge" || envChannel === "chromium") {
    return envChannel;
  }
  return "chrome";
}

export async function launchIsolatedBrowser(
  options: BrowserOptions,
  limits: ResolvedRunnerLimits,
  tracker: CleanupTracker,
  hooks?: BrowserRunHooks
): Promise<Browser> {
  const headless =
    options.headless ??
    (process.env.BROWSER_HEADLESS ? process.env.BROWSER_HEADLESS !== "false" : true);
  const executablePath = options.executablePath || process.env.BROWSER_EXECUTABLE_PATH || undefined;
  const channel = resolveBrowserChannel(options);

  const launchArgs = [
    "--disable-dev-shm-usage",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-translate",
    "--no-first-run",
    "--disable-default-apps",
  ];

  try {
    const browser = await chromium.launch({
      headless,
      channel,
      executablePath,
      timeout: Math.max(15000, limits.navigationTimeoutMs),
      args: launchArgs,
    });
    tracker.browserLaunched = true;
    hooks?.onBrowserLaunched?.();
    return browser;
  } catch (primaryError) {
    // If default channel ("chrome") isn't installed, fall back once to Playwright's bundled Chromium.
    if (channel && !options.channel && !executablePath) {
      try {
        const browser = await chromium.launch({
          headless,
          timeout: Math.max(15000, limits.navigationTimeoutMs),
          args: launchArgs,
        });
        tracker.browserLaunched = true;
        hooks?.onBrowserLaunched?.();
        return browser;
      } catch (fallbackError) {
        throw new BrowserAgentError(
          "BROWSER_LAUNCH_FAILED",
          "Could not launch Chrome or Playwright Chromium. Install Chrome or run `npx playwright-core install chromium`.",
          { cause: fallbackError }
        );
      }
    }
    throw new BrowserAgentError(
      "BROWSER_LAUNCH_FAILED",
      `Failed to launch browser${channel ? ` (channel=${channel})` : ""}.`,
      { cause: primaryError }
    );
  }
}

export async function closeBrowserSafely(
  browser: Browser | null,
  tracker: CleanupTracker,
  hooks?: BrowserRunHooks
): Promise<void> {
  if (!browser) return;
  try {
    await browser.close();
  } finally {
    tracker.browserClosed = true;
    hooks?.onBrowserClosed?.();
  }
}

export async function createGuardedContext(params: {
  browser: Browser;
  testId: string;
  primaryOrigin: string;
  authorization: TargetAuthorization;
  browserOptions: BrowserOptions;
  limits: ResolvedRunnerLimits;
  diagnostics: TestDiagnosticsCollector;
  tracker: CleanupTracker;
  hooks?: BrowserRunHooks;
}): Promise<ContextGuardResult> {
  const {
    browser,
    testId,
    primaryOrigin,
    authorization,
    browserOptions,
    limits,
    diagnostics,
    tracker,
    hooks,
  } = params;

  const context = await browser.newContext({
    viewport: browserOptions.viewport ?? { width: 1280, height: 720 },
    userAgent: browserOptions.userAgent ?? DEFAULT_USER_AGENT,
    ignoreHTTPSErrors: browserOptions.ignoreHTTPSErrors ?? false,
    acceptDownloads: false,
    serviceWorkers: "block",
    javaScriptEnabled: true,
    bypassCSP: false,
  });

  tracker.contextsOpened += 1;
  hooks?.onContextOpened?.(testId);

  let blockedNavigationError: BrowserAgentError | null = null;
  let redirectCount = 0;

  const handleRoute = async (route: Route): Promise<void> => {
    const request = route.request();
    const requestUrl = request.url();
    const isNavigation = request.isNavigationRequest();
    const isMainFrameNav = isNavigation && request.frame() === page.mainFrame();

    // Allow harmless inline data/blob sub-resources (e.g., SVG favicons/data URLs) — never main-frame navigations.
    if (!isMainFrameNav && (requestUrl.startsWith("data:") || requestUrl.startsWith("blob:"))) {
      await route.continue();
      return;
    }

    // Track redirects
    if (request.redirectedFrom()) {
      redirectCount += 1;
      diagnostics.redirectsFollowed = redirectCount;
      if (redirectCount > limits.maxRedirects) {
        diagnostics.blockedRequests += 1;
        const limitErr = new BrowserAgentError(
          "REDIRECT_BLOCKED",
          `Redirect limit exceeded (max ${limits.maxRedirects}).`
        );
        if (isMainFrameNav && !blockedNavigationError) {
          blockedNavigationError = limitErr;
        }
        diagnostics.recordNetworkIssue({
          url: requestUrl,
          method: request.method(),
          resourceType: request.resourceType(),
          outcome: "blocked_limit",
          reason: limitErr.message,
        });
        await route.abort("blockedbyclient");
        return;
      }
    }

    // Enforce request budget
    if (diagnostics.requestsSent >= limits.maxRequestsPerTest) {
      diagnostics.blockedRequests += 1;
      const limitErr = new BrowserAgentError(
        "REQUEST_LIMIT_EXCEEDED",
        `Request limit exceeded for test "${testId}" (max ${limits.maxRequestsPerTest}).`
      );
      if (isMainFrameNav && !blockedNavigationError) {
        blockedNavigationError = limitErr;
      }
      diagnostics.recordNetworkIssue({
        url: requestUrl,
        method: request.method(),
        resourceType: request.resourceType(),
        outcome: "blocked_limit",
        reason: limitErr.message,
      });
      await route.abort("blockedbyclient");
      return;
    }

    // Validate every navigation and sub-resource URL against SSRF/safety policies.
    const enforceOriginScope =
      isNavigation || browserOptions.allowCrossOriginSubresources === false;

    try {
      await validateTargetUrl(requestUrl, {
        authorization,
        primaryOrigin,
        enforceOriginScope,
        allowLoopbackForLocalTesting: browserOptions.allowLoopbackForLocalTesting,
        skipDnsLookup: browserOptions.skipDnsLookup,
        contextLabel: request.redirectedFrom()
          ? "redirect target"
          : isNavigation
            ? "navigation URL"
            : "sub-resource URL",
      });
    } catch (err) {
      diagnostics.blockedRequests += 1;
      const safeErr =
        err instanceof BrowserAgentError
          ? err
          : new BrowserAgentError("TARGET_BLOCKED", "Request blocked by target safety policy.", {
              cause: err,
            });
      if (isMainFrameNav && !blockedNavigationError) {
        blockedNavigationError = safeErr;
      }
      diagnostics.recordNetworkIssue({
        url: requestUrl,
        method: request.method(),
        resourceType: request.resourceType(),
        outcome: "blocked_security",
        reason: safeErr.message,
      });
      await route.abort("blockedbyclient");
      return;
    }

    diagnostics.requestsSent += 1;

    // For navigation requests (main frame and iframes), fetch without auto-following redirects
    // so every server-side 3xx Location hop is validated BEFORE Chromium contacts the target.
    if (isNavigation) {
      try {
        const fetched = await route.fetch({
          maxRedirects: 0,
          timeout: limits.navigationTimeoutMs,
        });
        const status = fetched.status();
        if (status >= 300 && status < 400) {
          let hopStatus = status;
          let hopLocation = fetched.headers()["location"];
          let hopBaseUrl = requestUrl;
          let hopCount = redirectCount;

          while (hopStatus >= 300 && hopStatus < 400 && hopLocation) {
            hopCount += 1;
            diagnostics.redirectsFollowed = hopCount;
            if (hopCount > limits.maxRedirects) {
              diagnostics.blockedRequests += 1;
              const limitErr = new BrowserAgentError(
                "REDIRECT_BLOCKED",
                `Redirect limit exceeded (max ${limits.maxRedirects}).`
              );
              if (isMainFrameNav && !blockedNavigationError) {
                blockedNavigationError = limitErr;
              }
              diagnostics.recordNetworkIssue({
                url: hopLocation,
                method: "GET",
                resourceType: request.resourceType(),
                status: hopStatus,
                outcome: "blocked_limit",
                reason: limitErr.message,
              });
              await route.abort("blockedbyclient");
              return;
            }

            let resolvedNext: string;
            try {
              resolvedNext = new URL(hopLocation, hopBaseUrl).toString();
            } catch {
              resolvedNext = hopLocation;
            }

            try {
              await validateTargetUrl(resolvedNext, {
                authorization,
                primaryOrigin,
                enforceOriginScope: true,
                allowLoopbackForLocalTesting: browserOptions.allowLoopbackForLocalTesting,
                skipDnsLookup: browserOptions.skipDnsLookup,
                contextLabel: "redirect target",
              });
            } catch (err) {
              diagnostics.blockedRequests += 1;
              const safeErr =
                err instanceof BrowserAgentError
                  ? err
                  : new BrowserAgentError(
                      "REDIRECT_BLOCKED",
                      "Redirect target blocked by target safety policy.",
                      { cause: err }
                    );
              if (isMainFrameNav && !blockedNavigationError) {
                blockedNavigationError = safeErr;
              }
              diagnostics.recordNetworkIssue({
                url: resolvedNext,
                method: "GET",
                resourceType: request.resourceType(),
                status: hopStatus,
                outcome: "blocked_security",
                reason: safeErr.message,
              });
              await route.abort("blockedbyclient");
              return;
            }

            // Only pre-flight further hops for safe GET/HEAD redirects to catch chained SSRF.
            if (request.method() !== "GET" && request.method() !== "HEAD") {
              break;
            }
            if (diagnostics.requestsSent >= limits.maxRequestsPerTest) {
              diagnostics.blockedRequests += 1;
              const limitErr = new BrowserAgentError(
                "REQUEST_LIMIT_EXCEEDED",
                `Request limit exceeded for test "${testId}" (max ${limits.maxRequestsPerTest}).`
              );
              if (isMainFrameNav && !blockedNavigationError) {
                blockedNavigationError = limitErr;
              }
              await route.abort("blockedbyclient");
              return;
            }

            diagnostics.requestsSent += 1;
            const hopResponse = await context.request.get(resolvedNext, {
              maxRedirects: 0,
              timeout: limits.navigationTimeoutMs,
              failOnStatusCode: false,
            });
            try {
              hopStatus = hopResponse.status();
              hopLocation = hopResponse.headers()["location"];
              hopBaseUrl = resolvedNext;
            } finally {
              await hopResponse.dispose().catch(() => undefined);
            }
          }
          redirectCount = hopCount;
        }
        await route.fulfill({ response: fetched });
        return;
      } catch (fetchErr) {
        if (fetchErr instanceof Error && /timeout/i.test(fetchErr.message)) {
          await route.abort("timedout");
          return;
        }
        await route.abort("failed");
        return;
      }
    }

    await route.continue();
  };

  const page = await context.newPage();
  page.setDefaultNavigationTimeout(limits.navigationTimeoutMs);
  page.setDefaultTimeout(limits.actionTimeoutMs);

  // Block native dialogs so alerts/confirms never hang headless execution.
  page.on("dialog", async (dialog) => {
    try {
      await dialog.dismiss();
    } catch {
      // Ignore already-dismissed dialog errors.
    }
  });

  // Collect console errors and uncaught page errors.
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      diagnostics.recordConsoleError("error", msg.text(), msg.location()?.url);
    }
  });

  page.on("pageerror", (error) => {
    diagnostics.recordConsoleError("pageerror", error.message);
  });

  page.on("requestfailed", (request) => {
    const failureText = request.failure()?.errorText ?? "request failed";
    // Avoid duplicating entries already recorded as blocked_security/blocked_limit.
    if (failureText === "net::ERR_BLOCKED_BY_CLIENT") {
      return;
    }
    diagnostics.recordNetworkIssue({
      url: request.url(),
      method: request.method(),
      resourceType: request.resourceType(),
      outcome: "failed",
      reason: failureText,
    });
  });

  page.on("response", (response) => {
    const status = response.status();
    if (status >= 400) {
      diagnostics.recordNetworkIssue({
        url: response.url(),
        method: response.request().method(),
        resourceType: response.request().resourceType(),
        status,
        outcome: "http_error",
        reason: `HTTP ${status} ${response.statusText()}`.trim(),
      });
    }
  });

  await context.route("**/*", handleRoute);

  let disposed = false;
  const dispose = async (): Promise<void> => {
    if (disposed) return;
    disposed = true;
    try {
      await context.close();
    } finally {
      tracker.contextsClosed += 1;
      hooks?.onContextClosed?.(testId);
    }
  };

  return {
    context,
    page,
    getBlockedNavigationError: () => blockedNavigationError,
    dispose,
  };
}

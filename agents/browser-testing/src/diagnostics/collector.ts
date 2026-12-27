/**
 * Diagnostic collector: console errors, page errors, network issues,
 * bounded screenshots, and safe error serialization.
 */

import fs from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright-core";
import {
  BrowserAgentError,
  type AgentErrorCode,
  type ConsoleErrorEntry,
  type DiagnosticInfo,
  type NetworkEventSummary,
  type ResolvedRunnerLimits,
  type ScreenshotReference,
  type SerializedAgentError,
} from "../types.js";
import { sanitizeText, sanitizeUrl, toSafeFilename } from "./redactor.js";

export function serializeAgentError(
  err: unknown,
  fallbackCode: AgentErrorCode = "UNEXPECTED_ERROR",
  maxLength = 500
): SerializedAgentError {
  if (err instanceof BrowserAgentError) {
    const sanitizedDetails = err.details
      ? Object.fromEntries(
          Object.entries(err.details).map(([key, value]) => [
            key,
            typeof value === "string" ? sanitizeText(value, maxLength) : value,
          ])
        )
      : undefined;
    return {
      code: err.code,
      message: sanitizeText(err.message, maxLength),
      retryable: err.retryable,
      stack: err.stack ? sanitizeText(err.stack, 1500) : undefined,
      details: sanitizedDetails,
    };
  }

  if (err instanceof Error) {
    const inferredCode: AgentErrorCode =
      err.name === "TimeoutError" || /timeout/i.test(err.message)
        ? "NAVIGATION_TIMEOUT"
        : fallbackCode;
    return {
      code: inferredCode,
      message: sanitizeText(err.message, maxLength),
      retryable: inferredCode === "NAVIGATION_TIMEOUT",
      stack: err.stack ? sanitizeText(err.stack, 1500) : undefined,
    };
  }

  return {
    code: fallbackCode,
    message: sanitizeText(String(err), maxLength),
    retryable: false,
  };
}

export class TestDiagnosticsCollector {
  private readonly limits: ResolvedRunnerLimits;
  private readonly consoleErrors: ConsoleErrorEntry[] = [];
  private readonly networkIssues: NetworkEventSummary[] = [];
  private readonly screenshots: ScreenshotReference[] = [];
  private readonly runArtifactsDir: string;
  private readonly screenshotBudgetRef: { count: number };

  finalUrl?: string;
  pageTitle?: string;
  httpStatus: number | null = null;
  requestsSent = 0;
  redirectsFollowed = 0;
  blockedRequests = 0;

  constructor(
    limits: ResolvedRunnerLimits,
    runArtifactsDir: string,
    screenshotBudgetRef: { count: number }
  ) {
    this.limits = limits;
    this.runArtifactsDir = runArtifactsDir;
    this.screenshotBudgetRef = screenshotBudgetRef;
  }

  recordConsoleError(level: ConsoleErrorEntry["level"], text: string, sourceUrl?: string): void {
    if (this.consoleErrors.length >= this.limits.maxConsoleEntriesPerTest) {
      return;
    }
    this.consoleErrors.push({
      level,
      text: sanitizeText(text, this.limits.maxTextSnippetLength),
      sourceUrl: sourceUrl ? sanitizeUrl(sourceUrl) : undefined,
      timestamp: new Date().toISOString(),
    });
  }

  recordNetworkIssue(entry: Omit<NetworkEventSummary, "url" | "reason"> & { url: string; reason: string }): void {
    if (this.networkIssues.length >= 50) {
      return;
    }
    this.networkIssues.push({
      url: sanitizeUrl(entry.url),
      method: entry.method,
      resourceType: entry.resourceType,
      status: entry.status,
      outcome: entry.outcome,
      reason: sanitizeText(entry.reason, 200),
    });
  }

  getConsoleErrors(): readonly ConsoleErrorEntry[] {
    return this.consoleErrors;
  }

  getBlockingConsoleErrors(): ConsoleErrorEntry[] {
    return this.consoleErrors.filter((entry) => entry.level === "error" || entry.level === "pageerror");
  }

  async captureScreenshot(
    page: Page,
    testId: string,
    reason: ScreenshotReference["reason"]
  ): Promise<ScreenshotReference | null> {
    if (this.screenshotBudgetRef.count >= this.limits.maxScreenshotsPerRun) {
      return null;
    }
    if (page.isClosed()) {
      return null;
    }

    try {
      await fs.mkdir(this.runArtifactsDir, { recursive: true });
      const fileName = `${toSafeFilename(testId)}-${reason}-${Date.now()}.png`;
      const fullPath = path.join(this.runArtifactsDir, fileName);
      const buffer = await page.screenshot({
        fullPage: false,
        type: "png",
        timeout: Math.min(this.limits.actionTimeoutMs, 5000),
      });
      // Guard against runaway screenshot payloads (> 5 MB)
      if (buffer.byteLength > 5 * 1024 * 1024) {
        return null;
      }
      await fs.writeFile(fullPath, buffer);
      this.screenshotBudgetRef.count += 1;
      const ref: ScreenshotReference = {
        relativePath: path.relative(process.cwd(), fullPath).replace(/\\/g, "/"),
        bytes: buffer.byteLength,
        reason,
        capturedAt: new Date().toISOString(),
      };
      this.screenshots.push(ref);
      return ref;
    } catch {
      // Screenshot capture is best-effort and must never mask the test outcome.
      return null;
    }
  }

  toSnapshot(): DiagnosticInfo {
    return {
      finalUrl: this.finalUrl ? sanitizeUrl(this.finalUrl) : undefined,
      pageTitle:
        this.pageTitle !== undefined
          ? sanitizeText(this.pageTitle, this.limits.maxTextSnippetLength)
          : undefined,
      httpStatus: this.httpStatus,
      requestsSent: this.requestsSent,
      redirectsFollowed: this.redirectsFollowed,
      blockedRequests: this.blockedRequests,
      consoleErrors: [...this.consoleErrors],
      networkIssues: [...this.networkIssues],
      screenshots: [...this.screenshots],
    };
  }
}

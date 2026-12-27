/**
 * Deterministic assertion evaluators for Playwright pages.
 * Every assertion returns a structured `AssertionResult` with
 * explicit expected vs. actual values and sanitized messages.
 */

import type { Page } from "playwright-core";
import {
  BrowserAgentError,
  type AssertionResult,
  type BrowserOptions,
  type ResolvedRunnerLimits,
  type TargetAuthorization,
  type TestAssertion,
} from "../types.js";
import { sanitizeText, sanitizeUrl } from "../diagnostics/redactor.js";
import { validateTargetUrl } from "../security/url-validator.js";
import type { TestDiagnosticsCollector } from "../diagnostics/collector.js";

export interface AssertionContext {
  page: Page;
  primaryOrigin: string;
  authorization: TargetAuthorization;
  browserOptions: BrowserOptions;
  limits: ResolvedRunnerLimits;
  diagnostics: TestDiagnosticsCollector;
}

async function checkSingleLinkSafely(
  initialUrl: string,
  ctx: AssertionContext
): Promise<{ ok: boolean; status?: number; reason?: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= ctx.limits.maxRedirects; hop++) {
    if (ctx.diagnostics.requestsSent >= ctx.limits.maxRequestsPerTest) {
      return { ok: false, reason: "Request limit reached while checking links." };
    }

    try {
      await validateTargetUrl(currentUrl, {
        authorization: ctx.authorization,
        primaryOrigin: ctx.primaryOrigin,
        enforceOriginScope: true,
        allowLoopbackForLocalTesting: ctx.browserOptions.allowLoopbackForLocalTesting,
        skipDnsLookup: ctx.browserOptions.skipDnsLookup,
        contextLabel: hop === 0 ? "link target" : "link redirect target",
      });
    } catch (err) {
      ctx.diagnostics.blockedRequests += 1;
      const msg =
        err instanceof BrowserAgentError ? err.message : "Blocked by target safety policy.";
      ctx.diagnostics.recordNetworkIssue({
        url: currentUrl,
        method: "GET",
        resourceType: "document",
        outcome: "blocked_security",
        reason: msg,
      });
      return { ok: false, reason: msg };
    }

    ctx.diagnostics.requestsSent += 1;
    const response = await ctx.page.context().request.get(currentUrl, {
      maxRedirects: 0,
      timeout: Math.min(ctx.limits.actionTimeoutMs, 5000),
      failOnStatusCode: false,
    });

    let status: number;
    let location: string | undefined;
    try {
      status = response.status();
      location = response.headers()["location"];
    } finally {
      await response.dispose().catch(() => undefined);
    }

    if (status >= 300 && status < 400) {
      if (!location) {
        return { ok: false, status, reason: `HTTP ${status} redirect without Location header` };
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (status >= 400) {
      ctx.diagnostics.recordNetworkIssue({
        url: currentUrl,
        method: "GET",
        resourceType: "document",
        status,
        outcome: "http_error",
        reason: `Broken link returned HTTP ${status}`,
      });
      return { ok: false, status, reason: `HTTP ${status}` };
    }

    return { ok: true, status };
  }

  return { ok: false, reason: `Exceeded max redirects (${ctx.limits.maxRedirects})` };
}

export async function evaluateAssertion(
  assertion: TestAssertion,
  ctx: AssertionContext
): Promise<AssertionResult> {
  const { page, limits, diagnostics } = ctx;
  const maxLen = limits.maxTextSnippetLength;

  try {
    switch (assertion.type) {
      case "httpStatus": {
        const status = diagnostics.httpStatus;
        if (assertion.equals !== undefined) {
          const ok = status === assertion.equals;
          return {
            type: assertion.type,
            description: assertion.description ?? `HTTP status equals ${assertion.equals}`,
            status: ok ? "PASS" : "FAIL",
            expected: `HTTP ${assertion.equals}`,
            actual: status !== null ? `HTTP ${status}` : "No HTTP response recorded",
            errorSummary: ok
              ? undefined
              : `Expected HTTP ${assertion.equals} but received ${status ?? "no response"}.`,
          };
        }
        const min = assertion.min ?? 200;
        const max = assertion.max ?? 399;
        const ok = status !== null && status >= min && status <= max;
        return {
          type: assertion.type,
          description: assertion.description ?? `HTTP status is between ${min} and ${max}`,
          status: ok ? "PASS" : "FAIL",
          expected: `HTTP ${min}-${max}`,
          actual: status !== null ? `HTTP ${status}` : "No HTTP response recorded",
          errorSummary: ok
            ? undefined
            : `Expected HTTP ${min}-${max} but received ${status ?? "no response"}.`,
        };
      }

      case "urlContains": {
        const current = sanitizeUrl(page.url());
        const ok = current.includes(assertion.value);
        return {
          type: assertion.type,
          description: assertion.description ?? `Final URL contains "${assertion.value}"`,
          status: ok ? "PASS" : "FAIL",
          expected: `URL containing "${assertion.value}"`,
          actual: current,
          errorSummary: ok ? undefined : `URL "${current}" does not contain "${assertion.value}".`,
        };
      }

      case "urlEquals": {
        const current = sanitizeUrl(page.url());
        const expected = sanitizeUrl(assertion.value);
        const ok = current === expected;
        return {
          type: assertion.type,
          description: assertion.description ?? `Final URL equals "${expected}"`,
          status: ok ? "PASS" : "FAIL",
          expected,
          actual: current,
          errorSummary: ok ? undefined : `Expected URL "${expected}" but got "${current}".`,
        };
      }

      case "titleContains": {
        const title = sanitizeText(await page.title(), maxLen);
        const ok = title.includes(assertion.value);
        return {
          type: assertion.type,
          description: assertion.description ?? `Page title contains "${assertion.value}"`,
          status: ok ? "PASS" : "FAIL",
          expected: `Title containing "${assertion.value}"`,
          actual: title || "(empty title)",
          errorSummary: ok
            ? undefined
            : `Page title "${title || "(empty)"}" does not contain "${assertion.value}".`,
        };
      }

      case "titleEquals": {
        const title = sanitizeText(await page.title(), maxLen);
        const ok = title === assertion.value;
        return {
          type: assertion.type,
          description: assertion.description ?? `Page title equals "${assertion.value}"`,
          status: ok ? "PASS" : "FAIL",
          expected: assertion.value,
          actual: title || "(empty title)",
          errorSummary: ok
            ? undefined
            : `Expected page title "${assertion.value}" but got "${title || "(empty)"}".`,
        };
      }

      case "elementVisible": {
        const locator = page.locator(assertion.selector).first();
        const count = await page.locator(assertion.selector).count();
        if (count === 0) {
          return {
            type: assertion.type,
            description: assertion.description ?? `Element "${assertion.selector}" is visible`,
            status: "FAIL",
            expected: `Visible element matching "${assertion.selector}"`,
            actual: `Element not found (0 matches for "${assertion.selector}")`,
            errorSummary: `Missing element: selector "${assertion.selector}" matched 0 elements on the page.`,
          };
        }
        const visible = await locator.isVisible();
        return {
          type: assertion.type,
          description: assertion.description ?? `Element "${assertion.selector}" is visible`,
          status: visible ? "PASS" : "FAIL",
          expected: `Visible element matching "${assertion.selector}"`,
          actual: visible ? "Visible" : `Found (${count} match) but hidden`,
          errorSummary: visible
            ? undefined
            : `Element "${assertion.selector}" exists in the DOM but is not visible.`,
        };
      }

      case "elementExists": {
        const count = await page.locator(assertion.selector).count();
        const ok = count > 0;
        return {
          type: assertion.type,
          description: assertion.description ?? `Element "${assertion.selector}" exists in DOM`,
          status: ok ? "PASS" : "FAIL",
          expected: `At least 1 element matching "${assertion.selector}"`,
          actual: `${count} match(es)`,
          errorSummary: ok
            ? undefined
            : `Missing element: selector "${assertion.selector}" matched 0 elements.`,
        };
      }

      case "elementHidden": {
        const count = await page.locator(assertion.selector).count();
        const hidden = count === 0 || (await page.locator(assertion.selector).first().isHidden());
        return {
          type: assertion.type,
          description: assertion.description ?? `Element "${assertion.selector}" is hidden or absent`,
          status: hidden ? "PASS" : "FAIL",
          expected: `Hidden or absent element "${assertion.selector}"`,
          actual: hidden ? (count === 0 ? "Absent" : "Hidden") : "Visible",
          errorSummary: hidden ? undefined : `Expected "${assertion.selector}" to be hidden, but it is visible.`,
        };
      }

      case "elementTextContains": {
        const locator = page.locator(assertion.selector).first();
        const count = await page.locator(assertion.selector).count();
        if (count === 0) {
          return {
            type: assertion.type,
            description:
              assertion.description ?? `Element "${assertion.selector}" contains "${assertion.value}"`,
            status: "FAIL",
            expected: `Text containing "${assertion.value}"`,
            actual: `Element not found (0 matches for "${assertion.selector}")`,
            errorSummary: `Missing element: selector "${assertion.selector}" matched 0 elements.`,
          };
        }
        const text = sanitizeText((await locator.textContent())?.trim() ?? "", maxLen);
        const ok = text.includes(assertion.value);
        return {
          type: assertion.type,
          description:
            assertion.description ?? `Element "${assertion.selector}" contains "${assertion.value}"`,
          status: ok ? "PASS" : "FAIL",
          expected: `Text containing "${assertion.value}"`,
          actual: text || "(empty text)",
          errorSummary: ok
            ? undefined
            : `Text in "${assertion.selector}" ("${text || "(empty)"}") does not contain "${assertion.value}".`,
        };
      }

      case "elementTextEquals": {
        const locator = page.locator(assertion.selector).first();
        const count = await page.locator(assertion.selector).count();
        if (count === 0) {
          return {
            type: assertion.type,
            description:
              assertion.description ?? `Element "${assertion.selector}" text equals "${assertion.value}"`,
            status: "FAIL",
            expected: assertion.value,
            actual: `Element not found (0 matches for "${assertion.selector}")`,
            errorSummary: `Missing element: selector "${assertion.selector}" matched 0 elements.`,
          };
        }
        const text = sanitizeText((await locator.textContent())?.trim() ?? "", maxLen);
        const ok = text === assertion.value;
        return {
          type: assertion.type,
          description:
            assertion.description ?? `Element "${assertion.selector}" text equals "${assertion.value}"`,
          status: ok ? "PASS" : "FAIL",
          expected: assertion.value,
          actual: text || "(empty text)",
          errorSummary: ok
            ? undefined
            : `Expected text "${assertion.value}" in "${assertion.selector}" but got "${text || "(empty)"}".`,
        };
      }

      case "elementCountAtLeast": {
        const count = await page.locator(assertion.selector).count();
        const ok = count >= assertion.count;
        return {
          type: assertion.type,
          description:
            assertion.description ?? `At least ${assertion.count} elements match "${assertion.selector}"`,
          status: ok ? "PASS" : "FAIL",
          expected: `>= ${assertion.count}`,
          actual: `${count}`,
          errorSummary: ok
            ? undefined
            : `Expected at least ${assertion.count} elements for "${assertion.selector}", found ${count}.`,
        };
      }

      case "elementCountEquals": {
        const count = await page.locator(assertion.selector).count();
        const ok = count === assertion.count;
        return {
          type: assertion.type,
          description:
            assertion.description ?? `Exactly ${assertion.count} elements match "${assertion.selector}"`,
          status: ok ? "PASS" : "FAIL",
          expected: `${assertion.count}`,
          actual: `${count}`,
          errorSummary: ok
            ? undefined
            : `Expected ${assertion.count} elements for "${assertion.selector}", found ${count}.`,
        };
      }

      case "elementEnabled": {
        const count = await page.locator(assertion.selector).count();
        if (count === 0) {
          return {
            type: assertion.type,
            description: assertion.description ?? `Element "${assertion.selector}" is enabled`,
            status: "FAIL",
            expected: "Enabled element",
            actual: `Element not found (0 matches for "${assertion.selector}")`,
            errorSummary: `Missing element: selector "${assertion.selector}" matched 0 elements.`,
          };
        }
        const enabled = await page.locator(assertion.selector).first().isEnabled();
        return {
          type: assertion.type,
          description: assertion.description ?? `Element "${assertion.selector}" is enabled`,
          status: enabled ? "PASS" : "FAIL",
          expected: "Enabled",
          actual: enabled ? "Enabled" : "Disabled",
          errorSummary: enabled ? undefined : `Element "${assertion.selector}" is disabled.`,
        };
      }

      case "elementDisabled": {
        const count = await page.locator(assertion.selector).count();
        if (count === 0) {
          return {
            type: assertion.type,
            description: assertion.description ?? `Element "${assertion.selector}" is disabled`,
            status: "FAIL",
            expected: "Disabled element",
            actual: `Element not found (0 matches for "${assertion.selector}")`,
            errorSummary: `Missing element: selector "${assertion.selector}" matched 0 elements.`,
          };
        }
        const disabled = await page.locator(assertion.selector).first().isDisabled();
        return {
          type: assertion.type,
          description: assertion.description ?? `Element "${assertion.selector}" is disabled`,
          status: disabled ? "PASS" : "FAIL",
          expected: "Disabled",
          actual: disabled ? "Disabled" : "Enabled",
          errorSummary: disabled ? undefined : `Element "${assertion.selector}" is enabled.`,
        };
      }

      case "elementHasAttribute": {
        const count = await page.locator(assertion.selector).count();
        if (count === 0) {
          return {
            type: assertion.type,
            description:
              assertion.description ??
              `Element "${assertion.selector}" has attribute "${assertion.attribute}"`,
            status: "FAIL",
            expected: `Attribute "${assertion.attribute}" present`,
            actual: `Element not found (0 matches for "${assertion.selector}")`,
            errorSummary: `Missing element: selector "${assertion.selector}" matched 0 elements.`,
          };
        }
        const rawValue = await page.locator(assertion.selector).first().getAttribute(assertion.attribute);
        if (rawValue === null) {
          return {
            type: assertion.type,
            description:
              assertion.description ??
              `Element "${assertion.selector}" has attribute "${assertion.attribute}"`,
            status: "FAIL",
            expected: `Attribute "${assertion.attribute}" present`,
            actual: "Attribute missing",
            errorSummary: `Attribute "${assertion.attribute}" is missing on "${assertion.selector}".`,
          };
        }
        const safeVal = sanitizeText(rawValue, maxLen);
        const ok =
          assertion.valueContains === undefined || safeVal.includes(assertion.valueContains);
        return {
          type: assertion.type,
          description:
            assertion.description ??
            `Element "${assertion.selector}" has attribute "${assertion.attribute}"${
              assertion.valueContains ? ` containing "${assertion.valueContains}"` : ""
            }`,
          status: ok ? "PASS" : "FAIL",
          expected: assertion.valueContains
            ? `Attribute "${assertion.attribute}" containing "${assertion.valueContains}"`
            : `Attribute "${assertion.attribute}" present`,
          actual: safeVal,
          errorSummary: ok
            ? undefined
            : `Attribute "${assertion.attribute}" value "${safeVal}" does not contain "${assertion.valueContains}".`,
        };
      }

      case "noConsoleErrors": {
        const blocking = diagnostics.getBlockingConsoleErrors();
        const ok = blocking.length === 0;
        return {
          type: assertion.type,
          description: assertion.description ?? "No console or uncaught page errors",
          status: ok ? "PASS" : "FAIL",
          expected: "0 console/page errors",
          actual: ok
            ? "0 console/page errors"
            : `${blocking.length} error(s): ${blocking
                .slice(0, 2)
                .map((e) => e.text)
                .join(" | ")}`,
          errorSummary: ok
            ? undefined
            : `Detected ${blocking.length} console/page error(s). First: ${blocking[0]?.text}`,
        };
      }

      case "noBrokenLinks": {
        const selector = assertion.selector ?? "a[href]";
        const maxLinks = Math.min(
          assertion.maxLinks ?? limits.maxLinksToCheck,
          limits.maxLinksToCheck
        );
        const hrefs = await page.locator(selector).evaluateAll((nodes) =>
          nodes
            .map((node) => node.getAttribute("href"))
            .filter((href): href is string => typeof href === "string" && href.trim().length > 0)
        );

        const uniqueSameOriginUrls: string[] = [];
        const seen = new Set<string>();
        const pageUrl = page.url();

        for (const href of hrefs) {
          if (href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) {
            continue;
          }
          try {
            const resolved = new URL(href, pageUrl);
            if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
            if (resolved.origin.toLowerCase() !== ctx.primaryOrigin.toLowerCase()) continue;
            resolved.hash = "";
            const key = resolved.toString();
            if (!seen.has(key)) {
              seen.add(key);
              uniqueSameOriginUrls.push(key);
            }
          } catch {
            // Skip unparseable href strings.
          }
          if (uniqueSameOriginUrls.length >= maxLinks) break;
        }

        const broken: string[] = [];
        for (const linkUrl of uniqueSameOriginUrls) {
          const check = await checkSingleLinkSafely(linkUrl, ctx);
          if (!check.ok) {
            broken.push(`${sanitizeUrl(linkUrl)} (${check.reason ?? "failed"})`);
          }
        }

        const ok = broken.length === 0;
        return {
          type: assertion.type,
          description:
            assertion.description ?? `Same-origin links return HTTP < 400 (checked up to ${maxLinks})`,
          status: ok ? "PASS" : "FAIL",
          expected: `0 broken links across ${uniqueSameOriginUrls.length} checked link(s)`,
          actual: ok
            ? `All ${uniqueSameOriginUrls.length} checked link(s) reachable`
            : `${broken.length} broken link(s): ${broken.slice(0, 3).join(", ")}`,
          errorSummary: ok ? undefined : `Broken link(s) detected: ${broken.join(", ")}`,
        };
      }

      case "formPresent": {
        const formSelector = assertion.formSelector ?? "form";
        const count = await page.locator(formSelector).count();
        if (count === 0) {
          return {
            type: assertion.type,
            description: assertion.description ?? `Form "${formSelector}" is present with inputs`,
            status: "FAIL",
            expected: `Visible form "${formSelector}" with at least 1 input`,
            actual: `Form not found (0 matches for "${formSelector}")`,
            errorSummary: `Missing form: selector "${formSelector}" matched 0 elements.`,
          };
        }
        const form = page.locator(formSelector).first();
        const inputCount = await form.locator("input, textarea, select").count();
        const requireSubmit = assertion.requireSubmitButton ?? true;
        const submitCount = await form
          .locator('button[type="submit"], input[type="submit"], button:not([type])')
          .count();
        const ok = inputCount > 0 && (!requireSubmit || submitCount > 0);
        return {
          type: assertion.type,
          description: assertion.description ?? `Form "${formSelector}" is present with inputs`,
          status: ok ? "PASS" : "FAIL",
          expected: requireSubmit
            ? "Form with >= 1 input and submit button"
            : "Form with >= 1 input",
          actual: `${inputCount} input(s), ${submitCount} submit button(s)`,
          errorSummary: ok
            ? undefined
            : inputCount === 0
              ? `Form "${formSelector}" has no input/textarea/select controls.`
              : `Form "${formSelector}" is missing a submit button.`,
        };
      }
    }
  } catch (err) {
    return {
      type: assertion.type,
      description: assertion.description ?? `Assertion ${assertion.type}`,
      status: "ERROR",
      expected: "Assertion completes cleanly",
      actual: "Assertion threw an error",
      errorSummary: sanitizeText(err instanceof Error ? err.message : String(err), maxLen),
    };
  }
}

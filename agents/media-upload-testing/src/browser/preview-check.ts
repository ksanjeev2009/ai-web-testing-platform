/**
 * Optional browser preview verification adapter reusing Agent 1's real
 * `BrowserTestingAgent` (Playwright/Chrome).
 *
 * NOTE: Verifies rendered media preview pages (`<img>`, `<video>`, `<audio>`).
 * Native `<input type="file">` file-chooser automation is not yet an action
 * in Agent 1's declarative `TestAction` union — documented explicitly in README.
 */

import {
  BrowserTestingAgent,
  sanitizeText,
  sanitizeUrl,
  type TargetAuthorization,
  type TestAssertion,
} from "../../../browser-testing/src/index.js";
import { getJsonPath, type ApiAssertionResult } from "../../../api-testing/src/index.js";
import type { BrowserPreviewCheck, UploadEvidenceRef } from "../types.js";

export async function runBrowserPreviewVerification(params: {
  check: BrowserPreviewCheck;
  baseTargetUrl: string;
  parsedJson: unknown;
  authorization: TargetAuthorization;
  allowLoopbackForLocalTesting: boolean;
  headless: boolean;
  timeoutMs: number;
  artifactsDir?: string;
}): Promise<{ assertions: ApiAssertionResult[]; evidence: UploadEvidenceRef[] }> {
  const {
    check,
    baseTargetUrl,
    parsedJson,
    authorization,
    allowLoopbackForLocalTesting,
    headless,
    timeoutMs,
    artifactsDir,
  } = params;

  let rawUrl = check.previewUrl;
  if (!rawUrl && check.previewUrlJsonPath) {
    const lookup = getJsonPath(parsedJson, check.previewUrlJsonPath);
    if (lookup.found && typeof lookup.value === "string") {
      rawUrl = lookup.value;
    }
  }

  if (!rawUrl) {
    return {
      assertions: [
        {
          name: "Browser media preview check",
          status: "FAIL",
          expected: "Valid preview page URL",
          actual: "Missing preview URL",
          explanation: "Neither previewUrl nor a valid previewUrlJsonPath string was available.",
        },
      ],
      evidence: [],
    };
  }

  let resolvedUrl: string;
  try {
    resolvedUrl = new URL(rawUrl, baseTargetUrl).toString();
  } catch {
    return {
      assertions: [
        {
          name: "Browser media preview check",
          status: "FAIL",
          expected: "Valid preview page URL",
          actual: sanitizeUrl(rawUrl),
          explanation: "Preview page URL could not be parsed.",
        },
      ],
      evidence: [],
    };
  }

  const browserAssertions: TestAssertion[] = [
    { type: "httpStatus", min: 200, max: 399 },
    { type: "elementVisible", selector: check.mediaSelector },
  ];
  if (check.requireAttribute) {
    browserAssertions.push({
      type: "elementHasAttribute",
      selector: check.mediaSelector,
      attribute: check.requireAttribute.attribute,
      valueContains: check.requireAttribute.valueContains,
    });
  }
  if (check.failOnConsoleErrors !== false) {
    browserAssertions.push({ type: "noConsoleErrors" });
  }

  const browserAgent = new BrowserTestingAgent();
  const result = await browserAgent.run({
    targetUrl: resolvedUrl,
    authorization,
    limits: {
      navigationTimeoutMs: timeoutMs,
      testTimeoutMs: Math.max(timeoutMs * 2, 10_000),
    },
    browser: {
      headless,
      allowLoopbackForLocalTesting,
      artifactsDir,
    },
    testCases: [
      {
        id: "media-preview-verify",
        name: "Verify rendered media preview",
        description: `Verifies "${check.mediaSelector}" renders cleanly via Agent 1.`,
        assertions: browserAssertions,
      },
    ],
  });

  const testResult = result.tests[0];
  const evidence: UploadEvidenceRef[] = [
    {
      kind: "browser-preview",
      label: check.mediaSelector,
      reference: sanitizeUrl(resolvedUrl),
      status: result.overallStatus === "PASS" ? "PASS" : result.overallStatus === "FAIL" ? "FAIL" : "ERROR",
    },
  ];
  if (testResult) {
    for (const shot of testResult.diagnostics.screenshots) {
      evidence.push({
        kind: "browser-screenshot",
        label: shot.reason,
        reference: shot.relativePath,
        status: result.overallStatus === "PASS" ? "PASS" : "FAIL",
      });
    }
  }

  const mapped: ApiAssertionResult[] =
    result.runError
      ? [
          {
            name: "Browser media preview check (Agent 1)",
            status: "ERROR",
            expected: "Preview page loads cleanly in browser",
            actual: result.runError.code,
            explanation: sanitizeText(result.runError.message, 240),
          },
        ]
      : (testResult?.assertions ?? []).map((a) => ({
          name: `Browser preview: ${a.description}`,
          status: a.status,
          expected: a.expected,
          actual: a.actual,
          explanation: a.errorSummary,
        }));

  return { assertions: mapped, evidence };
}

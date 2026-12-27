/**
 * Runs Agent 1 against the controlled local demo fixture and prints
 * a concise report demonstrating PASS, FAIL, missing element, and timeout handling.
 */

import { BrowserTestingAgent, formatRunResultSummary } from "../src/index.js";
import { startDemoServer } from "./fixture/demo-server.js";

async function main(): Promise<void> {
  const demo = await startDemoServer();
  try {
    const agent = new BrowserTestingAgent();
    const result = await agent.run({
      targetUrl: demo.baseUrl,
      authorization: {
        confirmed: true,
        scopeNote: "local-demo-fixture",
      },
      limits: {
        navigationTimeoutMs: 700,
        testTimeoutMs: 5000,
      },
      browser: {
        headless: true,
        allowLoopbackForLocalTesting: true,
      },
      testCases: [
        {
          id: "home-smoke",
          name: "Home page loads and button works",
          description: "Validates HTTP 200, heading visibility, button interaction, and links.",
          actions: [{ type: "click", selector: "#action-btn" }],
          assertions: [
            { type: "httpStatus", equals: 200 },
            { type: "titleContains", value: "Demo App — Home" },
            { type: "elementTextEquals", selector: "#action-status", value: "Check Completed" },
            { type: "noConsoleErrors" },
            { type: "noBrokenLinks", maxLinks: 5 },
          ],
        },
        {
          id: "form-check",
          name: "Contact form submits cleanly",
          description: "Fills and submits the contact form on /form.",
          pathOrUrl: "/form",
          actions: [
            { type: "fill", selector: "#email", value: "demo@example.com" },
            { type: "fill", selector: "#message", value: "Testing Agent 1" },
            { type: "click", selector: "#submit-btn" },
          ],
          assertions: [
            { type: "formPresent", formSelector: "#contact-form" },
            { type: "elementTextContains", selector: "#form-result", value: "Thanks, demo@example.com" },
          ],
        },
        {
          id: "missing-element-demo",
          name: "Missing element detection",
          description: "Demonstrates diagnostic reporting when a required selector is absent.",
          assertions: [{ type: "elementVisible", selector: "#missing-cta-button" }],
        },
        {
          id: "timeout-demo",
          name: "Navigation timeout handling",
          description: "Demonstrates graceful ERROR recovery when a page exceeds the timeout.",
          pathOrUrl: "/slow?ms=3500",
          assertions: [{ type: "httpStatus", equals: 200 }],
        },
      ],
    });

    console.log(formatRunResultSummary(result));
  } finally {
    await demo.close();
  }
}

main().catch((err) => {
  console.error("Demo run failed:", err);
  process.exitCode = 1;
});

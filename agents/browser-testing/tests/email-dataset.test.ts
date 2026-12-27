/**
 * Data-driven synthetic email validation test suite for Agent 1.
 * Uses only synthetic @example.com/.org/.net addresses — zero real PII.
 */

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserTestingAgent, type TestCaseDefinition } from "../src/index.js";
import { startDemoServer, type DemoServerHandle } from "./fixture/demo-server.js";

interface EmailDatasetEntry {
  id: string;
  label: string;
  email: string;
  expectedState: "valid" | "invalid";
  expectedText: string;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
let demo: DemoServerHandle;
let tempArtifactsDir: string;

before(async () => {
  demo = await startDemoServer();
  tempArtifactsDir = await fs.mkdtemp(path.join(os.tmpdir(), "agent1-email-dataset-"));
});

after(async () => {
  await demo.close();
  await fs.rm(tempArtifactsDir, { recursive: true, force: true });
});

test("Agent 1 verifies synthetic email dataset (12 valid, edge-case, and invalid cases)", async () => {
  const datasetPath = path.resolve(currentDir, "../examples/email-dataset.json");
  const raw = await fs.readFile(datasetPath, "utf8");
  const dataset = JSON.parse(raw) as EmailDatasetEntry[];
  assert.equal(dataset.length, 12);

  const testCases: TestCaseDefinition[] = dataset.map((entry) => ({
    id: entry.id,
    name: entry.label,
    description: `Submits synthetic email dataset case "${entry.id}" and verifies ${entry.expectedState} feedback.`,
    pathOrUrl: "/email-signup",
    actions: [
      { type: "fill", selector: "#beta-email", value: entry.email },
      { type: "click", selector: "#beta-submit" },
    ],
    assertions: [
      { type: "httpStatus", equals: 200 },
      { type: "formPresent", formSelector: "#email-form", requireSubmitButton: true },
      {
        type: "elementHasAttribute",
        selector: "#email-feedback",
        attribute: "data-state",
        valueContains: entry.expectedState,
      },
      { type: "elementTextEquals", selector: "#email-feedback", value: entry.expectedText },
      { type: "noConsoleErrors" },
    ],
  }));

  const agent = new BrowserTestingAgent();
  const result = await agent.run({
    targetUrl: demo.baseUrl,
    authorization: {
      confirmed: true,
      scopeNote: "synthetic-email-dataset-fixture",
    },
    browser: {
      headless: true,
      allowLoopbackForLocalTesting: true,
      artifactsDir: tempArtifactsDir,
    },
    testCases,
  });

  assert.equal(result.overallStatus, "PASS", JSON.stringify(result.tests.filter((t) => t.status !== "PASS"), null, 2));
  assert.equal(result.totalTests, 12);
  assert.equal(result.passedTests, 12);
  assert.equal(result.failedTests, 0);
  assert.equal(result.errorTests, 0);
  assert.equal(result.cleanup.browserClosed, true);
  assert.equal(result.cleanup.contextsOpened, 12);
  assert.equal(result.cleanup.contextsClosed, 12);
});

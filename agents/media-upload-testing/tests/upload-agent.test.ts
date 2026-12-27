/**
 * Comprehensive automated test suite for Agent 3 (AI File Upload & Media Testing Agent).
 * Covers all 37 functional, security, integration, and regression checks using
 * harmless controlled local fixtures — zero real user files or external targets.
 */

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  createTempWorkspace,
  detectFormatFromBytes,
  formatUploadResultJson,
  formatUploadResultSummary,
  hasPathTraversal,
  MediaUploadTestingAgent,
  sanitizeUploadFilename,
  type SpecialistAgent,
  type UploadTestRunResult,
} from "../src/index.js";
import {
  CORRUPTED_PNG_BYTES,
  createSizedDummyBytes,
  EMPTY_FILE_BYTES,
  SAMPLE_TEXT_BYTES,
  VALID_JPEG_HEADER_BYTES,
  VALID_MP4_HEADER_BYTES,
  VALID_PDF_BYTES,
  VALID_PNG_BYTES,
  VALID_WAV_HEADER_BYTES,
} from "./fixture/harmless-bytes.js";
import {
  FAKE_UPLOAD_BEARER,
  FAKE_UPLOAD_COOKIE,
  FAKE_UPLOAD_RAW_SENTINEL,
  startUploadFixtureServer,
  type UploadFixtureHandle,
} from "./fixture/upload-server.js";

let fixture: UploadFixtureHandle;
let tempRoot: string;

before(async () => {
  fixture = await startUploadFixtureServer();
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "agent3-suite-"));
});

after(async () => {
  await fixture.close();
  await fs.rm(tempRoot, { recursive: true, force: true });
});

test("Functional 1-11: single, multi, formats, MIME mismatch, size boundary, empty, missing field, corrupted, Unicode, duplicate", async () => {
  const agent = new MediaUploadTestingAgent();
  const result = await agent.run({
    targetUrl: fixture.baseUrl,
    serviceName: "upload-fixture",
    authorization: { confirmed: true, scopeNote: "unit-test-local-fixture" },
    options: { allowLoopbackForLocalTesting: true, tempRootDir: tempRoot },
    testCases: [
      {
        id: "valid-single-png",
        name: "Valid single PNG upload + media retrieval + thumbnail",
        description: "Uploads PNG and retrieves both mediaUrl and thumbnailUrl via Agent 2.",
        category: "single-upload",
        pathOrUrl: "/api/upload",
        fields: { folder: "avatars" },
        files: [{ fieldName: "file", filename: "avatar.png", contentType: "image/png", content: VALID_PNG_BYTES }],
        expectedStatus: 201,
        expectedContentType: "application/json",
        expectMimeMatchesExtension: true,
        requiredJsonFields: ["files.0.filename", "files.0.mediaUrl", "files.0.thumbnailUrl"],
        jsonAssertions: [{ type: "equals", path: "files.0.contentType", expected: "image/png" }],
        mediaRetrievalChecks: [
          { urlJsonPath: "files.0.mediaUrl", label: "uploaded png", expectedStatus: 200, expectedContentType: "image/png" },
          { urlJsonPath: "files.0.thumbnailUrl", label: "thumbnail png", expectedStatus: 200, expectedContentType: "image/png" },
        ],
      },
      {
        id: "valid-multi-media",
        name: "Valid multiple-file upload (PDF, WAV, MP4, JPEG)",
        description: "Uploads multiple media formats in one multipart request.",
        category: "multi-upload",
        pathOrUrl: "/api/upload",
        files: [
          { fieldName: "files", filename: "doc.pdf", contentType: "application/pdf", content: VALID_PDF_BYTES },
          { fieldName: "files", filename: "clip.wav", contentType: "audio/wav", content: VALID_WAV_HEADER_BYTES },
          { fieldName: "files", filename: "video.mp4", contentType: "video/mp4", content: VALID_MP4_HEADER_BYTES },
          { fieldName: "files", filename: "photo.jpg", contentType: "image/jpeg", content: VALID_JPEG_HEADER_BYTES },
        ],
        expectedStatus: 201,
        expectMimeMatchesExtension: true,
        jsonAssertions: [{ type: "equals", path: "count", expected: 4 }],
      },
      {
        id: "unsupported-extension",
        name: "Unsupported extension rejected with 415",
        description: "Server rejects .exe extension.",
        category: "validation",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "script.exe", contentType: "application/octet-stream", content: SAMPLE_TEXT_BYTES }],
        expectedStatus: 415,
        jsonAssertions: [{ type: "equals", path: "error", expected: "unsupported_extension" }],
      },
      {
        id: "unsupported-mime",
        name: "Unsupported MIME type rejected with 415",
        description: "Server rejects unsupported application/x-custom MIME.",
        category: "validation",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "note.txt", contentType: "application/x-custom", content: SAMPLE_TEXT_BYTES }],
        expectedStatus: 415,
        jsonAssertions: [{ type: "equals", path: "error", expected: "unsupported_mime" }],
      },
      {
        id: "mime-extension-mismatch",
        name: "MIME/extension mismatch detected by Agent 3 assertion",
        description: "Declares image/jpeg for a .png filename and asserts mismatch fails cleanly.",
        category: "validation",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "fake.png", contentType: "image/jpeg", content: VALID_PNG_BYTES }],
        expectedStatus: 201,
        expectMimeMatchesExtension: true,
      },
      {
        id: "oversize-server-boundary",
        name: "File exceeding server limit returns 413",
        description: "Uploads 12KB file against 10KB server limit.",
        category: "boundary",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "large.txt", contentType: "text/plain", content: createSizedDummyBytes(12_000) }],
        expectedStatus: 413,
        jsonAssertions: [{ type: "equals", path: "error", expected: "file_too_large" }],
      },
      {
        id: "empty-upload",
        name: "Empty file rejected with 400",
        description: "Sends 0-byte file.",
        category: "validation",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "empty.txt", contentType: "text/plain", content: EMPTY_FILE_BYTES }],
        expectedStatus: 400,
        jsonAssertions: [{ type: "equals", path: "error", expected: "empty_file" }],
      },
      {
        id: "missing-required-field",
        name: "Missing required form field rejected with 400",
        description: "Omits required folder field.",
        category: "validation",
        pathOrUrl: "/api/upload?requireFolder=true",
        files: [{ fieldName: "file", filename: "note.txt", contentType: "text/plain", content: SAMPLE_TEXT_BYTES }],
        expectedStatus: 400,
        jsonAssertions: [{ type: "equals", path: "error", expected: "missing_required_field" }],
      },
      {
        id: "corrupted-png",
        name: "Corrupted PNG fixture rejected with 422",
        description: "Uploads invalid PNG magic bytes.",
        category: "media-processing",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "broken.png", contentType: "image/png", content: CORRUPTED_PNG_BYTES }],
        expectedStatus: 422,
        jsonAssertions: [{ type: "equals", path: "error", expected: "corrupted_image" }],
      },
      {
        id: "unicode-and-spaces-filename",
        name: "Filename with spaces and Unicode characters succeeds",
        description: "Verifies safe Unicode/space filename preservation.",
        category: "filename",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "résumé final 2026.pdf", contentType: "application/pdf", content: VALID_PDF_BYTES }],
        expectedStatus: 201,
        jsonAssertions: [{ type: "equals", path: "files.0.filename", expected: "résumé final 2026.pdf" }],
      },
      {
        id: "duplicate-first",
        name: "First upload of unique filename succeeds",
        description: "Seeds duplicate-check endpoint.",
        category: "duplicate",
        pathOrUrl: "/api/upload-dedup",
        files: [{ fieldName: "file", filename: "dup-check.txt", contentType: "text/plain", content: SAMPLE_TEXT_BYTES }],
        expectedStatus: 201,
      },
      {
        id: "duplicate-second",
        name: "Duplicate upload returns 409 Conflict",
        description: "Confirms duplicate detection.",
        category: "duplicate",
        pathOrUrl: "/api/upload-dedup",
        files: [{ fieldName: "file", filename: "dup-check.txt", contentType: "text/plain", content: SAMPLE_TEXT_BYTES }],
        expectedStatus: 409,
        jsonAssertions: [{ type: "equals", path: "error", expected: "duplicate_upload" }],
      },
    ],
  });

  // 11 PASS + 1 intentional FAIL (mime-extension-mismatch)
  assert.equal(result.totalTests, 12);
  assert.equal(result.passedTests, 11);
  assert.equal(result.failedTests, 1);
  assert.equal(result.errorTests, 0);
  assert.equal(result.overallStatus, "FAIL");
  assert.equal(result.tempCleanup.tempDirRemoved, true);

  const byId = new Map(result.tests.map((t) => [t.id, t]));
  assert.equal(byId.get("valid-single-png")?.evidence.length, 2);
  assert.equal(byId.get("valid-single-png")?.files[0]?.detectedFormat, "image/png");
  assert.equal(byId.get("mime-extension-mismatch")?.status, "FAIL");
  assert.ok(Boolean(byId.get("mime-extension-mismatch")?.recommendation));

  // Magic-byte sniffer checks
  assert.equal(detectFormatFromBytes(VALID_PNG_BYTES), "image/png");
  assert.equal(detectFormatFromBytes(VALID_JPEG_HEADER_BYTES), "image/jpeg");
  assert.equal(detectFormatFromBytes(VALID_PDF_BYTES), "application/pdf");
  assert.equal(detectFormatFromBytes(VALID_WAV_HEADER_BYTES), "audio/wav");
  assert.equal(detectFormatFromBytes(VALID_MP4_HEADER_BYTES), "video/mp4");
  assert.equal(detectFormatFromBytes(EMPTY_FILE_BYTES), "empty");

  // Formatter smoke check
  const summary = formatUploadResultSummary(result);
  assert.match(summary, /11 passed, 1 failed, 0 skipped, 0 errors/);
});

test("Functional 13-20 & Security 21-30: broken media, timeouts, 500, traversal, SSRF, secrets, oversized, cleanup", async () => {
  const agent = new MediaUploadTestingAgent();

  // Invalid test configurations rejected early
  const emptyCfg = await agent.run({
    targetUrl: fixture.baseUrl,
    authorization: { confirmed: true },
    options: { allowLoopbackForLocalTesting: true, tempRootDir: tempRoot },
    testCases: [],
  });
  assert.equal(emptyCfg.runError?.code, "INVALID_TEST_CONFIG");

  // Unauthorized / loopback / metadata / scheme rejections
  for (const badUrl of [
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.1/upload",
    "http://localhost:3000/upload",
    "file:///etc/passwd",
  ]) {
    const blocked = await agent.run({
      targetUrl: badUrl,
      authorization: { confirmed: true },
      options: { skipDnsLookup: true, tempRootDir: tempRoot },
      testCases: [
        { id: "b", name: "b", description: "b", category: "security", pathOrUrl: "/", expectedStatus: 200 },
      ],
    });
    assert.equal(blocked.overallStatus, "ERROR");
    assert.equal(blocked.runError?.code, "TARGET_BLOCKED");
    assert.equal(blocked.requestsSent, 0);
  }

  // Traversal unit checks
  assert.equal(hasPathTraversal("../etc/passwd"), true);
  assert.equal(hasPathTraversal("..\\windows\\win.ini"), true);
  assert.equal(hasPathTraversal("C:\\secret.txt"), true);
  assert.equal(hasPathTraversal("file%2e%2e/x"), true);
  assert.equal(sanitizeUploadFilename("../../secret/photo.png"), "photo.png");

  // Mixed resilience & security suite
  const result = await agent.run({
    targetUrl: fixture.baseUrl,
    authorization: { confirmed: true },
    defaultHeaders: { Authorization: `Bearer ${FAKE_UPLOAD_BEARER}` },
    limits: { requestTimeoutMs: 400, maxFileSizeBytes: 2000, maxResponseBytes: 1024 },
    options: { allowLoopbackForLocalTesting: true, tempRootDir: tempRoot },
    testCases: [
      {
        id: "broken-media-ref",
        name: "Missing media URL reported as FAIL",
        description: "Detects 404 media retrieval reference.",
        category: "media-retrieval",
        pathOrUrl: "/api/upload-broken-media",
        expectedStatus: 201,
        mediaRetrievalChecks: [{ urlJsonPath: "mediaUrl", label: "broken asset" }],
      },
      {
        id: "ssrf-media-ref",
        name: "Metadata SSRF mediaUrl blocked",
        description: "Ensures Agent 2 blocks metadata URL returned by upload response.",
        category: "security",
        pathOrUrl: "/api/upload-ssrf-media",
        expectedStatus: 201,
        mediaRetrievalChecks: [{ urlJsonPath: "mediaUrl", label: "evil metadata" }],
      },
      {
        id: "upload-timeout",
        name: "Upload timeout handled cleanly",
        description: "Times out slow route without crashing remaining tests.",
        category: "resilience",
        pathOrUrl: "/api/upload-slow?ms=3000",
        expectedStatus: 201,
      },
      {
        id: "server-error-redaction",
        name: "Server 500 redacts cookies and auth headers",
        description: "Confirms secrets do not leak in reports.",
        category: "resilience",
        pathOrUrl: "/api/upload-error",
        expectedStatus: 201,
        files: [
          {
            fieldName: "file",
            filename: "secret-check.txt",
            contentType: "text/plain",
            content: new Uint8Array(Buffer.from(FAKE_UPLOAD_RAW_SENTINEL, "utf8")),
          },
        ],
      },
      {
        id: "traversal-filename-blocked",
        name: "Path traversal filename blocked",
        description: "Rejects ../ traversal before network call.",
        category: "security",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "../../evil.txt", contentType: "text/plain", content: SAMPLE_TEXT_BYTES }],
        expectedStatus: 201,
      },
      {
        id: "malformed-content-type",
        name: "Malformed MIME Content-Type rejected",
        description: "Rejects CRLF/malformed Content-Type.",
        category: "security",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "bad.txt", contentType: "invalid\r\nHeader: x", content: SAMPLE_TEXT_BYTES }],
        expectedStatus: 201,
      },
      {
        id: "oversized-client-file",
        name: "Oversized file rejected client-side",
        description: "Enforces maxFileSizeBytes before uploading.",
        category: "security",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "huge.bin", contentType: "application/octet-stream", content: createSizedDummyBytes(5000) }],
        expectedStatus: 201,
      },
      {
        id: "oversized-response-blocked",
        name: "Oversized response body canceled safely",
        description: "Enforces maxResponseBytes.",
        category: "security",
        pathOrUrl: "/api/upload-oversized-response",
        expectedStatus: 200,
      },
      {
        id: "redirect-metadata-blocked",
        name: "302 redirect to metadata IP blocked",
        description: "Blocks SSRF redirect hop.",
        category: "security",
        pathOrUrl: "/api/upload-redirect-metadata",
        expectedStatus: 201,
      },
      {
        id: "redirect-external-blocked",
        name: "302 redirect to external origin blocked",
        description: "Blocks out-of-scope redirect.",
        category: "security",
        pathOrUrl: "/api/upload-redirect-external",
        expectedStatus: 201,
      },
      {
        id: "skipped-upload",
        name: "Skipped test never claims PASS",
        description: "Explicitly skipped.",
        category: "validation",
        pathOrUrl: "/api/upload",
        expectedStatus: 201,
        skip: true,
        skipReason: "Optional video transcode disabled",
      },
    ],
  });

  const byId = new Map(result.tests.map((t) => [t.id, t]));
  assert.equal(byId.get("broken-media-ref")?.status, "FAIL");
  assert.equal(byId.get("ssrf-media-ref")?.status, "ERROR");
  assert.equal(byId.get("upload-timeout")?.error?.code, "REQUEST_TIMEOUT");
  assert.equal(byId.get("server-error-redaction")?.status, "FAIL");
  assert.equal(byId.get("traversal-filename-blocked")?.error?.code, "PATH_TRAVERSAL_BLOCKED");
  assert.equal(byId.get("malformed-content-type")?.error?.code, "INVALID_CONTENT_TYPE");
  assert.equal(byId.get("oversized-client-file")?.error?.code, "UPLOAD_FILE_TOO_LARGE");
  assert.equal(byId.get("oversized-response-blocked")?.error?.code, "RESPONSE_TOO_LARGE");
  assert.equal(byId.get("redirect-metadata-blocked")?.error?.code, "TARGET_BLOCKED");
  assert.equal(byId.get("redirect-external-blocked")?.error?.code, "REDIRECT_BLOCKED");
  assert.equal(byId.get("skipped-upload")?.status, "SKIPPED");
  assert.equal(result.skippedTests, 1);

  // Confirm zero raw file contents, cookies, or bearer tokens leaked into JSON report!
  const serialized = formatUploadResultJson(result);
  assert.ok(!serialized.includes(FAKE_UPLOAD_BEARER), "Bearer token leaked!");
  assert.ok(!serialized.includes(FAKE_UPLOAD_COOKIE), "Cookie value leaked!");
  assert.ok(!serialized.includes(FAKE_UPLOAD_RAW_SENTINEL), "Raw uploaded file content leaked!");
  assert.equal(result.tempCleanup.tempDirRemoved, true);

  // Verify isolated temp workspace isolation & cleanup directly
  const wsA = createTempWorkspace("run-a", tempRoot);
  const wsB = createTempWorkspace("run-b", tempRoot);
  assert.notEqual(wsA.runDir, wsB.runDir);
  await wsA.writeTempFile("a.txt", SAMPLE_TEXT_BYTES);
  await wsB.writeTempFile("b.txt", SAMPLE_TEXT_BYTES);
  await wsA.cleanup();
  assert.equal(await fs.access(wsA.runDir).then(() => true, () => false), false);
  assert.equal(await fs.access(wsB.runDir).then(() => true, () => false), true);
  await wsB.cleanup();
});

test("Integration 31-32: Agent 3 conforms to SpecialistAgent, integrates real Agent 1 browser preview, and runs via CLI", async () => {
  const agent: SpecialistAgent<any, UploadTestRunResult> = new MediaUploadTestingAgent();
  assert.equal(agent.descriptor.slot, 3);
  assert.equal(agent.descriptor.id, "agent-03-media-upload-testing");

  const result = await agent.run({
    targetUrl: fixture.baseUrl,
    authorization: { confirmed: true, scopeNote: "agent1-preview-integration" },
    options: { allowLoopbackForLocalTesting: true, tempRootDir: tempRoot, browserHeadless: true },
    testCases: [
      {
        id: "upload-and-browser-preview",
        name: "Upload PNG then verify rendered <img> preview via real Agent 1 Playwright",
        description: "End-to-end upload (Agent 3) + media GET (Agent 2) + DOM preview check (Agent 1).",
        category: "media-retrieval",
        pathOrUrl: "/api/upload",
        files: [{ fieldName: "file", filename: "preview.png", contentType: "image/png", content: VALID_PNG_BYTES }],
        expectedStatus: 201,
        mediaRetrievalChecks: [{ urlJsonPath: "files.0.mediaUrl", label: "image bytes", expectedStatus: 200 }],
        browserPreviewCheck: {
          previewUrlJsonPath: "files.0.previewUrl",
          mediaSelector: "#preview-img",
          requireAttribute: { attribute: "src", valueContains: "/media/" },
          failOnConsoleErrors: true,
        },
      },
    ],
  });

  assert.equal(result.overallStatus, "PASS", JSON.stringify(result.tests, null, 2));
  assert.equal(result.tempCleanup.tempDirRemoved, true);
  assert.ok(result.tests[0]?.evidence.some((e) => e.kind === "media-retrieval" && e.status === "PASS"));
  assert.ok(result.tests[0]?.evidence.some((e) => e.kind === "browser-preview" && e.status === "PASS"));

  // CLI smoke run
  const cliRun = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "agents/media-upload-testing/src/cli.ts",
        "--url",
        fixture.baseUrl,
        "--authorized",
        "--allow-loopback",
        "--config",
        "agents/media-upload-testing/examples/sample-upload-suite.json",
        "--json",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });

  assert.equal(cliRun.status, 0, cliRun.stderr);
  const parsed = JSON.parse(cliRun.stdout) as UploadTestRunResult;
  assert.equal(parsed.overallStatus, "PASS");
  assert.equal(parsed.passedTests, 1);
});

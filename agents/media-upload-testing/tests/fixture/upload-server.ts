/**
 * Controlled local HTTP multipart upload & media serving fixture server for Agent 3 tests.
 * Uses only Node's built-in `node:http` — zero external dependencies.
 * Parses real `multipart/form-data` bodies using the Web `Request.formData()` built into Node 20+.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";

export interface UploadFixtureHandle {
  server: http.Server;
  baseUrl: string;
  close: () => Promise<void>;
}

export const FAKE_UPLOAD_BEARER = "FAKE_UPLOAD_BEARER_TOKEN_556677";
export const FAKE_UPLOAD_COOKIE = "FAKE_UPLOAD_SESSION_COOKIE_889900";
export const FAKE_UPLOAD_RAW_SENTINEL = "RAW_SECRET_PAYLOAD_DO_NOT_LOG_ABCXYZ";

const ALLOWED_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".pdf", ".wav", ".mp4", ".txt"]);
const ALLOWED_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "application/pdf",
  "audio/wav",
  "video/mp4",
  "text/plain",
]);
const MAX_SERVER_FILE_BYTES = 10_000;

interface StoredMedia {
  id: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export async function startUploadFixtureServer(): Promise<UploadFixtureHandle> {
  const mediaStore = new Map<string, StoredMedia>();
  const seenNames = new Set<string>();
  const timers = new Set<NodeJS.Timeout>();
  let nextId = 1;

  const readBuffer = async (req: http.IncomingMessage): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";

    // Serve stored media bytes
    if (reqUrl.pathname.startsWith("/media/") && method === "GET") {
      const id = reqUrl.pathname.slice("/media/".length);
      const item = mediaStore.get(id);
      if (!item) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "media_not_found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": item.contentType });
      res.end(Buffer.from(item.bytes));
      return;
    }

    // HTML preview page for Agent 1 browser integration test
    if (reqUrl.pathname.startsWith("/preview/") && method === "GET") {
      const id = reqUrl.pathname.slice("/preview/".length);
      const item = mediaStore.get(id);
      if (!item) {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><title>Missing</title><body>Not found</body>");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html lang="en"><head><title>Media Preview</title></head>` +
          `<body><h1>Uploaded Preview</h1><img id="preview-img" src="/media/${encodeURIComponent(id)}" alt="preview" /></body></html>`
      );
      return;
    }

    // Slow timeout endpoint
    if (reqUrl.pathname === "/api/upload-slow") {
      const delayMs = Math.min(Number(reqUrl.searchParams.get("ms") ?? 3000), 10_000);
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        }
      }, delayMs);
      timers.add(timer);
      req.on("close", () => {
        clearTimeout(timer);
        timers.delete(timer);
      });
      return;
    }

    // Server 500 error endpoint
    if (reqUrl.pathname === "/api/upload-error") {
      res.writeHead(500, {
        "Content-Type": "application/json",
        "Set-Cookie": `sid=${FAKE_UPLOAD_COOKIE}; HttpOnly`,
        "X-Auth-Token": FAKE_UPLOAD_BEARER,
      });
      res.end(JSON.stringify({ error: "storage_unavailable" }));
      return;
    }

    // Oversized response endpoint
    if (reqUrl.pathname === "/api/upload-oversized-response") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ blob: "z".repeat(40_000) }));
      return;
    }

    // Redirect endpoints (SSRF tests)
    if (reqUrl.pathname === "/api/upload-redirect-metadata") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
      return;
    }
    if (reqUrl.pathname === "/api/upload-redirect-external") {
      res.writeHead(302, { Location: "https://example.com/steal" });
      res.end();
      return;
    }

    // Broken media reference returned after upload
    if (reqUrl.pathname === "/api/upload-broken-media") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ mediaUrl: "/media/does-not-exist", thumbnailUrl: "/media/missing-thumb" }));
      return;
    }

    // Hostile mediaUrl pointing to cloud metadata (must be blocked by Agent 2 SSRF guard!)
    if (reqUrl.pathname === "/api/upload-ssrf-media") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ mediaUrl: "http://169.254.169.254/latest/meta-data/" }));
      return;
    }

    // Real multipart upload endpoint
    if (
      (reqUrl.pathname === "/api/upload" || reqUrl.pathname === "/api/upload-dedup") &&
      (method === "POST" || method === "PUT" || method === "PATCH")
    ) {
      const contentType = req.headers["content-type"] ?? "";
      if (!contentType.toLowerCase().includes("multipart/form-data")) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "expected_multipart" }));
        return;
      }

      const bodyBuf = await readBuffer(req);
      let formData: FormData;
      try {
        const webReq = new Request("http://127.0.0.1/upload", {
          method: "POST",
          headers: { "content-type": contentType },
          body: new Uint8Array(bodyBuf),
        });
        formData = await webReq.formData();
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "malformed_multipart" }));
        return;
      }

      const uploadedFiles: Array<{ fieldName: string; file: File }> = [];
      const fields: Record<string, string> = {};

      formData.forEach((value, key) => {
        if (typeof value === "string") {
          fields[key] = value;
        } else {
          uploadedFiles.push({ fieldName: key, file: value });
        }
      });

      // Check required field rule
      if (reqUrl.searchParams.get("requireFolder") === "true" && !fields.folder) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "missing_required_field", field: "folder" }));
        return;
      }

      if (uploadedFiles.length === 0) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "missing_file" }));
        return;
      }

      const saved: Array<{
        id: string;
        fieldName: string;
        filename: string;
        contentType: string;
        sizeBytes: number;
        mediaUrl: string;
        thumbnailUrl: string;
        previewUrl: string;
      }> = [];

      for (const { fieldName, file } of uploadedFiles) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const filename = file.name;
        const dotIdx = filename.lastIndexOf(".");
        const ext = dotIdx >= 0 ? filename.slice(dotIdx).toLowerCase() : "";

        if (bytes.byteLength === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "empty_file" }));
          return;
        }
        if (bytes.byteLength > MAX_SERVER_FILE_BYTES) {
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "file_too_large", maxBytes: MAX_SERVER_FILE_BYTES }));
          return;
        }
        if (!ALLOWED_EXTENSIONS.has(ext)) {
          res.writeHead(415, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "unsupported_extension", extension: ext }));
          return;
        }
        if (!ALLOWED_MIMES.has(file.type.toLowerCase())) {
          res.writeHead(415, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "unsupported_mime", contentType: file.type }));
          return;
        }
        // Corrupted PNG check
        if (
          ext === ".png" &&
          !(bytes.byteLength >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
        ) {
          res.writeHead(422, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "corrupted_image" }));
          return;
        }

        // Duplicate check endpoint
        if (reqUrl.pathname === "/api/upload-dedup") {
          if (seenNames.has(filename)) {
            res.writeHead(409, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "duplicate_upload", filename }));
            return;
          }
          seenNames.add(filename);
        }

        const id = `media-${nextId++}`;
        mediaStore.set(id, { id, filename, contentType: file.type, bytes });
        saved.push({
          id,
          fieldName,
          filename,
          contentType: file.type,
          sizeBytes: bytes.byteLength,
          mediaUrl: `/media/${id}`,
          thumbnailUrl: `/media/${id}`,
          previewUrl: `/preview/${id}`,
        });
      }

      res.writeHead(201, {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": `sid=${FAKE_UPLOAD_COOKIE}; HttpOnly; Secure`,
        "X-Api-Key": FAKE_UPLOAD_BEARER,
      });
      res.end(JSON.stringify({ ok: true, fields, count: saved.length, files: saved }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

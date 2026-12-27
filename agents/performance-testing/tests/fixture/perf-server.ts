/**
 * Controlled local HTTP fixture server for deterministic Agent 5 tests.
 * Zero external dependencies (`node:http`).
 */

import http from "node:http";
import type { AddressInfo } from "node:net";

export interface PerfFixtureHandle {
  server: http.Server;
  baseUrl: string;
  close: () => Promise<void>;
}

export const FAKE_PERF_TOKEN = "FAKE_PERF_BEARER_TOKEN_445566";

export async function startPerfFixtureServer(): Promise<PerfFixtureHandle> {
  const timers = new Set<NodeJS.Timeout>();
  let flakyCounter = 0;

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    if (reqUrl.pathname === "/api/fast") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, data: "fast" }));
      return;
    }

    if (reqUrl.pathname === "/api/slow") {
      const delayMs = Math.min(Number(reqUrl.searchParams.get("ms") ?? 120), 2000);
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, delayMs }));
        }
      }, delayMs);
      timers.add(timer);
      req.on("close", () => {
        clearTimeout(timer);
        timers.delete(timer);
      });
      return;
    }

    if (reqUrl.pathname === "/api/flaky") {
      flakyCounter += 1;
      if (flakyCounter % 2 === 0) {
        res.writeHead(500, {
          "Content-Type": "application/json",
          "X-Auth-Token": FAKE_PERF_TOKEN,
        });
        res.end(JSON.stringify({ error: "transient_failure" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, n: flakyCounter }));
      return;
    }

    if (reqUrl.pathname === "/api/timeout") {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ late: true }));
        }
      }, 3000);
      timers.add(timer);
      req.on("close", () => {
        clearTimeout(timer);
        timers.delete(timer);
      });
      return;
    }

    if (reqUrl.pathname === "/api/oversized") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ payload: "p".repeat(12_000) }));
      return;
    }

    if (reqUrl.pathname === "/api/redirect-metadata") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
      return;
    }

    if (reqUrl.pathname === "/api/redirect-external") {
      res.writeHead(302, { Location: "https://example.com/" });
      res.end();
      return;
    }

    if (reqUrl.pathname === "/assets/app.js") {
      res.writeHead(200, { "Content-Type": "application/javascript" });
      res.end("window.__appLoaded = true;");
      return;
    }

    if (reqUrl.pathname === "/assets/style.css") {
      res.writeHead(200, { "Content-Type": "text/css" });
      res.end("body { font-family: sans-serif; margin: 0; }");
      return;
    }

    if (reqUrl.pathname === "/page-perf") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html lang="en"><head><title>Perf Fixture Page</title>` +
          `<link rel="stylesheet" href="/assets/style.css" />` +
          `<link rel="stylesheet" href="/assets/style.css" />` +
          `</head><body><h1>Performance Test Page</h1>` +
          `<p>Controlled local HTML fixture.</p>` +
          `<script src="/assets/app.js"></script>` +
          `<img src="/assets/missing-image.png" alt="missing" />` +
          `</body></html>`
      );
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

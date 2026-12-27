/**
 * Controlled local HTTP API fixture server for deterministic Agent 2 tests.
 * Uses only Node's built-in `node:http` — zero external dependencies.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";

export interface ApiFixtureHandle {
  server: http.Server;
  baseUrl: string;
  close: () => Promise<void>;
}

export const FAKE_API_KEY = "sk_live_FAKE_SECRET_KEY_9876543210";
export const FAKE_BEARER = "SUPER_SECRET_BEARER_TOKEN_112233";
export const FAKE_COOKIE = "session_secret_cookie_value_445566";

async function readRequestBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function startApiFixtureServer(): Promise<ApiFixtureHandle> {
  const timers = new Set<NodeJS.Timeout>();

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";

    if (reqUrl.pathname === "/api/health" && method === "GET") {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "X-Request-Id": "req-health-001",
        "Set-Cookie": `sid=${FAKE_COOKIE}; HttpOnly; Secure; SameSite=Strict`,
        "X-Auth-Token": FAKE_BEARER,
      });
      res.end(
        JSON.stringify({
          status: "ok",
          service: "demo-api",
          tag: reqUrl.searchParams.get("tag") ?? "default",
          items: [{ id: "itm-1", label: "alpha" }],
        })
      );
      return;
    }

    if (reqUrl.pathname === "/api/items" && method === "POST") {
      const raw = await readRequestBody(req);
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_json" }));
        return;
      }
      res.writeHead(201, {
        "Content-Type": "application/json; charset=utf-8",
        "X-Api-Key": FAKE_API_KEY,
      });
      res.end(
        JSON.stringify({
          data: {
            id: "item-101",
            name: body.name ?? "",
            active: Boolean(body.active),
            receivedAuthHeaderPresent: Boolean(req.headers.authorization),
          },
        })
      );
      return;
    }

    if (reqUrl.pathname === "/api/items/101" && (method === "PUT" || method === "PATCH")) {
      const raw = await readRequestBody(req);
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "101", method, updated: body }));
      return;
    }

    if (reqUrl.pathname === "/api/items/101" && method === "DELETE") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "101", deleted: true }));
      return;
    }

    if (reqUrl.pathname === "/api/server-error") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "boom" }));
      return;
    }

    if (reqUrl.pathname === "/api/invalid-json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{not valid json!!!");
      return;
    }

    if (reqUrl.pathname === "/api/missing-field") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", data: { id: "1" } }));
      return;
    }

    if (reqUrl.pathname === "/api/slow") {
      const delayMs = Math.min(Number(reqUrl.searchParams.get("ms") ?? 3000), 10_000);
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ slow: true }));
        }
      }, delayMs);
      timers.add(timer);
      req.on("close", () => {
        clearTimeout(timer);
        timers.delete(timer);
      });
      return;
    }

    if (reqUrl.pathname === "/api/oversized") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ payload: "x".repeat(50_000) }));
      return;
    }

    if (reqUrl.pathname === "/api/redirect-metadata") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
      return;
    }

    if (reqUrl.pathname === "/api/redirect-external") {
      res.writeHead(302, { Location: "https://example.com/secret" });
      res.end();
      return;
    }

    if (reqUrl.pathname === "/api/redirect-health") {
      res.writeHead(302, { Location: "/api/health" });
      res.end();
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
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

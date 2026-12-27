/**
 * Controlled local HTTP fixture server for Agent 6 automated tests.
 * Uses strictly synthetic data and binds exclusively to 127.0.0.1:0.
 */

import http from "node:http";

export interface SecurityFixtureTokens {
  adminHeader: string;
  userAHeader: string;
  userBHeader: string;
  fakeCookieValue: string;
  fakeApiKey: string;
  syntheticMarker: string;
  fakeEnvSecret: string;
}

export interface SecurityFixtureHandle {
  baseUrl: string;
  tokens: SecurityFixtureTokens;
  close: () => Promise<void>;
}

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export async function startSecurityFixtureServer(): Promise<SecurityFixtureHandle> {
  const tokens: SecurityFixtureTokens = {
    adminHeader: "Bearer synthetic-admin-tok-0001",
    userAHeader: "Bearer synthetic-userA-tok-0002",
    userBHeader: "Bearer synthetic-userB-tok-0003",
    fakeCookieValue: "SENSITIVE_SESSION_VAL_998877",
    // Constructed at runtime so static secret scanners do not confuse fixtures with real keys.
    fakeApiKey: ["sk", "test", "SYNTHETIC0000000000000000"].join("_"),
    syntheticMarker: "SYNTHETIC_PII_MARKER_XYZ_42",
    fakeEnvSecret: ["DB_PASS", "SYNTHETIC_LOCAL_ONLY_999"].join("="),
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = reqUrl.pathname;
    const auth = req.headers.authorization;
    const origin = req.headers.origin;

    if (path === "/hardened") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        "Cache-Control": "private, no-store",
        "Set-Cookie": `session=${tokens.fakeCookieValue}; HttpOnly; Secure; SameSite=Strict`,
      });
      res.end(
        `<!doctype html><html><body><h1>Hardened</h1><a href="https://example.com" target="_blank" rel="noopener noreferrer">Ext</a></body></html>`
      );
      return;
    }

    if (path === "/vulnerable") {
      const headers: Record<string, string> = {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src *; script-src 'unsafe-inline' 'unsafe-eval'",
        Server: "MockServer/1.2.3",
        "X-Powered-By": "Express/9.9.9",
        "Set-Cookie": `sid=${tokens.fakeCookieValue}; SameSite=None`,
      };
      if (origin) {
        headers["Access-Control-Allow-Origin"] = origin;
        headers["Access-Control-Allow-Credentials"] = "true";
      }
      res.writeHead(200, headers);
      res.end(
        `<!doctype html><html><body>` +
          `<script src="https://cdn.invalid/app.js"></script>` +
          `<a href="https://other.invalid" target="_blank">Unsafe</a>` +
          `<p>${tokens.fakeApiKey}</p>` +
          `<p>${tokens.syntheticMarker}</p>` +
          `</body></html>`
      );
      return;
    }

    if (path === "/.env") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`APP_ENV=local\n${tokens.fakeEnvSecret}\n`);
      return;
    }

    if (path === "/.git/config") {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    if (path === "/api/admin/protected") {
      if (!auth) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      if (auth !== tokens.adminHeader) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "forbidden" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, role: "admin" }));
      return;
    }

    if (path === "/api/admin/leaky") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, warning: "intentionally-leaky-fixture" }));
      return;
    }

    if (path === "/api/users/a/doc") {
      if (!auth) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      if (auth !== tokens.userAHeader) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "forbidden" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ owner: "userA", doc: "synthetic-a" }));
      return;
    }

    if (path === "/api/users/a/doc-idor") {
      if (!auth) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ owner: "userA", leakedToOther: true }));
      return;
    }

    if (path === "/search-reflected") {
      const q = reqUrl.searchParams.get("q") ?? "";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><div>Results for: ${q}</div></body></html>`);
      return;
    }

    if (path === "/search-safe") {
      const q = reqUrl.searchParams.get("q") ?? "";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><div>Results for: ${escapeHtml(q)}</div></body></html>`);
      return;
    }

    if (path === "/slow") {
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("slow-ok");
        }
      }, 1500);
      res.on("close", () => clearTimeout(timer));
      return;
    }

    if (path === "/redirect-metadata") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
      return;
    }

    if (path === "/redirect-external") {
      res.writeHead(302, { Location: "https://evil-external.invalid/phish" });
      res.end();
      return;
    }

    if (path === "/error-500") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "internal-error" }));
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind security fixture server.");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    tokens,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

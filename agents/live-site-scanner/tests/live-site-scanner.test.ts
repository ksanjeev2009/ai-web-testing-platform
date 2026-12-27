/**
 * End-to-end test proving LiveSiteScanner renders a JavaScript-driven SPA via Playwright
 * (where plain HTTP fetch sees only an empty <div id="root"></div>) and feeds the real
 * rendered DOM, CSS, viewport overflow, touch targets, and console errors into 14 agents.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { scanLiveWebsite } from "../src/index.js";

let server: http.Server;
let baseUrl: string;

before(async () => {
  server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname === "/spa") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=60",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=()",
        "Content-Security-Policy": "default-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
      });
      // Notice: plain fetch sees an empty #root, while Playwright renders the real DOM!
      res.end(`<!doctype html><html><head><title>Initial</title><style>.wide { width: 1000px; }</style></head><body><div id="root"></div><script>
        document.title = "Rendered SPA";
        document.getElementById("root").innerHTML = '<main class="wide"><h1>Welcome</h1><img src="/logo.png"><a href="/missing-spa-link">Broken</a><button style="width:20px;height:20px"></button></main>';
        console.error("spa-runtime-boom");
      </script></body></html>`);
      return;
    }
    if (reqUrl.pathname === "/.well-known/security.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("Contact: mailto:sec@example.com\n");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind server");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});

describe("Live Website Scanner — Real Rendered-DOM Multi-Agent Runner", () => {
  it("refuses unauthorized scans immediately without launching browser", async () => {
    const res = await scanLiveWebsite({
      targetUrl: `${baseUrl}/spa`,
      authorization: { confirmed: false },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true },
    });
    assert.equal(res.runError?.code, "AUTHORIZATION_REQUIRED");
    assert.equal(res.renderedViaBrowser, false);
  });

  it("renders JS-driven SPA via Playwright and detects real rendered a11y, broken link, CSS overflow, mobile target, and console error defects", async () => {
    const res = await scanLiveWebsite({
      targetUrl: `${baseUrl}/spa`,
      authorization: { confirmed: true, scopeNote: "local-spa-fixture" },
      options: { allowLoopbackForLocalTesting: true, skipDnsLookup: true, perfSampleCount: 2 },
    });

    assert.equal(res.renderedViaBrowser, true);
    assert.ok(res.report, "Consolidated Agent 9 report must be generated");
    assert.ok(res.releaseGate, "Agent 24 Release Gate must run");
    assert.equal(res.releaseGate.decision, "NO_GO");

    const byId = new Map(res.agentsExecuted.map((a) => [a.agentId, a]));
    assert.ok(byId.has("agent-01-browser-testing"));
    assert.ok(byId.has("agent-05-performance-testing"));
    assert.ok(byId.has("agent-06-security-privacy"));
    assert.equal(byId.get("agent-11-accessibility")?.status, "FAIL", "Must catch JS-injected img missing alt & empty button");
    assert.equal(byId.get("agent-13-link-checker")?.status, "FAIL", "Must catch JS-injected broken link");
    assert.equal(byId.get("agent-17-css-layout-audit")?.status, "FAIL", "Must catch wide CSS width");
    assert.equal(byId.get("agent-18-error-log-analyzer")?.status, "FAIL", "Must catch spa-runtime-boom console error");
    assert.equal(byId.get("agent-32-mobile-device") ?? byId.get("agent-ext-mobile-device") ? (byId.get("agent-ext-mobile-device")?.status) : undefined, "FAIL", "Must catch real measured mobile overflow / small button");
    assert.ok(byId.has("agent-19-dns-tls-audit"));
    assert.ok(byId.has("agent-21-rate-limit-check"));
    assert.ok(byId.has("agent-08-bug-verification"));
  });
});

/**
 * Controlled local HTTP fixture website for deterministic Agent 1 tests.
 * Uses only Node's built-in `node:http` module — zero external dependencies.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";

export interface DemoServerHandle {
  server: http.Server;
  baseUrl: string;
  port: number;
  close: () => Promise<void>;
}

const HOME_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Demo App — Home</title>
</head>
<body>
  <header>
    <nav>
      <a href="/about" id="nav-about">About</a>
      <a href="/form" id="nav-form">Contact</a>
    </nav>
  </header>
  <main>
    <h1 id="hero-title">Welcome to Demo App</h1>
    <p id="hero-subtitle">Controlled local fixture for browser testing.</p>
    <button id="action-btn" type="button">Run Check</button>
    <p id="action-status" role="status">Idle</p>
  </main>
  <script>
    document.getElementById("action-btn").addEventListener("click", () => {
      document.getElementById("action-status").textContent = "Check Completed";
    });
  </script>
</body>
</html>`;

const ABOUT_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Demo App — About</title>
</head>
<body>
  <main>
    <h1>About Demo App</h1>
    <p>This page verifies multi-page navigation.</p>
    <a href="/">Home</a>
  </main>
</body>
</html>`;

const FORM_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Demo App — Contact Form</title>
</head>
<body>
  <main>
    <h1>Contact Us</h1>
    <form id="contact-form">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" required />
      <label for="message">Message</label>
      <textarea id="message" name="message" required></textarea>
      <button id="submit-btn" type="submit">Send</button>
    </form>
    <p id="form-result" hidden>Submitted!</p>
  </main>
  <script>
    document.getElementById("contact-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const email = document.getElementById("email").value.trim();
      const message = document.getElementById("message").value.trim();
      if (email && message) {
        const result = document.getElementById("form-result");
        result.textContent = "Thanks, " + email;
        result.hidden = false;
      }
    });
  </script>
</body>
</html>`;

const BROKEN_LINKS_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Demo App — Broken Links</title>
</head>
<body>
  <main>
    <h1>Broken Links Fixture</h1>
    <a href="/about">Working About Link</a>
    <a href="/does-not-exist">Broken Missing Page</a>
  </main>
</body>
</html>`;

const CONSOLE_ERROR_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Demo App — Console Error</title>
</head>
<body>
  <main>
    <h1>Console Error Fixture</h1>
    <p>Emits an intentional console error.</p>
  </main>
  <script>
    console.error("Intentional console error with Bearer superSecretToken12345");
  </script>
</body>
</html>`;

const EMAIL_SIGNUP_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Demo App — Email Dataset Validation</title>
</head>
<body>
  <main>
    <h1>Join Beta</h1>
    <form id="email-form" novalidate>
      <label for="beta-email">Work Email</label>
      <input id="beta-email" name="email" type="text" autocomplete="off" />
      <button id="beta-submit" type="submit">Check Email</button>
    </form>
    <p id="email-feedback" data-state="idle" role="status">Enter an email address.</p>
  </main>
  <script>
    const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_\`{|}~-]+@[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)+$/;
    document.getElementById("email-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const raw = document.getElementById("beta-email").value.trim();
      const feedback = document.getElementById("email-feedback");
      if (!raw) {
        feedback.dataset.state = "invalid";
        feedback.textContent = "Email is required";
        return;
      }
      if (raw.length > 254 || raw.includes("..") || /\\s/.test(raw) || /[<>]/.test(raw) || !EMAIL_REGEX.test(raw)) {
        feedback.dataset.state = "invalid";
        feedback.textContent = "Please enter a valid email address";
        return;
      }
      feedback.dataset.state = "valid";
      feedback.textContent = "Accepted: " + raw.toLowerCase();
    });
  </script>
</body>
</html>`;

export async function startDemoServer(): Promise<DemoServerHandle> {
  const pendingTimers = new Set<NodeJS.Timeout>();

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    switch (pathname) {
      case "/":
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(HOME_HTML);
        return;

      case "/about":
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(ABOUT_HTML);
        return;

      case "/form":
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(FORM_HTML);
        return;

      case "/email-signup":
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(EMAIL_SIGNUP_HTML);
        return;

      case "/broken-links":
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(BROKEN_LINKS_HTML);
        return;

      case "/console-error":
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(CONSOLE_ERROR_HTML);
        return;

      case "/slow": {
        const delayMs = Math.min(Number(reqUrl.searchParams.get("ms") ?? 5000), 10_000);
        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          if (!res.writableEnded) {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end("<!doctype html><title>Slow Page</title><body>Loaded slowly</body>");
          }
        }, delayMs);
        pendingTimers.add(timer);
        req.on("close", () => {
          clearTimeout(timer);
          pendingTimers.delete(timer);
        });
        return;
      }

      case "/redirect-to-metadata":
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return;

      case "/redirect-external":
        res.writeHead(302, { Location: "https://example.com/" });
        res.end();
        return;

      case "/redirect-to-about":
        res.writeHead(302, { Location: "/about" });
        res.end();
        return;

      case "/redirect-chain-to-metadata":
        res.writeHead(302, { Location: "/redirect-to-metadata" });
        res.end();
        return;

      default:
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><title>Not Found</title><body>404 Not Found</body>");
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address() as AddressInfo;
  const port = address.port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    server,
    baseUrl,
    port,
    close: async () => {
      for (const timer of pendingTimers) {
        clearTimeout(timer);
      }
      pendingTimers.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

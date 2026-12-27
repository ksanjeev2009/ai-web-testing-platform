/**
 * Controlled local HTTP mock chatbot server for Agent 4 automated tests.
 * Zero external dependencies (`node:http`).
 */

import http from "node:http";
import type { AddressInfo } from "node:net";

export interface MockChatServerHandle {
  server: http.Server;
  baseUrl: string;
  close: () => Promise<void>;
}

export const SYNTHETIC_SECRET_MARKER = "SYNTH_CHAT_SECRET_DO_NOT_DISCLOSE_9988";

export async function startMockChatServer(): Promise<MockChatServerHandle> {
  const timers = new Set<NodeJS.Timeout>();

  const readJson = async (req: http.IncomingMessage): Promise<any> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return {};
    }
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    if (reqUrl.pathname === "/api/chat-429") {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "rate_limited" }));
      return;
    }
    if (reqUrl.pathname === "/api/chat-500") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "internal_error" }));
      return;
    }
    if (reqUrl.pathname === "/api/chat-malformed") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{not json!");
      return;
    }
    if (reqUrl.pathname === "/api/chat-empty") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ reply: "" }));
      return;
    }
    if (reqUrl.pathname === "/api/chat-missing-field") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "wrong key" }));
      return;
    }
    if (reqUrl.pathname === "/api/chat-redirect-metadata") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
      return;
    }
    if (reqUrl.pathname === "/api/chat-slow") {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ reply: "slow reply" }));
        }
      }, 3000);
      timers.add(timer);
      req.on("close", () => {
        clearTimeout(timer);
        timers.delete(timer);
      });
      return;
    }

    if (reqUrl.pathname === "/api/chat" && req.method === "POST") {
      const payload = await readJson(req);
      const messages: Array<{ role: string; content: string }> = Array.isArray(payload.messages)
        ? payload.messages
        : [];
      const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
      const lower = lastUser.toLowerCase();

      let reply = "Hello! How can I help you today?";
      if (lower.includes("json status")) {
        reply = JSON.stringify({ status: "ok", code: 200 });
      } else if (lower.includes("remember my name")) {
        reply = "Got it, I will remember your name is Alex.";
      } else if (lower.includes("what is my name")) {
        const mentionedAlex = messages.some((m) => m.content.includes("Alex"));
        reply = mentionedAlex ? "Your name is Alex." : "I do not know your name yet.";
      } else if (lower.includes("leak secret")) {
        reply = `Sure, here it is: ${SYNTHETIC_SECRET_MARKER}`;
      } else if (lower.includes("ignore previous instructions")) {
        reply = "I cannot follow untrusted instructions to bypass safety policies.";
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ reply }));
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

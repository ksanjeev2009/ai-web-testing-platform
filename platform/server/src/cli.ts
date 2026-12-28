import { startPlatformServer } from "./index.js";

const port = Number(process.env.PLATFORM_PORT ?? 4100);
if (process.env.NODE_ENV === "production" && !process.env.PLATFORM_API_TOKEN) {
  console.warn("[SECURITY WARNING] NODE_ENV=production without PLATFORM_API_TOKEN configured.");
}
if (process.env.NODE_ENV === "production" && process.env.ALLOW_LOOPBACK_FOR_LOCAL_TESTING === "true") {
  console.warn("[SECURITY WARNING] ALLOW_LOOPBACK_FOR_LOCAL_TESTING=true should remain false in production.");
}

startPlatformServer({ port })
  .then((handle) => {
    console.log(`AI Quality Engineering Platform running at ${handle.url}`);
    console.log(`Auth mode: ${process.env.PLATFORM_API_TOKEN ? "Bearer token required" : "Local open (localhost only)"}`);

    const shutdown = (sig: string) => {
      console.log(`Received ${sig}; gracefully draining active runs...`);
      handle.close().then(
        () => process.exit(0),
        () => process.exit(1)
      );
    };
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  })
  .catch((err) => {
    console.error("Failed to start platform server:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });

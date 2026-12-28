import { startPlatformServer } from "./index.js";

const port = Number(process.env.PLATFORM_PORT ?? 4100);
startPlatformServer({ port })
  .then((handle) => {
    console.log(`AI Quality Engineering Platform running at ${handle.url}`);
    console.log(`Auth mode: ${process.env.PLATFORM_API_TOKEN ? "Bearer token required" : "Local open (localhost only)"}`);
  })
  .catch((err) => {
    console.error("Failed to start platform server:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });

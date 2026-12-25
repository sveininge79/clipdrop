import { ClipDropServer } from "./server";
import { ServerStore } from "./store";

async function main() {
  const store = new ServerStore();
  const server = new ClipDropServer(store);
  const port = Number(process.env.PORT) || 47821;
  const bound = await server.start(port, "0.0.0.0");

  console.log(`[ClipDrop Server] Listening on http://0.0.0.0:${bound}`);
  console.log(`[ClipDrop Server] Config dir: ${store.configDir}`);
  console.log(`[ClipDrop Server] Media dir:  ${store.mediaDir}`);

  const shutdown = async (sig: string) => {
    console.log(`[ClipDrop Server] Received ${sig}, shutting down cleanly...`);
    await server.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[ClipDrop Server] Fatal startup error:", err);
  process.exit(1);
});

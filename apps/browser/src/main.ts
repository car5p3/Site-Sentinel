import { browserServiceConfig } from "./browser-config";
import { PlaywrightCaptureEngine } from "./capture-engine";
import { closeServer, createBrowserServer, listen } from "./server";

async function main(): Promise<void> {
  const config = browserServiceConfig();
  const proxyHealth = await fetch(`${config.proxyControlUrl}/healthz`, { signal: AbortSignal.timeout(3000) }).catch(() => undefined);
  if (!proxyHealth?.ok) throw new Error("The restricted outbound proxy is unavailable; the browser service refuses to start.");
  const engine = new PlaywrightCaptureEngine(config);
  await engine.launch();
  const server = createBrowserServer(engine, config);
  await listen(server, config.host, config.port);
  const shutdown = () => {
    void closeServer(server).finally(() => engine.close()).finally(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

void main().catch((error: unknown) => {
  process.stderr.write(`Browser service startup failed: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exitCode = 1;
});

import { createEgressProxyServer, egressProxyConfig } from "./egress-proxy";
import { closeServer, listen } from "./server";

async function main(): Promise<void> {
  const config = egressProxyConfig();
  const server = createEgressProxyServer(config);
  await listen(server, config.host, config.port);
  const shutdown = () => { void closeServer(server).finally(() => process.exit(0)); };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

void main().catch((error: unknown) => {
  process.stderr.write(`Restricted egress proxy startup failed: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exitCode = 1;
});

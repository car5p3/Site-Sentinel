import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";

export type DemoScenario =
  | "normal"
  | "removed-button"
  | "changed-text-color"
  | "shifted-section"
  | "different-page-height"
  | "dynamic-banner"
  | "ignored-timestamp"
  | "missing-keyword"
  | "temporary-downtime"
  | "recovery";

export interface DemoSite {
  readonly name: string;
  readonly url: string;
  setScenario(scenario: DemoScenario): void;
  close(): Promise<void>;
}

/** A loopback-only, in-memory fixture. It is never wired into production URL validation. */
export async function startDemoSite(name: string): Promise<DemoSite> {
  let scenario: DemoScenario = "normal";
  let timestamp = 0;
  const server = createServer((_request, response) => {
    timestamp += 1;
    if (scenario === "temporary-downtime") {
      response.writeHead(503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end("Demo fixture temporarily unavailable");
      return;
    }

    const removedButton = scenario === "removed-button" ? "" : '<button id="primary-action" type="button">Continue</button>';
    const color = scenario === "changed-text-color" ? "#b91c1c" : "#14532d";
    const offset = scenario === "shifted-section" ? "96px" : "20px";
    const height = scenario === "different-page-height" ? "height:1100px" : "height:380px";
    const banner = scenario === "dynamic-banner" ? `Promotion ${timestamp}` : "Seasonal offer";
    const keyword = scenario === "missing-keyword" ? "Expected notification absent" : "Expected service notice";
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(name)} controlled demo</title>
<style>body{margin:0;font:18px Arial,sans-serif;color:#172033;background:#fff}main{max-width:760px;margin:auto;padding:28px}section{margin-top:${offset};padding:18px;border:1px solid #cbd5e1;border-radius:4px}#status{color:${color};font-weight:700}#content{${height};box-sizing:border-box}#dynamic-banner{background:#fef3c7;padding:10px}</style></head>
<body><main><h1>${escapeHtml(name)} service</h1><p id="keyword">${keyword}</p><p id="timestamp">${new Date().toISOString()} (${timestamp})</p><aside id="dynamic-banner">${banner}</aside><section id="content"><p id="status">All systems operational</p>${removedButton}</section></main></body></html>`);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  return {
    name,
    url: `http://127.0.0.1:${address.port}/app`,
    setScenario(value) { scenario = value; },
    close: () => closeServer(server),
  };
}

export async function startDemoPair(): Promise<[DemoSite, DemoSite]> {
  const first = await startDemoSite("Student demo one");
  try {
    const second = await startDemoSite("Student demo two");
    return [first, second];
  } catch (error) {
    await first.close();
    throw error;
  }
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);
}

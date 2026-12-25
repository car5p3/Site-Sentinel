import { spawn, spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { Client } from "pg";
import { config as loadDotEnv } from "dotenv";

const workspace = process.cwd();
if (process.env.NODE_ENV === "test") loadDotEnv({ path: resolve(workspace, ".env.test"), quiet: true });
if (process.env.NODE_ENV !== "test") throw new Error("The API performance workload is restricted to NODE_ENV=test.");
const database = new URL(process.env.TEST_DATABASE_URL ?? "");
const redis = new URL(process.env.TEST_REDIS_URL ?? "");
const storage = new URL(process.env.S3_ENDPOINT ?? "");
if (database.hostname !== "127.0.0.1" || database.port !== "5433" || !database.pathname.endsWith("_test")) throw new Error("The API workload requires the loopback *_test database on port 5433.");
if (redis.hostname !== "127.0.0.1" || redis.port !== "6380" || !redis.password) throw new Error("The API workload requires the authenticated loopback test Redis service on port 6380.");
if (storage.hostname !== "127.0.0.1" || storage.port !== "8334" || !/(?:^|[-_])test(?:[-_]|$)/i.test(process.env.S3_BUCKET ?? "")) throw new Error("The API workload requires the private loopback test object store and a test bucket.");

const port = await availablePort();
const environment = { ...process.env, NODE_ENV: "test", DATABASE_URL: database.toString(), REDIS_URL: redis.toString(), API_HOST: "127.0.0.1", API_PORT: String(port) };
const api = spawn(process.execPath, [resolve(workspace, "apps/api/dist/main.js")], { cwd: resolve(workspace, "apps/api"), env: environment, stdio: "ignore" });
let stopped = false;
try {
  const endpoint = `http://127.0.0.1:${port}/api/v1/health/ready`;
  await waitReady(endpoint, api);
  const warmup = await fetch(endpoint);
  if (!warmup.ok) throw new Error(`The local API readiness endpoint returned HTTP ${warmup.status}.`);

  const processRssBeforeBytes = rssBytes(api.pid);
  const sequential = await measureRequests(endpoint, 50, 1);
  const concurrent = await measureRequests(endpoint, 100, 10);
  const processRssAfterBytes = rssBytes(api.pid);

  const client = new Client({ connectionString: database.toString() });
  await client.connect();
  let databaseQuery;
  try { databaseQuery = await measureQueries(client, 100); }
  finally { await client.end(); }

  console.log(JSON.stringify({ environment: "isolated-loopback-test-services", apiEndpoint: "/api/v1/health/ready", sequentialRequests: sequential, concurrentRequests: concurrent, databaseQuery, apiProcessRssBeforeBytes: processRssBeforeBytes, apiProcessRssAfterBytes: processRssAfterBytes, apiProcessRssDeltaBytes: processRssAfterBytes - processRssBeforeBytes, externalSitesContacted: 0 }));
} finally {
  if (!stopped) {
    api.kill("SIGTERM");
    await new Promise((resolvePromise) => {
      if (api.exitCode !== null) return resolvePromise();
      const timer = setTimeout(() => { api.kill("SIGKILL"); resolvePromise(); }, 5000);
      api.once("exit", () => { clearTimeout(timer); resolvePromise(); });
      timer.unref();
    });
    stopped = true;
  }
}

async function waitReady(url, child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`The API process exited before readiness (code ${child.exitCode}).`);
    try { const response = await fetch(url, { signal: AbortSignal.timeout(1500) }); if (response.ok) return; }
    catch { /* the Nest process may still be binding */ }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  throw new Error("The local API did not become ready within 30 seconds.");
}

async function measureRequests(url, count, concurrency) {
  const durations = [];
  const started = performance.now();
  for (let offset = 0; offset < count; offset += concurrency) {
    await Promise.all(Array.from({ length: Math.min(concurrency, count - offset) }, async () => {
      const requestStarted = performance.now();
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      await response.arrayBuffer();
      if (!response.ok) throw new Error(`The API benchmark received HTTP ${response.status}.`);
      durations.push(performance.now() - requestStarted);
    }));
  }
  return summarize(durations, performance.now() - started, concurrency);
}

async function measureQueries(client, count) {
  const durations = [];
  for (let index = 0; index < count; index += 1) {
    const started = performance.now();
    await client.query("SELECT count(*)::int AS count FROM monitoring_jobs WHERE status = 'FAILED'");
    durations.push(performance.now() - started);
  }
  return summarize(durations, durations.reduce((sum, duration) => sum + duration, 0), 1);
}

function summarize(durations, totalElapsedMs, concurrency) {
  const ordered = [...durations].sort((left, right) => left - right);
  const sum = durations.reduce((total, duration) => total + duration, 0);
  return { count: durations.length, concurrency, wallTimeMs: Number(totalElapsedMs.toFixed(2)), meanLatencyMs: Number((sum / durations.length).toFixed(2)), p50LatencyMs: Number(ordered[Math.floor((ordered.length - 1) * 0.5)].toFixed(2)), p95LatencyMs: Number(ordered[Math.floor((ordered.length - 1) * 0.95)].toFixed(2)) };
}

function rssBytes(pid) {
  const result = spawnSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" });
  const kibibytes = Number(result.stdout.trim());
  if (result.status !== 0 || !Number.isFinite(kibibytes)) return 0;
  return kibibytes * 1024;
}

async function availablePort() {
  const net = await import("node:net");
  const server = net.createServer();
  await new Promise((resolvePromise, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolvePromise); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Unable to reserve a local API benchmark port.");
  await new Promise((resolvePromise, reject) => server.close((error) => error ? reject(error) : resolvePromise()));
  return address.port;
}

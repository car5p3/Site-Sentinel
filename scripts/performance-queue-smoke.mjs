import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { Queue, QueueEvents, Worker } from "bullmq";
import { config as loadDotEnv } from "dotenv";

if (process.env.NODE_ENV === "test") loadDotEnv({ path: resolve(process.cwd(), ".env.test"), quiet: true });
if (process.env.NODE_ENV !== "test") throw new Error("The queue performance workload is restricted to NODE_ENV=test.");
const redisUrl = new URL(process.env.TEST_REDIS_URL ?? "");
if (redisUrl.hostname !== "127.0.0.1" || redisUrl.port !== "6380" || redisUrl.pathname !== "/0" || !redisUrl.password) throw new Error("TEST_REDIS_URL must point to the loopback test Redis service on port 6380 and database 0.");
const count = Number(process.env.PHASE20_QUEUE_JOB_COUNT ?? 200);
const concurrency = Number(process.env.PHASE20_QUEUE_CONCURRENCY ?? 10);
if (!Number.isInteger(count) || count < 1 || count > 5000 || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 50) throw new Error("Queue workload limits are invalid.");

const queueName = `phase20-throughput-${randomUUID()}`;
const connection = { host: redisUrl.hostname, port: Number(redisUrl.port), password: decodeURIComponent(redisUrl.password), maxRetriesPerRequest: null };
const queue = new Queue(queueName, { connection, defaultJobOptions: { removeOnComplete: true, removeOnFail: true } });
const events = new QueueEvents(queueName, { connection });
const worker = new Worker(queueName, async (job) => {
  const started = performance.now();
  await new Promise((resolve) => setTimeout(resolve, 1));
  return { index: job.data.index, durationMs: performance.now() - started };
}, { connection, concurrency });
worker.on("error", (error) => console.error(`Queue worker error: ${error.name}`));
await Promise.all([events.waitUntilReady(), worker.waitUntilReady()]);
let completed = 0;
let rejectOnFailure;
const failure = new Promise((_, reject) => { rejectOnFailure = reject; });
events.on("completed", () => { completed += 1; if (completed === count) finish?.(); });
events.on("failed", (event) => rejectOnFailure(new Error(`Controlled job ${event.jobId} failed.`)));
let finish;
const drained = new Promise((resolve) => { finish = resolve; });
const memoryBefore = process.memoryUsage().rss;
const started = performance.now();
try {
  await queue.addBulk(Array.from({ length: count }, (_, index) => ({ name: "controlled-local-task", data: { index } })));
  await Promise.race([drained, failure]);
  const elapsedMs = performance.now() - started;
  const memoryAfter = process.memoryUsage().rss;
  console.log(JSON.stringify({ queueName, jobCount: count, concurrency, elapsedMs: Number(elapsedMs.toFixed(2)), jobsPerSecond: Number((count / (elapsedMs / 1000)).toFixed(2)), processRssBeforeBytes: memoryBefore, processRssAfterBytes: memoryAfter, processRssDeltaBytes: memoryAfter - memoryBefore, workerTaskDelayMs: 1, productionServicesUsed: false }));
} finally {
  await worker.close();
  await events.close();
  await queue.obliterate({ force: true });
  await queue.close();
}

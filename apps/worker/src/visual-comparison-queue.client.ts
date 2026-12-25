import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@sitesentinel/database";
import { Queue, QueueEvents } from "bullmq";
import { VISUAL_COMPARISON_QUEUE, type VisualComparisonWorkPayload } from "@sitesentinel/shared-types";

@Injectable()
export class VisualComparisonQueueClient {
  private readonly queue: Queue<VisualComparisonWorkPayload, Prisma.InputJsonObject>;
  private readonly events: QueueEvents;
  private closed = false;

  constructor(config: ConfigService) {
    const connection = redisConnection(config.getOrThrow<string>("REDIS_URL"));
    this.queue = new Queue<VisualComparisonWorkPayload, Prisma.InputJsonObject>(VISUAL_COMPARISON_QUEUE, {
      connection,
      defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 1000 },
    });
    this.events = new QueueEvents(VISUAL_COMPARISON_QUEUE, { connection });
  }

  async compare(input: VisualComparisonWorkPayload): Promise<Prisma.InputJsonObject> {
    await Promise.all([this.queue.waitUntilReady(), this.events.waitUntilReady()]);
    const jobId = `visual-comparison-${input.monitoringJobId}-${input.screenshotId}`;
    let job = await this.queue.getJob(jobId);
    if (job) {
      const state = await job.getState();
      if (state === "completed") return ensureObject(job.returnvalue);
      if (state === "failed") {
        await job.remove();
        job = undefined;
      }
    }
    job ??= await this.queue.add("compare-visual-capture", input, { jobId });
    const result = await job.waitUntilFinished(this.events, 180_000);
    return ensureObject(result);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await Promise.all([this.events.close(), this.queue.close()]);
  }
}

function ensureObject(value: unknown): Prisma.InputJsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The visual comparison worker returned an invalid result.");
  return value as Prisma.InputJsonObject;
}

function redisConnection(value: string) {
  const url = new URL(value);
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") throw new Error("REDIS_URL must use redis:// or rediss://.");
  const database = url.pathname.replace(/^\//, "");
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(database ? { db: Number(database) } : {}),
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  };
}

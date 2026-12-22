import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Queue } from "bullmq";
import { VISUAL_CAPTURE_QUEUE, type VisualCaptureQueuePayload } from "@sitesentinel/shared-types";

@Injectable()
export class VisualCaptureQueueService implements OnApplicationShutdown {
  private readonly queue: Queue<VisualCaptureQueuePayload>;

  constructor(config: ConfigService) {
    this.queue = new Queue<VisualCaptureQueuePayload>(VISUAL_CAPTURE_QUEUE, {
      connection: this.redisConnection(config.getOrThrow<string>("REDIS_URL")),
      defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 },
    });
  }

  async enqueue(jobId: string): Promise<void> {
    await this.queue.add("capture-page", { monitoringJobId: jobId }, { jobId });
  }

  async removePendingJob(jobId: string): Promise<void> {
    const job = await this.queue.getJob(jobId);
    if (job && await job.getState() === "waiting") await job.remove();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }

  private redisConnection(value: string) {
    const url = new URL(value);
    if (url.protocol !== "redis:" && url.protocol !== "rediss:") throw new Error("REDIS_URL must use redis:// or rediss://.");
    const dbText = url.pathname.replace(/^\//, "");
    return {
      host: url.hostname,
      port: Number(url.port || 6379),
      ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
      ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
      ...(dbText ? { db: Number(dbText) } : {}),
      ...(url.protocol === "rediss:" ? { tls: {} } : {}),
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    };
  }
}

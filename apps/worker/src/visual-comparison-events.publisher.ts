import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Queue } from "bullmq";
import { VISUAL_COMPARISON_EVENT_QUEUE, type VisualComparisonEventPayload } from "@sitesentinel/shared-types";

@Injectable()
export class VisualComparisonEventsPublisher implements OnApplicationShutdown {
  private readonly queue: Queue<VisualComparisonEventPayload>;

  constructor(config: ConfigService) {
    this.queue = new Queue<VisualComparisonEventPayload>(VISUAL_COMPARISON_EVENT_QUEUE, {
      connection: this.redisConnection(config.getOrThrow<string>("REDIS_URL")),
      defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 },
    });
  }

  async publish(event: VisualComparisonEventPayload): Promise<void> {
    await this.queue.add("visual-change-detected", event, { jobId: `comparison-${event.eventId}` });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }

  private redisConnection(value: string) {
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
}

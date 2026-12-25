import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Queue } from "bullmq";
import { NOTIFICATION_DELIVERY_QUEUE, type NotificationDeliveryQueuePayload } from "@sitesentinel/shared-types";

@Injectable()
export class NotificationsQueueService implements OnApplicationShutdown {
  private readonly queue: Queue<NotificationDeliveryQueuePayload>;

  constructor(config: ConfigService) {
    this.queue = new Queue(NOTIFICATION_DELIVERY_QUEUE, {
      connection: redisConnection(config.getOrThrow<string>("REDIS_URL")),
      defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 2000, removeOnFail: 5000 },
    });
  }

  async enqueueDelivery(deliveryId: string, retryGeneration: number): Promise<void> {
    await this.queue.add("deliver-notification", { deliveryId, retryGeneration }, {
      jobId: deliveryJobId(deliveryId, retryGeneration),
      attempts: 5,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: 2000,
      removeOnFail: 5000,
    });
  }

  async onApplicationShutdown(): Promise<void> { await this.queue.close(); }
}

export function deliveryJobId(deliveryId: string, retryGeneration: number): string {
  const generation = Number.isSafeInteger(retryGeneration) ? Math.max(0, retryGeneration) : 0;
  return `notification-${deliveryId}-r${generation}`;
}

function redisConnection(value: string) {
  const url = new URL(value);
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") throw new Error("REDIS_URL must use redis:// or rediss://.");
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.pathname.length > 1 ? { db: Number(url.pathname.slice(1)) } : {}),
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  };
}

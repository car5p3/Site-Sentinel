import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Queue } from "bullmq";
import { CERTIFICATE_MONITORING_QUEUE, type CertificateCheckQueuePayload } from "@sitesentinel/shared-types";

@Injectable()
export class CertificateQueueService implements OnApplicationShutdown {
  private readonly queue: Queue<CertificateCheckQueuePayload>;

  constructor(config: ConfigService) {
    this.queue = new Queue<CertificateCheckQueuePayload>(CERTIFICATE_MONITORING_QUEUE, {
      connection: redisConnection(config.getOrThrow<string>("REDIS_URL")),
      defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 },
    });
  }

  async enqueue(monitoringJobId: string): Promise<void> {
    await this.queue.add("inspect-website-certificate", { monitoringJobId }, { jobId: monitoringJobId });
  }

  async onApplicationShutdown(): Promise<void> { await this.queue.close(); }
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

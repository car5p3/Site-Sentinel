import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MonitoringJobStatus, PrismaService } from "@sitesentinel/database";
import { Queue, Worker } from "bullmq";
import { VISUAL_CAPTURE_QUEUE, type VisualCaptureQueuePayload } from "@sitesentinel/shared-types";
import { VisualCaptureProcessor } from "./visual-capture.processor";

@Injectable()
export class WorkerRuntime implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerRuntime.name);
  private queue?: Queue<VisualCaptureQueuePayload>;
  private worker?: Worker<VisualCaptureQueuePayload>;
  private recoveryTimer?: NodeJS.Timeout;
  private recovering = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly processor: VisualCaptureProcessor,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const connection = this.redisConnection(this.config.getOrThrow<string>("REDIS_URL"));
    const defaultJobOptions = { attempts: 3, backoff: { type: "exponential" as const, delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 };
    this.queue = new Queue<VisualCaptureQueuePayload>(VISUAL_CAPTURE_QUEUE, { connection, defaultJobOptions });
    this.worker = new Worker<VisualCaptureQueuePayload>(VISUAL_CAPTURE_QUEUE, (job) => this.processor.process(job), { connection, concurrency: 1, lockDuration: 120_000 });
    this.worker.on("error", (error) => this.logger.warn(`BullMQ worker connection failed: ${error.name}`));
    this.worker.on("failed", (job, error) => this.logger.warn(`Visual capture job ${job?.id ?? "unknown"} failed: ${error.name}`));
    await Promise.all([this.queue.waitUntilReady(), this.worker.waitUntilReady()]);
    await this.recoverQueuedJobs();
    this.recoveryTimer = setInterval(() => { void this.recoverQueuedJobs(); }, 15_000);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
    await this.worker?.close();
    await this.queue?.close();
  }

  private async recoverQueuedJobs(): Promise<void> {
    if (!this.queue || this.recovering) return;
    this.recovering = true;
    try {
      const queued = await this.prisma.monitoringJob.findMany({
        where: { queueName: VISUAL_CAPTURE_QUEUE, status: MonitoringJobStatus.QUEUED, type: "VISUAL" },
        orderBy: { createdAt: "asc" },
        take: 50,
        select: { id: true },
      });
      for (const { id } of queued) {
        const existing = await this.queue.getJob(id);
        if (existing) continue;
        try {
          await this.queue.add("capture-page", { monitoringJobId: id }, { jobId: id });
        } catch (error) {
          this.logger.warn(`Queued capture ${id} could not be recovered (${error instanceof Error ? error.name : "unknown error"}).`);
        }
      }
    } catch (error) {
      this.logger.warn(`Capture queue recovery failed (${error instanceof Error ? error.name : "unknown error"}).`);
    } finally {
      this.recovering = false;
    }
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

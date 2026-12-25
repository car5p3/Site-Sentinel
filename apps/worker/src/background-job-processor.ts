import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { BackgroundJobStatus, BackgroundJobType, PrismaService } from "@sitesentinel/database";
import { signInternalRequest } from "@sitesentinel/monitoring";
import { Job } from "bullmq";
import { randomUUID } from "node:crypto";

export interface RetentionPayload { scheduledFor?: string; }

@Injectable()
export class BackgroundJobProcessor {
  private readonly logger = new Logger(BackgroundJobProcessor.name);
  private readonly apiUrl: URL;
  private readonly token: string;
  private readonly workerId: string;
  private readonly webOrigin: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.apiUrl = new URL(config.get<string>("WORKER_API_URL", config.get<string>("API_INTERNAL_URL", "http://127.0.0.1:4000/api/v1"))!);
    this.token = config.getOrThrow<string>("WORKER_INTERNAL_TOKEN");
    this.webOrigin = new URL(config.getOrThrow<string>("WEB_ORIGIN")).origin;
    this.workerId = `${config.get<string>("WORKER_ID")?.trim() || process.env.HOSTNAME || "worker"}:${process.pid}`.slice(0, 120);
  }

  async run(type: BackgroundJobType, job: Job<RetentionPayload>): Promise<void> {
    const scheduledFor = new Date(job.data.scheduledFor ?? job.opts.prevMillis ?? job.timestamp);
    if (Number.isNaN(scheduledFor.getTime())) throw new Error("The background job schedule timestamp is invalid.");
    const key = `${type.toLowerCase()}:${scheduledFor.toISOString()}`;
    const run = await this.getOrCreate(type, key, scheduledFor);
    if (run.status === BackgroundJobStatus.COMPLETED) return;
    const started = Date.now();
    await this.prisma.backgroundJobRun.update({ where: { id: run.id }, data: { status: BackgroundJobStatus.RUNNING, startedAt: new Date(), attemptCount: job.attemptsMade + 1, workerId: this.workerId, errorCode: null, errorSummary: null } });
    try {
      const result = await this.callInternal(type === BackgroundJobType.STORAGE_CLEANUP ? "/internal/worker/retention/storage" : "/internal/worker/retention/history");
      const recordsProcessed = type === BackgroundJobType.STORAGE_CLEANUP ? Number(result.expiredScreenshotObjects ?? 0) + Number(result.orphanedObjects ?? 0) : Number(result.monitoringJobsDeleted ?? 0);
      const reclaimedText = typeof result.storageReclaimedBytes === "string" && /^\d+$/.test(result.storageReclaimedBytes) ? result.storageReclaimedBytes : "0";
      await this.prisma.backgroundJobRun.update({ where: { id: run.id }, data: { status: BackgroundJobStatus.COMPLETED, finishedAt: new Date(), durationMs: Date.now() - started, recordsProcessed, storageReclaimedBytes: BigInt(reclaimedText), workerId: this.workerId, errorCode: null, errorSummary: null } });
      this.logger.log(JSON.stringify({ event: "background_job_completed", backgroundJobRunId: run.id, type, recordsProcessed, storageReclaimedBytes: reclaimedText, workerId: this.workerId }));
    } catch (error) {
      const attempt = job.attemptsMade + 1;
      const maximum = job.opts.attempts ?? 3;
      const summary = "The scheduled retention operation could not complete.";
      await this.prisma.backgroundJobRun.update({ where: { id: run.id }, data: { status: attempt >= maximum ? BackgroundJobStatus.FAILED : BackgroundJobStatus.RETRYING, ...(attempt >= maximum ? { finishedAt: new Date(), durationMs: Date.now() - started } : {}), attemptCount: attempt, workerId: this.workerId, errorCode: "RETENTION_OPERATION_FAILED", errorSummary: summary } });
      this.logger.warn(JSON.stringify({ event: "background_job_failed", backgroundJobRunId: run.id, type, attempt, maxAttempts: maximum, error: error instanceof Error ? error.name : "unknown", workerId: this.workerId }));
      throw error;
    }
  }

  private async getOrCreate(type: BackgroundJobType, dedupeKey: string, scheduledFor: Date) {
    const existing = await this.prisma.backgroundJobRun.findUnique({ where: { dedupeKey } });
    if (existing) return existing;
    try { return await this.prisma.backgroundJobRun.create({ data: { type, dedupeKey, scheduledFor }, }); }
    catch (error) {
      if (error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "P2002") {
        const duplicate = await this.prisma.backgroundJobRun.findUnique({ where: { dedupeKey } });
        if (duplicate) return duplicate;
      }
      throw error;
    }
  }

  private async callInternal(path: string): Promise<Record<string, unknown>> {
    const fullPath = `${this.apiUrl.pathname.replace(/\/$/, "")}${path}`;
    const timestamp = String(Date.now());
    const nonce = randomUUID();
    const signedBody = Buffer.from("\n");
    const response = await fetch(`${this.apiUrl.origin}${ensureApiPath(this.apiUrl.pathname)}${path}`, {
      method: "POST", headers: { origin: this.webOrigin, "x-sitesentinel-timestamp": timestamp, "x-sitesentinel-nonce": nonce, "x-sitesentinel-signature": signInternalRequest(this.token, { method: "POST", path: fullPath, timestamp, nonce, body: signedBody }) },
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new Error(`The internal retention API returned HTTP ${response.status}.`);
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("The internal retention API returned an invalid response.");
    return body as Record<string, unknown>;
  }
}

function ensureApiPath(pathname: string): string { return pathname.replace(/\/$/, ""); }

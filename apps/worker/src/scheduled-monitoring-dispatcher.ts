import { Injectable, Logger } from "@nestjs/common";
import { hostname } from "node:os";
import { Job, Queue } from "bullmq";
import { MonitoringJobStatus, MonitoringJobType, MonitoringScheduleType, Prisma, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import type { RuntimeMonitoringPayload } from "./monitoring-scheduler";
import { WebsiteConcurrencyGate } from "./website-concurrency-gate";

type Processor = (job: Job<{ monitoringJobId: string }>) => Promise<void>;
const workerId = `${process.env.WORKER_ID?.trim() || hostname()}:${process.pid}`.slice(0, 120);

@Injectable()
export class ScheduledMonitoringDispatcher {
  private readonly logger = new Logger(ScheduledMonitoringDispatcher.name);

  constructor(private readonly prisma: PrismaService, private readonly siteGate: WebsiteConcurrencyGate) {}

  async run(queueJob: Job<RuntimeMonitoringPayload>, queue: Queue<RuntimeMonitoringPayload>, processor: Processor): Promise<void> {
    const schedule = await this.prisma.monitoringSchedule.findUnique({
      where: { id: queueJob.data.scheduleId! },
      include: { website: { select: { id: true, createdById: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true, domainMonitoringEnabled: true, certificateMonitoringEnabled: true, workspace: { select: { memberships: { where: { role: { not: "VIEWER" } }, orderBy: { createdAt: "asc" }, take: 20, select: { userId: true } } } } } }, websitePage: { include: { monitorConfig: { include: { viewports: { select: { viewportId: true } } } } } } },
    });
    if (!schedule) return;
    const scheduledAt = new Date(queueJob.opts.prevMillis ?? queueJob.timestamp);
    const idempotencyKey = `${schedule.scheduleKey}:${scheduledAt.getTime()}`;
    const scheduledFor = scheduledAt;
    const jobType = schedule.type === MonitoringScheduleType.DOMAIN ? MonitoringJobType.DOMAIN : schedule.type === MonitoringScheduleType.CERTIFICATE ? MonitoringJobType.CERTIFICATE : schedule.type === MonitoringScheduleType.VISUAL ? MonitoringJobType.VISUAL : MonitoringJobType.UPTIME;
    const requesterId = schedule.website.workspace.memberships.find(({ userId }) => userId === schedule.website.createdById)?.userId ?? schedule.website.workspace.memberships[0]?.userId ?? null;
    if (jobType === MonitoringJobType.VISUAL && !requesterId) {
      const monitoringJob = await this.materialize(schedule, idempotencyKey, jobType, scheduledFor, null);
      if (!isFinalState(monitoringJob.status)) await this.finishSkipped(monitoringJob.id, "NO_AUTHORIZED_REQUESTER", "A workspace owner or writer must remain available for scheduled screenshot storage.");
      return;
    }
    const monitoringJob = await this.materialize(schedule, idempotencyKey, jobType, scheduledFor, requesterId);
    const nextRun = await nextScheduledTime(queue, schedule.scheduleKey);
    await this.prisma.monitoringSchedule.update({ where: { id: schedule.id }, data: { lastScheduledFor: scheduledFor, ...(nextRun ? { nextRunAt: new Date(nextRun) } : {}) } });
    if (isFinalState(monitoringJob.status)) return;

    if (queueJob.data.generation !== undefined && (queueJob.data.generation !== schedule.generation || queueJob.data.configurationHash !== schedule.configurationHash)) {
      await this.finishSkipped(monitoringJob.id, "STALE_SCHEDULE_CONFIGURATION", "This queued scheduler event was created before monitoring settings changed.");
      return;
    }

    const invalid = !schedule.enabled || schedule.website.status !== WebsiteStatus.ACTIVE || !schedule.website.authorizationRecord || !schedule.website.authorizationAcknowledgedAt || (schedule.websitePage && !schedule.websitePage.enabled) || !isMonitoringEnabled(schedule.type, schedule.website.domainMonitoringEnabled, schedule.website.certificateMonitoringEnabled, schedule.websitePage?.monitorConfig, schedule.viewportId);
    if (invalid) {
      await this.finishSkipped(monitoringJob.id, "MONITORING_PAUSED", "The website, page or monitoring configuration is no longer active.");
      return;
    }

    const lateByMs = Date.now() - scheduledFor.getTime();
    if (lateByMs > schedule.intervalMinutes * 120_000) {
      await this.finishMissed(monitoringJob.id, lateByMs);
      return;
    }

    if (schedule.type !== MonitoringScheduleType.UPTIME && schedule.type !== MonitoringScheduleType.KEYWORD) {
      const maintenance = await this.prisma.maintenanceWindow.findFirst({ where: { workspaceId: schedule.workspaceId, enabled: true, startsAt: { lte: new Date() }, endsAt: { gt: new Date() }, OR: [{ websiteId: schedule.websiteId, websitePageId: null }, { websitePageId: schedule.websitePageId ?? "" }] }, select: { id: true } });
      if (maintenance) {
        await this.finishSkipped(monitoringJob.id, "MAINTENANCE_WINDOW", "Scheduled monitoring was skipped during a maintenance window.");
        return;
      }
    }

    this.logger.log(JSON.stringify({ event: "monitoring_job_started", monitoringJobId: monitoringJob.id, scheduleId: schedule.id, type: jobType, scheduledFor: scheduledFor.toISOString(), attempt: queueJob.attemptsMade + 1, workerId }));
    const processorJob = { id: monitoringJob.id, data: { monitoringJobId: monitoringJob.id }, attemptsMade: queueJob.attemptsMade, opts: queueJob.opts, updateProgress: (value: number | object) => queueJob.updateProgress(value) } as unknown as Job<{ monitoringJobId: string }>;
    try {
      await this.siteGate.run(schedule.websiteId, () => processor(processorJob));
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("SITE_CONCURRENCY_LIMIT")) throw error;
      const attempt = queueJob.attemptsMade + 1;
      const last = attempt >= (queueJob.opts.attempts ?? 3);
      const errorCode = "SITE_CONCURRENCY_LIMIT";
      await this.prisma.monitoringJob.update({ where: { id: monitoringJob.id }, data: { status: last ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, attemptCount: attempt, errorCode, errorSummary: errorCode === "SITE_CONCURRENCY_LIMIT" ? "The website reached its configured concurrent check limit." : "The scheduled check failed before completion.", workerId, ...(last ? { finishedAt: new Date() } : {}) } });
      throw error;
    }
  }

  private async materialize(schedule: { id: string; scheduleKey: string; queueName: string; workspaceId: string; websiteId: string; websitePageId: string | null; captureConfig: Prisma.JsonValue; enabled: boolean; intervalMinutes: number }, dedupeKey: string, type: MonitoringJobType, scheduledFor: Date, requestedById: string | null) {
    const existing = await this.prisma.monitoringJob.findUnique({ where: { queueName_dedupeKey: { queueName: schedule.queueName, dedupeKey } } });
    if (existing) return existing;
    try {
      return await this.prisma.monitoringJob.create({ data: { workspaceId: schedule.workspaceId, websiteId: schedule.websiteId, websitePageId: schedule.websitePageId, monitoringScheduleId: schedule.id, type, status: MonitoringJobStatus.PENDING, queueName: schedule.queueName, dedupeKey, scheduledFor, requestedById, maxAttempts: 3, workerId, captureConfig: schedule.captureConfig as Prisma.InputJsonValue } });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const duplicate = await this.prisma.monitoringJob.findUnique({ where: { queueName_dedupeKey: { queueName: schedule.queueName, dedupeKey } } });
        if (duplicate) return duplicate;
      }
      throw error;
    }
  }

  private async finishSkipped(id: string, code: string, summary: string): Promise<void> {
    await this.prisma.monitoringJob.update({ where: { id }, data: { status: MonitoringJobStatus.SKIPPED, finishedAt: new Date(), durationMs: 0, errorCode: code, errorSummary: summary, workerId } });
    this.logger.log(JSON.stringify({ event: "monitoring_job_skipped", monitoringJobId: id, errorCode: code, workerId }));
  }

  private async finishMissed(id: string, lateByMs: number): Promise<void> {
    await this.prisma.monitoringJob.update({ where: { id }, data: { status: MonitoringJobStatus.MISSED, finishedAt: new Date(), durationMs: 0, errorCode: "SCHEDULE_MISSED", errorSummary: `The scheduled check was delayed by ${Math.floor(lateByMs / 60_000)} minutes and was not replayed.`, workerId } });
    this.logger.warn(JSON.stringify({ event: "monitoring_job_missed", monitoringJobId: id, lateByMs, workerId }));
  }
}

async function nextScheduledTime(queue: Queue<RuntimeMonitoringPayload>, key: string): Promise<number | null> {
  const scheduler = await queue.getJobScheduler(key);
  return scheduler?.next ?? null;
}

function isMonitoringEnabled(type: MonitoringScheduleType, domainEnabled: boolean, certificateEnabled: boolean, pageConfig: { visualEnabled: boolean; uptimeEnabled: boolean; keywordEnabled: boolean; viewports: Array<{ viewportId: string }> } | null | undefined, viewportId: string | null): boolean {
  if (type === MonitoringScheduleType.DOMAIN) return domainEnabled;
  if (type === MonitoringScheduleType.CERTIFICATE) return certificateEnabled;
  if (!pageConfig) return false;
  if (type === MonitoringScheduleType.VISUAL) return pageConfig.visualEnabled && Boolean(viewportId && pageConfig.viewports.some(({ viewportId: id }) => id === viewportId));
  if (type === MonitoringScheduleType.KEYWORD) return pageConfig.keywordEnabled;
  return pageConfig.uptimeEnabled;
}

function isFinalState(status: MonitoringJobStatus): boolean {
  return new Set<MonitoringJobStatus>([MonitoringJobStatus.COMPLETED, MonitoringJobStatus.SKIPPED, MonitoringJobStatus.MISSED, MonitoringJobStatus.CANCELLED]).has(status);
}

function isUniqueViolation(error: unknown): boolean { return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "P2002"); }

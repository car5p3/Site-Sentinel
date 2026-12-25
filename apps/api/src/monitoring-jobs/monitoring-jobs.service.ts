import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationShutdown, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService, UserRole, WebsiteStatus } from "@sitesentinel/database";
import { Queue } from "bullmq";
import { CERTIFICATE_MONITORING_QUEUE, DOMAIN_MONITORING_QUEUE, UPTIME_CHECK_QUEUE, VISUAL_CAPTURE_QUEUE, type MonitoringHistoryItem, type MonitoringHistoryResponse } from "@sitesentinel/shared-types";
import type { AuthenticatedUser } from "../auth/auth.types";
import { MonitoringJobsQueryDto } from "./monitoring-jobs.dto";

const retryableQueueNames = new Set([VISUAL_CAPTURE_QUEUE, UPTIME_CHECK_QUEUE, DOMAIN_MONITORING_QUEUE, CERTIFICATE_MONITORING_QUEUE]);
const queueForType: Record<string, string> = { VISUAL: VISUAL_CAPTURE_QUEUE, UPTIME: UPTIME_CHECK_QUEUE, DOMAIN: DOMAIN_MONITORING_QUEUE, CERTIFICATE: CERTIFICATE_MONITORING_QUEUE };

@Injectable()
export class MonitoringJobsService implements OnApplicationShutdown {
  private readonly logger = new Logger(MonitoringJobsService.name);
  private readonly queues = new Map<string, Queue<{ monitoringJobId: string }>>();

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    const connection = redisConnection(config.getOrThrow<string>("REDIS_URL"));
    for (const queueName of retryableQueueNames) this.queues.set(queueName, new Queue(queueName, { connection, defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 } }));
  }

  async list(user: AuthenticatedUser, query: MonitoringJobsQueryDto): Promise<MonitoringHistoryResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();
    const where: Prisma.MonitoringJobWhereInput = {
      website: { workspace: { memberships: { some: { userId: user.id } } } },
      ...(query.websiteId ? { websiteId: query.websiteId } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(search ? { OR: [
        { website: { name: { contains: search, mode: "insensitive" } } },
        { websitePage: { name: { contains: search, mode: "insensitive" } } },
        { websitePage: { url: { contains: search, mode: "insensitive" } } },
        { errorSummary: { contains: search, mode: "insensitive" } },
      ] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.monitoringJob.findMany({ where, orderBy: [{ scheduledFor: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize, include: { website: { select: { id: true, name: true } }, websitePage: { select: { id: true, name: true, url: true } }, monitoringSchedule: { select: { nextRunAt: true } } } }),
      this.prisma.monitoringJob.count({ where }),
    ]);
    const jobs: MonitoringHistoryItem[] = rows.map((row) => ({
      id: row.id, type: row.type, status: row.status, scheduledFor: row.scheduledFor.toISOString(), startedAt: row.startedAt?.toISOString() ?? null, finishedAt: row.finishedAt?.toISOString() ?? null,
      durationMs: row.durationMs, attemptCount: row.attemptCount, maxAttempts: row.maxAttempts, errorCode: row.errorCode, errorSummary: row.errorSummary, workerId: row.workerId,
      retryOfJobId: row.retryOfJobId, createdAt: row.createdAt.toISOString(), nextScheduledAt: row.monitoringSchedule?.nextRunAt?.toISOString() ?? null,
      website: row.website, page: row.websitePage,
    }));
    return { jobs, total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async retry(user: AuthenticatedUser, jobId: string): Promise<{ jobId: string; status: MonitoringJobStatus }> {
    return this.retryInternal(user, jobId, false);
  }

  async retryAsAdmin(user: AuthenticatedUser, jobId: string): Promise<{ jobId: string; status: MonitoringJobStatus }> {
    if (user.role !== UserRole.ADMIN) throw new ForbiddenException("Administrator access is required to retry jobs across workspaces.");
    return this.retryInternal(user, jobId, true);
  }

  private async retryInternal(user: AuthenticatedUser, jobId: string, administrator: boolean): Promise<{ jobId: string; status: MonitoringJobStatus }> {
    const original = await this.prisma.monitoringJob.findFirst({ where: { id: jobId, ...(administrator ? {} : { website: { workspace: { memberships: { some: { userId: user.id } } } } }) }, include: { website: { select: { workspaceId: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true, domainMonitoringEnabled: true, certificateMonitoringEnabled: true } }, websitePage: { select: { id: true, enabled: true, monitorConfig: { select: { visualEnabled: true, uptimeEnabled: true, keywordEnabled: true } } } } } });
    if (!original) throw new NotFoundException("Monitoring job not found.");
    if (!retryableQueueNames.has(original.queueName)) throw new ConflictException("This job type cannot be retried from the monitoring history.");
    if (queueForType[original.type] !== original.queueName) throw new ConflictException("The monitoring job type does not match its queue and cannot be retried safely.");
    if (original.status !== MonitoringJobStatus.FAILED) throw new ConflictException("Only a failed job can be retried.");
    if (original.website.status !== WebsiteStatus.ACTIVE || !original.website.authorizationRecord || !original.website.authorizationAcknowledgedAt || (original.websitePage && !original.websitePage.enabled)) throw new ConflictException("Resume the authorized website and page before retrying this check.");
    if ((original.type === MonitoringJobType.DOMAIN && !original.website.domainMonitoringEnabled)
      || (original.type === MonitoringJobType.CERTIFICATE && !original.website.certificateMonitoringEnabled)
      || (original.type === MonitoringJobType.VISUAL && !original.websitePage?.monitorConfig?.visualEnabled)
      || (original.type === MonitoringJobType.UPTIME && !original.websitePage?.monitorConfig?.uptimeEnabled && !original.websitePage?.monitorConfig?.keywordEnabled)) {
      throw new ConflictException("This monitoring configuration is no longer enabled, so the failed job cannot be retried safely.");
    }
    if (!administrator) {
      const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: original.website.workspaceId, userId: user.id } }, select: { role: true } });
      if (!membership || membership.role === "VIEWER") throw new ForbiddenException("Read-only workspace members cannot retry monitoring jobs.");
    }

    let retry: { id: string; status: MonitoringJobStatus };
    try {
      retry = await this.prisma.$transaction(async (tx) => {
        const priorRetries = await tx.monitoringJob.count({ where: { retryOfJobId: original.id } });
        const retrySequence = priorRetries + 1;
        const created = await tx.monitoringJob.create({ data: {
          workspaceId: original.workspaceId, websiteId: original.websiteId, websitePageId: original.websitePageId, type: original.type,
          status: MonitoringJobStatus.PENDING, queueName: original.queueName, dedupeKey: `manual-retry:${original.id}:${retrySequence}`,
          scheduledFor: new Date(), requestedById: user.id, maxAttempts: 3, captureConfig: original.captureConfig ?? Prisma.DbNull,
          retryOfJobId: original.id, retrySequence,
        }, select: { id: true, status: true } });
        if (administrator) await tx.auditLog.create({ data: { workspaceId: original.workspaceId, actorId: user.id, action: "ADMIN_MONITORING_JOB_RETRY_REQUESTED", targetType: "MonitoringJob", targetId: original.id, details: { retryJobId: created.id } } });
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isPrismaCode(error, "P2002") || isPrismaCode(error, "P2034")) throw new ConflictException("A retry for this failed job was created at the same time. Refresh the history and try again if needed.");
      throw error;
    }
    try {
      await this.queues.get(original.queueName)!.add(queueTaskName(original.type), { monitoringJobId: retry.id }, { jobId: retry.id });
    } catch (error) {
      await this.prisma.monitoringJob.update({ where: { id: retry.id }, data: { status: MonitoringJobStatus.FAILED, finishedAt: new Date(), errorCode: "QUEUE_UNAVAILABLE", errorSummary: "The retry could not be queued. Try again shortly." } });
      this.logger.warn(JSON.stringify({ event: "monitoring_job_retry_queue_failed", monitoringJobId: retry.id, retryOfJobId: original.id, error: error instanceof Error ? error.name : "unknown" }));
      throw new ServiceUnavailableException("The monitoring queue is unavailable. Try again shortly.");
    }
    this.logger.log(JSON.stringify({ event: "monitoring_job_retry_queued", monitoringJobId: retry.id, retryOfJobId: original.id, actorId: user.id }));
    return { jobId: retry.id, status: retry.status };
  }

  async onApplicationShutdown(): Promise<void> { await Promise.all([...this.queues.values()].map((queue) => queue.close())); }
}

function queueTaskName(type: string): string {
  if (type === "VISUAL") return "capture-page";
  if (type === "UPTIME") return "check-page-uptime";
  if (type === "DOMAIN") return "refresh-domain-expiry";
  return "inspect-website-certificate";
}

function isPrismaCode(error: unknown, code: string): boolean { return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === code); }

function redisConnection(value: string) {
  const url = new URL(value);
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") throw new Error("REDIS_URL must use redis:// or rediss://.");
  return { host: url.hostname, port: Number(url.port || 6379), ...(url.username ? { username: decodeURIComponent(url.username) } : {}), ...(url.password ? { password: decodeURIComponent(url.password) } : {}), ...(url.pathname.length > 1 ? { db: Number(url.pathname.slice(1)) } : {}), ...(url.protocol === "rediss:" ? { tls: {} } : {}), maxRetriesPerRequest: null, enableReadyCheck: true };
}

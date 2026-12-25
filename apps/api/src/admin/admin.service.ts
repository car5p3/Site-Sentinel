import { ConflictException, Injectable, NotFoundException, OnApplicationShutdown, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DeliveryStatus, MonitoringJobStatus, Prisma, PrismaService, UserRole, WebsiteStatus } from "@sitesentinel/database";
import { Queue } from "bullmq";
import {
  CERTIFICATE_MONITORING_QUEUE,
  DOMAIN_MONITORING_QUEUE,
  MONITORING_HISTORY_CLEANUP_QUEUE,
  NOTIFICATION_DELIVERY_QUEUE,
  STORAGE_CLEANUP_QUEUE,
  UPTIME_CHECK_QUEUE,
  VISUAL_CAPTURE_QUEUE,
  VISUAL_COMPARISON_EVENT_QUEUE,
  VISUAL_COMPARISON_QUEUE,
} from "@sitesentinel/shared-types";
import { RedisService } from "../redis/redis.service";
import type { AuthenticatedUser } from "../auth/auth.types";
import { AdminAuditQueryDto, AdminListQueryDto, AdminUserLimitsDto } from "./admin.dto";

const QUEUE_NAMES = [
  VISUAL_CAPTURE_QUEUE,
  VISUAL_COMPARISON_QUEUE,
  VISUAL_COMPARISON_EVENT_QUEUE,
  UPTIME_CHECK_QUEUE,
  DOMAIN_MONITORING_QUEUE,
  CERTIFICATE_MONITORING_QUEUE,
  NOTIFICATION_DELIVERY_QUEUE,
  STORAGE_CLEANUP_QUEUE,
  MONITORING_HISTORY_CLEANUP_QUEUE,
] as const;

type StorageGroup = { websiteId: string; _count: { _all: number }; _sum: { byteSize: bigint | null } };

@Injectable()
export class AdminService implements OnApplicationShutdown {
  private readonly queues: Queue[];
  private readonly browserHealthUrl: URL;

  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService, private readonly config: ConfigService) {
    this.queues = QUEUE_NAMES.map((name) => new Queue(name, { connection: redisConnection(config.getOrThrow<string>("REDIS_URL")) }));
    const browserService = new URL(config.get<string>("BROWSER_SERVICE_URL", "http://127.0.0.1:4080"));
    if (browserService.username || browserService.password || !["http:", "https:"].includes(browserService.protocol)) throw new Error("BROWSER_SERVICE_URL must be an HTTP(S) URL without embedded credentials.");
    this.browserHealthUrl = new URL("/healthz", browserService.origin);
  }

  async dashboard() {
    let database: "ok" | "unavailable" = "ok";
    try { await this.prisma.$queryRaw`SELECT 1`; } catch { database = "unavailable"; }
    if (database !== "ok") throw new ServiceUnavailableException({ message: "The database is unavailable.", dependencies: { database } });

    const now = new Date();
    const [totalUsers, activeUsers, registeredWebsites, activeWebsites, activeSchedules, completedJobs, failedJobs, retryAggregate, openIncidents, storage, baselineStorage, storageGroups, userStorageGroups, recentJobs, redisHealth, browserHealth, workers] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { disabledAt: null } }),
      this.prisma.website.count(),
      this.prisma.website.count({ where: { status: WebsiteStatus.ACTIVE, authorizationRecord: { not: null }, authorizationAcknowledgedAt: { not: null } } }),
      this.prisma.monitoringSchedule.count({ where: { enabled: true, website: { is: { status: WebsiteStatus.ACTIVE, authorizationRecord: { not: null }, authorizationAcknowledgedAt: { not: null } } }, OR: [{ websitePageId: null }, { websitePage: { is: { enabled: true } } }] } }),
      this.prisma.monitoringJob.count({ where: { status: MonitoringJobStatus.COMPLETED } }),
      this.prisma.monitoringJob.count({ where: { status: MonitoringJobStatus.FAILED } }),
      this.prisma.monitoringJob.aggregate({ where: { status: MonitoringJobStatus.FAILED }, _sum: { attemptCount: true } }),
      this.prisma.incident.count({ where: { status: { in: ["OPEN", "ACKNOWLEDGED"] } } }),
      this.prisma.screenshot.aggregate({ where: { storageDeletedAt: null }, _count: { _all: true }, _sum: { byteSize: true } }),
      this.prisma.screenshot.aggregate({ where: { storageDeletedAt: null, purpose: "BASELINE" }, _count: { _all: true }, _sum: { byteSize: true } }),
      this.prisma.screenshot.groupBy({ by: ["websiteId"], where: { storageDeletedAt: null }, _count: { _all: true }, _sum: { byteSize: true } }),
      this.prisma.screenshot.groupBy({ by: ["createdById"], where: { storageDeletedAt: null }, _count: { _all: true }, _sum: { byteSize: true } }),
      this.prisma.backgroundJobRun.findMany({ where: { type: "STORAGE_CLEANUP" }, orderBy: { scheduledFor: "desc" }, take: 10, select: { id: true, status: true, scheduledFor: true, finishedAt: true, durationMs: true, recordsProcessed: true, storageReclaimedBytes: true, errorCode: true, errorSummary: true } }),
      this.redisHealth(),
      this.browserHealth(),
      this.redis.workerHeartbeats().catch(() => []),
    ]);

    const websiteIds = storageGroups.map((row) => row.websiteId);
    const creatorIds = [...new Set(userStorageGroups.flatMap((row) => row.createdById ? [row.createdById] : []))];
    const [websites, creators] = await Promise.all([
      this.prisma.website.findMany({ where: { id: { in: websiteIds } }, select: { id: true, name: true, createdById: true, createdBy: { select: { id: true, email: true, displayName: true } } } }),
      this.prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, email: true, displayName: true } }),
    ]);
    const websiteById = new Map(websites.map((website) => [website.id, website]));
    const creatorById = new Map(creators.map((creator) => [creator.id, creator]));
    const storageByWebsite = storageGroups.map((row: StorageGroup) => ({
      website: websiteById.get(row.websiteId) ? { id: row.websiteId, name: websiteById.get(row.websiteId)!.name } : null,
      owner: websiteById.get(row.websiteId)?.createdBy ? { id: websiteById.get(row.websiteId)!.createdBy!.id, email: websiteById.get(row.websiteId)!.createdBy!.email, displayName: websiteById.get(row.websiteId)!.createdBy!.displayName } : null,
      screenshotCount: row._count._all,
      storageUsedBytes: (row._sum.byteSize ?? 0n).toString(),
    })).sort((a, b) => Number(BigInt(b.storageUsedBytes) - BigInt(a.storageUsedBytes)));
    const storageByUser = userStorageGroups.map((row) => ({
      user: row.createdById ? creatorById.get(row.createdById) ?? null : null,
      screenshotCount: row._count._all,
      storageUsedBytes: (row._sum.byteSize ?? 0n).toString(),
    })).sort((a, b) => Number(BigInt(b.storageUsedBytes) - BigInt(a.storageUsedBytes)));

    const queueResults = await Promise.all(this.queues.map(async (queue) => {
      try {
        const counts = await queue.getJobCounts("wait", "active", "delayed", "completed", "failed", "waiting-children");
        return { name: queue.name, status: "ok" as const, counts: { waiting: counts.wait ?? 0, active: counts.active ?? 0, delayed: counts.delayed ?? 0, completed: counts.completed ?? 0, failed: counts.failed ?? 0, waitingChildren: counts["waiting-children"] ?? 0 } };
      } catch {
        return { name: queue.name, status: "unavailable" as const, counts: null };
      }
    }));

    return {
      generatedAt: now.toISOString(),
      summary: {
        totalUsers,
        activeUsers,
        registeredWebsites,
        activelyMonitoredWebsites: activeWebsites,
        activeMonitoringConfigurations: activeSchedules,
        completedMonitoringJobs: completedJobs,
        failedMonitoringJobs: failedJobs,
        executedMonitoringJobs: completedJobs + failedJobs,
        retryAttemptsOnFailedJobs: retryAggregate._sum.attemptCount ?? 0,
        openIncidents,
        screenshotCount: storage._count._all,
        storageUsedBytes: (storage._sum.byteSize ?? 0n).toString(),
        baselineScreenshotCount: baselineStorage._count._all,
        baselineStorageBytes: (baselineStorage._sum.byteSize ?? 0n).toString(),
      },
      dependencies: { database, redis: redisHealth, worker: workers.length ? "ok" : "unavailable", workers, browser: browserHealth },
      queues: queueResults,
      storage: {
        byWebsite: storageByWebsite,
        byUser: storageByUser,
        retention: {
          screenshotDays: this.configNumber("SCREENSHOT_RETENTION_DAYS", 30),
          differenceImageDays: this.configNumber("DIFFERENCE_IMAGE_RETENTION_DAYS", 30),
          temporaryObjectHours: this.configNumber("TEMPORARY_OBJECT_RETENTION_HOURS", 24),
          monitoringJobDays: this.configNumber("MONITORING_JOB_RETENTION_DAYS", 90),
          cleanupBatchSize: this.configNumber("STORAGE_CLEANUP_BATCH_SIZE", 100),
        },
        cleanupHistory: recentJobs.map((job) => ({ ...job, storageReclaimedBytes: job.storageReclaimedBytes.toString() })),
      },
    };
  }

  async users(query: AdminListQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = search ? { OR: [{ email: { contains: search, mode: "insensitive" } }, { displayName: { contains: search, mode: "insensitive" } }] } : {};
    const [rows, total, sessions, websites, jobs] = await Promise.all([
      this.prisma.user.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize, select: { id: true, email: true, displayName: true, role: true, createdAt: true, disabledAt: true, maxWebsites: true, maxPagesPerWebsite: true, maxActiveSchedules: true } }),
      this.prisma.user.count({ where }),
      this.prisma.session.groupBy({ by: ["userId"], where: { revokedAt: null, expiresAt: { gt: new Date() }, user: { is: where } }, _count: { _all: true } }),
      this.prisma.website.groupBy({ by: ["createdById"], where: { createdById: { not: null }, createdBy: { is: where } }, _count: { _all: true } }),
      this.prisma.monitoringJob.groupBy({ by: ["requestedById"], where: { requestedById: { not: null }, requestedBy: { is: where } }, _count: { _all: true } }),
    ]);
    const sessionCounts = new Map(sessions.map((row) => [row.userId, row._count._all]));
    const websiteCounts = new Map(websites.flatMap((row) => row.createdById ? [[row.createdById, row._count._all] as const] : []));
    const jobCounts = new Map(jobs.flatMap((row) => row.requestedById ? [[row.requestedById, row._count._all] as const] : []));
    return { users: rows.map((row) => ({ ...row, statistics: { activeSessions: sessionCounts.get(row.id) ?? 0, websitesCreated: websiteCounts.get(row.id) ?? 0, monitoringJobsRequested: jobCounts.get(row.id) ?? 0 } })), total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async setUserStatus(actor: AuthenticatedUser, targetId: string, suspended: boolean) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sitesentinel:admin-last-active-user'))`;
        const target = await tx.user.findUnique({ where: { id: targetId }, select: { id: true, role: true, disabledAt: true } });
        if (!target) throw new NotFoundException("User not found.");
        if (suspended && target.role === UserRole.ADMIN && !target.disabledAt) await this.assertAnotherActiveAdmin(tx, target.id);
        const now = new Date();
        const updated = await tx.user.update({ where: { id: target.id }, data: { disabledAt: suspended ? now : null }, select: { id: true, disabledAt: true, role: true } });
        const revoked = suspended ? await tx.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: now } }) : { count: 0 };
        await tx.auditLog.create({ data: { actorId: actor.id, action: suspended ? "ADMIN_USER_SUSPENDED" : "ADMIN_USER_REACTIVATED", targetType: "User", targetId, details: { role: target.role, revokedSessions: revoked.count } } });
        return { user: updated, revokedSessions: revoked.count };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isPrismaCode(error, "P2034")) throw new ConflictException("Another administrator change was processed concurrently. Refresh user status and try again.");
      throw error;
    }
  }

  async setUserRole(actor: AuthenticatedUser, targetId: string, role: UserRole) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sitesentinel:admin-last-active-user'))`;
        const target = await tx.user.findUnique({ where: { id: targetId }, select: { id: true, role: true, disabledAt: true } });
        if (!target) throw new NotFoundException("User not found.");
        if (role === UserRole.USER && target.role === UserRole.ADMIN && !target.disabledAt) await this.assertAnotherActiveAdmin(tx, target.id);
        const updated = await tx.user.update({ where: { id: target.id }, data: { role }, select: { id: true, role: true, disabledAt: true } });
        await tx.auditLog.create({ data: { actorId: actor.id, action: "ADMIN_USER_ROLE_CHANGED", targetType: "User", targetId, details: { previousRole: target.role, role } } });
        return { user: updated };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isPrismaCode(error, "P2034")) throw new ConflictException("Another administrator change was processed concurrently. Refresh user roles and try again.");
      throw error;
    }
  }

  async setUserLimits(actor: AuthenticatedUser, targetId: string, limits: AdminUserLimitsDto) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { id: targetId }, select: { id: true } });
      if (!existing) throw new NotFoundException("User not found.");
      const updated = await tx.user.update({ where: { id: targetId }, data: limits, select: { id: true, maxWebsites: true, maxPagesPerWebsite: true, maxActiveSchedules: true } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: "ADMIN_USER_LIMITS_CHANGED", targetType: "User", targetId, details: { ...limits } } });
      return { user: updated };
    });
  }

  async revokeSessions(actor: AuthenticatedUser, targetId: string) {
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
    if (!target) throw new NotFoundException("User not found.");
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const revoked = await tx.session.updateMany({ where: { userId: targetId, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: "ADMIN_USER_SESSIONS_REVOKED", targetType: "User", targetId, details: { revokedSessions: revoked.count } } });
      return { revokedSessions: revoked.count };
    });
  }

  async websites(query: AdminListQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const search = query.search?.trim();
    const where: Prisma.WebsiteWhereInput = search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { rootUrl: { contains: search, mode: "insensitive" } }, { workspace: { memberships: { some: { user: { email: { contains: search, mode: "insensitive" } } } } } }] } : {};
    const [rows, total, usage] = await Promise.all([
      this.prisma.website.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize, select: { id: true, name: true, rootUrl: true, normalizedHost: true, status: true, authorizationAcknowledgedAt: true, createdAt: true, updatedAt: true, storageQuotaBytes: true, workspaceId: true, workspace: { select: { name: true } }, createdBy: { select: { id: true, displayName: true, email: true } }, _count: { select: { pages: true, monitoringSchedules: { where: { enabled: true } } } } } }),
      this.prisma.website.count({ where }),
      this.prisma.screenshot.groupBy({ by: ["websiteId"], where: { storageDeletedAt: null }, _count: { _all: true }, _sum: { byteSize: true } }),
    ]);
    const usageByWebsite = new Map(usage.map((row) => [row.websiteId, { screenshotCount: row._count._all, storageUsedBytes: (row._sum.byteSize ?? 0n).toString() }]));
    const since = new Date(Date.now() - 30 * 86_400_000);
    const jobUsage = await this.prisma.monitoringJob.groupBy({ by: ["websiteId"], where: { websiteId: { in: rows.map(({ id }) => id) }, scheduledFor: { gte: since } }, _count: { _all: true }, _sum: { attemptCount: true } });
    const jobsByWebsite = new Map(jobUsage.map((row) => [row.websiteId, { jobsLast30Days: row._count._all, attemptsLast30Days: row._sum.attemptCount ?? 0 }]));
    return { websites: rows.map(({ storageQuotaBytes, rootUrl, ...row }) => ({ ...row, rootUrl: safeWebsiteUrl(rootUrl), storageQuotaBytes: storageQuotaBytes.toString(), usage: { screenshotCount: usageByWebsite.get(row.id)?.screenshotCount ?? 0, storageUsedBytes: usageByWebsite.get(row.id)?.storageUsedBytes ?? "0", jobsLast30Days: jobsByWebsite.get(row.id)?.jobsLast30Days ?? 0, attemptsLast30Days: jobsByWebsite.get(row.id)?.attemptsLast30Days ?? 0 } })), total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async setWebsiteStatus(actor: AuthenticatedUser, websiteId: string, suspended: boolean) {
    const current = await this.prisma.website.findUnique({ where: { id: websiteId }, select: { id: true, workspaceId: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true } });
    if (!current) throw new NotFoundException("Website not found.");
    if (current.status === WebsiteStatus.ARCHIVED) throw new ConflictException("Archived websites cannot be resumed or suspended through monitoring controls.");
    if (!suspended && (!current.authorizationRecord || !current.authorizationAcknowledgedAt)) throw new ConflictException("This website has no recorded ownership or written authorization acknowledgement and cannot be resumed.");
    const status = suspended ? WebsiteStatus.PAUSED : WebsiteStatus.ACTIVE;
    const website = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.website.update({ where: { id: current.id }, data: { status } });
      await tx.auditLog.create({ data: { workspaceId: current.workspaceId, actorId: actor.id, action: suspended ? "ADMIN_WEBSITE_MONITORING_SUSPENDED" : "ADMIN_WEBSITE_MONITORING_RESUMED", targetType: "Website", targetId: current.id, details: { previousStatus: current.status, status } } });
      return updated;
    });
    return { website: { id: website.id, status: website.status } };
  }

  async setWebsiteLimits(actor: AuthenticatedUser, websiteId: string, storageQuotaBytes: string) {
    const quota = BigInt(storageQuotaBytes);
    if (quota < 10_485_760n || quota > 549_755_813_888n) throw new ConflictException("Website storage quota must be between 10 MiB and 512 GiB.");
    const current = await this.prisma.website.findUnique({ where: { id: websiteId }, select: { id: true, workspaceId: true, storageQuotaBytes: true } });
    if (!current) throw new NotFoundException("Website not found.");
    const website = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.website.update({ where: { id: websiteId }, data: { storageQuotaBytes: quota }, select: { id: true, storageQuotaBytes: true } });
      await tx.auditLog.create({ data: { workspaceId: current.workspaceId, actorId: actor.id, action: "ADMIN_WEBSITE_STORAGE_LIMIT_CHANGED", targetType: "Website", targetId: websiteId, details: { previousQuotaBytes: current.storageQuotaBytes.toString(), storageQuotaBytes } } });
      return updated;
    });
    return { website: { id: website.id, storageQuotaBytes: website.storageQuotaBytes.toString() } };
  }

  async auditLogs(query: AdminAuditQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const search = query.search?.trim();
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: { contains: query.action, mode: "insensitive" } } : {}),
      ...(query.targetType ? { targetType: { contains: query.targetType, mode: "insensitive" } } : {}),
      ...(search ? { OR: [{ action: { contains: search, mode: "insensitive" } }, { targetType: { contains: search, mode: "insensitive" } }, { targetId: { contains: search, mode: "insensitive" } }, { actor: { is: { email: { contains: search, mode: "insensitive" } } } }, { actor: { is: { displayName: { contains: search, mode: "insensitive" } } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize, select: { id: true, action: true, targetType: true, targetId: true, createdAt: true, actor: { select: { id: true, email: true, displayName: true } }, workspace: { select: { id: true, name: true } } } }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { logs: rows, total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async failedJobs(query: AdminListQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const search = query.search?.trim();
    const where: Prisma.MonitoringJobWhereInput = {
      status: MonitoringJobStatus.FAILED,
      ...(search ? { OR: [{ errorCode: { contains: search, mode: "insensitive" } }, { errorSummary: { contains: search, mode: "insensitive" } }, { website: { name: { contains: search, mode: "insensitive" } } }] } : {}),
    };
    const [jobs, total] = await Promise.all([
      this.prisma.monitoringJob.findMany({ where, orderBy: [{ finishedAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize, select: { id: true, type: true, status: true, queueName: true, scheduledFor: true, startedAt: true, finishedAt: true, durationMs: true, attemptCount: true, maxAttempts: true, errorCode: true, errorSummary: true, workerId: true, website: { select: { id: true, name: true, status: true } }, websitePage: { select: { id: true, name: true, enabled: true } } } }),
      this.prisma.monitoringJob.count({ where }),
    ]);
    return { jobs, total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async failedNotificationDeliveries(query: AdminListQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const search = query.search?.trim();
    const where: Prisma.NotificationDeliveryWhereInput = {
      status: DeliveryStatus.FAILED,
      ...(search ? { OR: [
        { errorCode: { contains: search, mode: "insensitive" } },
        { notificationChannel: { is: { name: { contains: search, mode: "insensitive" } } } },
        { website: { is: { name: { contains: search, mode: "insensitive" } } } },
      ] } : {}),
    };
    const [deliveries, total] = await Promise.all([
      this.prisma.notificationDelivery.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize, select: { id: true, eventType: true, status: true, attemptCount: true, manualRetryCount: true, errorCode: true, responseCode: true, createdAt: true, updatedAt: true, notificationChannel: { select: { id: true, name: true, provider: true, enabled: true } }, website: { select: { id: true, name: true } } } }),
      this.prisma.notificationDelivery.count({ where }),
    ]);
    return { deliveries, total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async retryNotificationDelivery(actor: AuthenticatedUser, deliveryId: string, retryService: { retryAsAdmin(user: AuthenticatedUser, deliveryId: string): Promise<{ deliveryId: string; status: DeliveryStatus; retryGeneration: number }> }) {
    return retryService.retryAsAdmin(actor, deliveryId);
  }

  async retryJob(actor: AuthenticatedUser, jobId: string, retryService: { retryAsAdmin(user: AuthenticatedUser, jobId: string): Promise<{ jobId: string; status: MonitoringJobStatus }> }) {
    const result = await retryService.retryAsAdmin(actor, jobId);
    return result;
  }

  async onApplicationShutdown(): Promise<void> { await Promise.all(this.queues.map((queue) => queue.close())); }

  private async assertAnotherActiveAdmin(tx: Prisma.TransactionClient, excludedId: string) {
    const count = await tx.user.count({ where: { id: { not: excludedId }, role: UserRole.ADMIN, disabledAt: null } });
    if (count === 0) throw new ConflictException("The final active administrator cannot be suspended or demoted.");
  }

  private async redisHealth(): Promise<"ok" | "unavailable"> {
    try { await this.redis.ping(); return "ok"; } catch { return "unavailable"; }
  }

  private async browserHealth(): Promise<"ok" | "unavailable"> {
    try {
      const response = await fetch(this.browserHealthUrl, { signal: AbortSignal.timeout(2000), redirect: "error" });
      if (!response.ok) return "unavailable";
      const body = await response.json() as { status?: unknown; service?: unknown };
      return body.status === "ok" && body.service === "browser" ? "ok" : "unavailable";
    } catch { return "unavailable"; }
  }

  private configNumber(name: string, fallback: number): number {
    const value = Number(this.config.get<string>(name, String(fallback)));
    return Number.isSafeInteger(value) && value > 0 ? value : fallback;
  }
}

function redisConnection(value: string) {
  const url = new URL(value);
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") throw new Error("REDIS_URL must use redis:// or rediss://.");
  return { host: url.hostname, port: Number(url.port || 6379), ...(url.username ? { username: decodeURIComponent(url.username) } : {}), ...(url.password ? { password: decodeURIComponent(url.password) } : {}), ...(url.pathname.length > 1 ? { db: Number(url.pathname.slice(1)) } : {}), ...(url.protocol === "rediss:" ? { tls: {} } : {}), maxRetriesPerRequest: null, enableReadyCheck: true };
}

function safeWebsiteUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch { return "Invalid registered URL"; }
}

function isPrismaCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === code);
}

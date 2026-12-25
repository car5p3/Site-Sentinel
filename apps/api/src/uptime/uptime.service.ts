import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { CheckStatus, IncidentType, MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import type { UptimeCheckRecord, UptimePageStats, UptimeWindowStats } from "@sitesentinel/shared-types";
import type { AuthenticatedUser } from "../auth/auth.types";
import { OutboundUrlValidationError } from "@sitesentinel/monitoring";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { UptimeQueueService } from "./uptime-queue.service";
import type { UptimeListQueryDto } from "./dto/uptime.dto";
import { UPTIME_CHECK_QUEUE } from "@sitesentinel/shared-types";
import { ManualCheckRateLimitService } from "../security/resource-limits.service";

const queueName = UPTIME_CHECK_QUEUE;
const recentCheckLimit = 100;
const dayMs = 24 * 60 * 60 * 1000;

@Injectable()
export class UptimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: UptimeQueueService,
    private readonly urlSecurity: OutboundUrlSecurityService,
    private readonly manualRateLimit: ManualCheckRateLimitService,
  ) {}

  async list(user: AuthenticatedUser, query: UptimeListQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const search = query.search?.trim();
    const where: Prisma.WebsitePageWhereInput = {
      enabled: true,
      website: { status: WebsiteStatus.ACTIVE, workspace: { memberships: { some: { userId: user.id } } } },
      monitorConfig: { is: { OR: [{ uptimeEnabled: true }, { keywordEnabled: true }] } },
      ...(search ? { OR: [
        { name: { contains: search, mode: "insensitive" } },
        { url: { contains: search, mode: "insensitive" } },
        { website: { name: { contains: search, mode: "insensitive" } } },
      ] } : {}),
    };
    const [pages, total] = await Promise.all([
      this.prisma.websitePage.findMany({
        where,
        orderBy: [{ website: { name: "asc" } }, { sortOrder: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          website: { select: { id: true, name: true } },
          monitorConfig: { select: { uptimeEnabled: true, keywordEnabled: true } },
          uptimeChecks: { orderBy: [{ checkedAt: "desc" }, { id: "desc" }], take: 1 },
        },
      }),
      this.prisma.websitePage.count({ where }),
    ]);
    return {
      pages: pages.map((row) => {
        const latestCheck = row.uptimeChecks[0] ? serializeCheck(row.uptimeChecks[0]) : null;
        return {
          website: row.website,
          page: { id: row.id, name: row.name, url: row.url },
          currentStatus: latestCheck ? currentStatus(latestCheck) : "UNKNOWN",
          latestCheck,
          uptimeEnabled: row.monitorConfig?.uptimeEnabled ?? false,
          keywordEnabled: row.monitorConfig?.keywordEnabled ?? false,
        };
      }),
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
    };
  }

  async pageStats(user: AuthenticatedUser, websiteId: string, pageId: string): Promise<UptimePageStats> {
    const page = await this.findAuthorizedPage(user.id, websiteId, pageId, false);
    if (!page.monitorConfig) throw new ConflictException("Configure uptime or keyword monitoring before loading this page's HTTP history.");
    const config = page.monitorConfig;
    await this.manualRateLimit.assertAllowed(user.id, "monitoring-check");
    const now = new Date();
    const starts = { day: new Date(now.getTime() - dayMs), week: new Date(now.getTime() - 7 * dayMs), month: new Date(now.getTime() - 30 * dayMs) };

    const [latest, recentChecks, lastSuccessful, lastFailed, aggregate, percentileRows, outageRows, uptime24h, uptime7d, uptime30d] = await Promise.all([
      this.prisma.uptimeCheck.findFirst({ where: { websitePageId: pageId }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }] }),
      this.prisma.uptimeCheck.findMany({ where: { websitePageId: pageId }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }], take: recentCheckLimit }),
      this.prisma.uptimeCheck.findFirst({ where: { websitePageId: pageId, status: CheckStatus.SUCCESS }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }], select: { checkedAt: true } }),
      this.prisma.uptimeCheck.findFirst({ where: { websitePageId: pageId, status: { in: [CheckStatus.FAILURE, CheckStatus.ERROR] } }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }], select: { checkedAt: true } }),
      this.prisma.uptimeCheck.aggregate({ where: { websitePageId: pageId, checkedAt: { gte: starts.month }, status: { not: CheckStatus.MAINTENANCE }, responseTimeMs: { not: null } }, _avg: { responseTimeMs: true }, _min: { responseTimeMs: true }, _max: { responseTimeMs: true } }),
      this.prisma.$queryRaw<Array<{ p95: number | null }>>`SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY "response_time_ms") AS "p95" FROM "uptime_checks" WHERE "website_page_id" = ${pageId}::uuid AND "checked_at" >= ${starts.month} AND "status" <> 'MAINTENANCE'::"check_status" AND "response_time_ms" IS NOT NULL`,
      this.prisma.incident.findMany({ where: { websitePageId: pageId, type: { in: [IncidentType.WEBSITE_DOWN, IncidentType.UPTIME] }, detectedAt: { lt: now }, OR: [{ resolvedAt: null }, { resolvedAt: { gt: starts.month } }] }, orderBy: [{ detectedAt: "desc" }, { id: "desc" }], take: 100, select: { id: true, status: true, detectedAt: true, lastSeenAt: true, resolvedAt: true, failureCount: true, details: true } }),
      this.windowStats(pageId, starts.day, now),
      this.windowStats(pageId, starts.week, now),
      this.windowStats(pageId, starts.month, now),
    ]);

    return {
      website: { id: page.website.id, name: page.website.name },
      page: { id: page.id, name: page.name, url: page.url },
      currentStatus: latest ? currentStatus(serializeCheck(latest)) : "UNKNOWN",
      latestCheck: latest ? serializeCheck(latest) : null,
      uptime24h,
      uptime7d,
      uptime30d,
      averageResponseTimeMs: aggregate._avg.responseTimeMs === null ? null : Math.round(aggregate._avg.responseTimeMs),
      minimumResponseTimeMs: aggregate._min.responseTimeMs,
      maximumResponseTimeMs: aggregate._max.responseTimeMs,
      p95ResponseTimeMs: percentileRows[0]?.p95 === null || percentileRows[0]?.p95 === undefined ? null : Math.round(Number(percentileRows[0].p95)),
      lastSuccessfulCheckAt: lastSuccessful?.checkedAt.toISOString() ?? null,
      lastFailedCheckAt: lastFailed?.checkedAt.toISOString() ?? null,
      recentChecks: recentChecks.map(serializeCheck),
      outages: outageRows.map((outage) => ({ id: outage.id, status: outage.status, detectedAt: outage.detectedAt.toISOString(), lastSeenAt: outage.lastSeenAt?.toISOString() ?? null, resolvedAt: outage.resolvedAt?.toISOString() ?? null, failureCount: outage.failureCount, details: outage.details })),
      configuration: {
        uptimeEnabled: config.uptimeEnabled,
        uptimeIntervalMinutes: config.uptimeIntervalMinutes,
        uptimeTimeoutMs: config.uptimeTimeoutMs,
        maxRedirects: config.maxRedirects,
        maxResponseBytes: config.maxResponseBytes,
        expectedStatusCodes: config.expectedStatusCodes,
        keywordEnabled: config.keywordEnabled,
        keywordIntervalMinutes: config.keywordIntervalMinutes,
        requiredKeywords: config.requiredKeywords,
        keywordCaseSensitive: config.keywordCaseSensitive,
        keywordMatchMode: config.keywordMatchMode,
      },
    };
  }

  async run(user: AuthenticatedUser, websiteId: string, pageId: string) {
    const page = await this.findAuthorizedPage(user.id, websiteId, pageId, true);
    if (!page.website.authorizationAcknowledgedAt || !page.website.authorizationRecord) throw new ForbiddenException("Written website authorization must be acknowledged before HTTP checks.");
    if (!page.enabled || page.website.status !== WebsiteStatus.ACTIVE) throw new ConflictException("Resume the website and page before running an HTTP check.");
    if (!page.monitorConfig || (!page.monitorConfig.uptimeEnabled && !page.monitorConfig.keywordEnabled)) throw new ConflictException("Enable uptime or keyword monitoring in this page's settings first.");
    const config = page.monitorConfig;
    try {
      const [root, target] = await Promise.all([this.urlSecurity.validate(page.website.rootUrl), this.urlSecurity.validate(page.url)]);
      this.urlSecurity.assertWithinWebsiteScope(root.url.href, target.url.href);
    } catch (error) {
      throw new BadRequestException(error instanceof OutboundUrlValidationError ? error.message : "The registered page no longer passes public URL and authorized-scope validation.");
    }

    let job: { id: string; status: MonitoringJobStatus; createdAt: Date; maxAttempts: number };
    try {
      job = await this.prisma.$transaction(async (tx) => {
        const active = await tx.monitoringJob.findFirst({ where: { websitePageId: pageId, type: MonitoringJobType.UPTIME, queueName, status: { in: [MonitoringJobStatus.PENDING, MonitoringJobStatus.RUNNING, MonitoringJobStatus.RETRYING, MonitoringJobStatus.QUEUED, MonitoringJobStatus.ACTIVE] } }, select: { id: true } });
        if (active) throw new ConflictException("An HTTP check is already queued or running for this page.");
        return tx.monitoringJob.create({
          data: {
            workspaceId: page.website.workspaceId,
            websiteId,
            websitePageId: pageId,
            type: MonitoringJobType.UPTIME,
            status: MonitoringJobStatus.PENDING,
            queueName,
            scheduledFor: new Date(),
            maxAttempts: 3,
            requestedById: user.id,
            captureConfig: {
              version: 1,
              pageUrl: page.url,
              authorizedRootUrl: page.website.rootUrl,
              configurationUpdatedAt: config.updatedAt.toISOString(),
              uptimeEnabled: config.uptimeEnabled,
              expectedStatusCodes: config.expectedStatusCodes,
              timeoutMs: config.uptimeTimeoutMs,
              maxRedirects: config.maxRedirects,
              maxResponseBytes: config.maxResponseBytes,
              keywordEnabled: config.keywordEnabled,
              expectedKeywords: config.keywordEnabled ? config.requiredKeywords : [],
              keywordCaseSensitive: config.keywordCaseSensitive,
              keywordMatchMode: config.keywordMatchMode,
            },
          },
          select: { id: true, status: true, createdAt: true, maxAttempts: true },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (error && typeof error === "object" && "code" in error && String((error as { code?: unknown }).code) === "P2034") throw new ConflictException("An HTTP check was queued by another request. Refresh and try again.");
      throw error;
    }

    try {
      await this.queue.enqueue(job.id);
    } catch {
      await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.FAILED, errorCode: "QUEUE_UNAVAILABLE", errorSummary: "The HTTP check could not be queued. Try again shortly.", finishedAt: new Date() } });
      throw new ServiceUnavailableException("The uptime check queue is unavailable. Try again shortly.");
    }
    return { jobId: job.id, status: job.status, queuedAt: job.createdAt.toISOString(), maxAttempts: job.maxAttempts };
  }

  private async windowStats(pageId: string, start: Date, end: Date): Promise<UptimeWindowStats> {
    const where: Prisma.UptimeCheckWhereInput = { websitePageId: pageId, checkedAt: { gte: start, lte: end }, status: { not: CheckStatus.MAINTENANCE } };
    const [totalChecks, successfulChecks, incidents] = await Promise.all([
      this.prisma.uptimeCheck.count({ where }),
      this.prisma.uptimeCheck.count({ where: { ...where, status: CheckStatus.SUCCESS } }),
      this.prisma.incident.findMany({ where: { websitePageId: pageId, type: { in: [IncidentType.WEBSITE_DOWN, IncidentType.UPTIME] }, detectedAt: { lt: end }, OR: [{ resolvedAt: null }, { resolvedAt: { gt: start } }] }, select: { detectedAt: true, resolvedAt: true } }),
    ]);
    const maintenance = await this.prisma.maintenanceWindow.findMany({
      where: { enabled: true, OR: [{ websitePageId: pageId }, { websitePageId: null, website: { pages: { some: { id: pageId } } } }], startsAt: { lt: end }, endsAt: { gt: start } },
      select: { startsAt: true, endsAt: true },
    });
    const downtimeMs = incidents.reduce((total, incident) => {
      const outageStart = Math.max(start.getTime(), incident.detectedAt.getTime());
      const outageEnd = Math.min(end.getTime(), incident.resolvedAt?.getTime() ?? end.getTime());
      const outageDuration = Math.max(0, outageEnd - outageStart);
      const overlaps = maintenance
        .map(({ startsAt, endsAt }) => [Math.max(outageStart, startsAt.getTime()), Math.min(outageEnd, endsAt.getTime())] as const)
        .filter(([from, to]) => to > from)
        .sort(([left], [right]) => left - right);
      let excluded = 0;
      let currentStart = -1;
      let currentEnd = -1;
      for (const [from, to] of overlaps) {
        if (currentStart < 0) { currentStart = from; currentEnd = to; }
        else if (from <= currentEnd) currentEnd = Math.max(currentEnd, to);
        else { excluded += currentEnd - currentStart; currentStart = from; currentEnd = to; }
      }
      if (currentStart >= 0) excluded += currentEnd - currentStart;
      return total + Math.max(0, outageDuration - excluded);
    }, 0);
    return { uptimePercent: totalChecks ? Math.round((successfulChecks / totalChecks) * 10000) / 100 : null, successfulChecks, totalChecks, downtimeMs };
  }

  private async findAuthorizedPage(userId: string, websiteId: string, pageId: string, write: boolean) {
    const page = await this.prisma.websitePage.findFirst({
      where: { id: pageId, websiteId, website: { workspace: { memberships: { some: { userId } } } } },
      include: { website: { select: { id: true, name: true, workspaceId: true, rootUrl: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true } }, monitorConfig: true },
    });
    if (!page) throw new NotFoundException("Website page not found.");
    if (write) {
      const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: page.website.workspaceId, userId } }, select: { role: true } });
      if (!membership) throw new NotFoundException("Website page not found.");
      if (membership.role === "VIEWER") throw new ForbiddenException("You have read-only access to this website page.");
    }
    return page;
  }
}

function currentStatus(check: UptimeCheckRecord): "UNKNOWN" | "UP" | "DOWN" | "MAINTENANCE" {
  if (check.status === CheckStatus.MAINTENANCE) return "MAINTENANCE";
  return check.status === CheckStatus.SUCCESS ? "UP" : "DOWN";
}

function serializeCheck(row: {
  id: string; monitoringJobId: string | null; status: CheckStatus; httpStatusCode: number | null; responseTimeMs: number | null; keywordMatched: boolean | null;
  keywordErrorCode: string | null; errorCode: string | null; failureMessage: string | null; redirectCount: number; redirectChain: Prisma.JsonValue; checkedAt: Date;
}): UptimeCheckRecord {
  const redirectChain = Array.isArray(row.redirectChain) ? row.redirectChain.filter((item): item is string => typeof item === "string") : [];
  return { id: row.id, monitoringJobId: row.monitoringJobId, status: row.status, httpStatusCode: row.httpStatusCode, responseTimeMs: row.responseTimeMs, keywordMatched: row.keywordMatched, keywordErrorCode: row.keywordErrorCode, errorCode: row.errorCode, failureMessage: row.failureMessage, redirectCount: row.redirectCount, redirectChain, checkedAt: row.checkedAt.toISOString() };
}

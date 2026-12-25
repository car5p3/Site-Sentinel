import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { CheckStatus, MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import { DOMAIN_MONITORING_QUEUE, type DomainCheckRecord, type DomainExpirationRecord } from "@sitesentinel/shared-types";
import { registrableDomain } from "@sitesentinel/monitoring";
import type { AuthenticatedUser } from "../auth/auth.types";
import { DomainQueueService } from "./domain-queue.service";
import type { DomainExpirationListQueryDto, ManualDomainExpiryDto } from "./domain-expiration.dto";
import { ManualCheckRateLimitService } from "../security/resource-limits.service";

const queueName = DOMAIN_MONITORING_QUEUE;
const dayMs = 24 * 60 * 60 * 1000;
const historyLimit = 30;

@Injectable()
export class DomainExpirationService {
  constructor(private readonly prisma: PrismaService, private readonly queue: DomainQueueService, private readonly manualRateLimit: ManualCheckRateLimitService) {}

  async list(user: AuthenticatedUser, query: DomainExpirationListQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const search = query.search?.trim();
    const where: Prisma.WebsiteWhereInput = {
      workspace: { memberships: { some: { userId: user.id } } },
      ...(query.websiteId ? { id: query.websiteId } : {}),
      OR: [{ domainMonitoringEnabled: true }, { manualDomainExpiresAt: { not: null } }, { domainChecks: { some: {} } }],
      ...(search ? { AND: [{ OR: [
        { name: { contains: search, mode: "insensitive" } },
        { rootUrl: { contains: search, mode: "insensitive" } },
        { normalizedHost: { contains: search, mode: "insensitive" } },
      ] }] } : {}),
    };
    const [websites, total] = await Promise.all([
      this.prisma.website.findMany({
        where,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          manualDomainExpiryVerifiedBy: { select: { id: true, displayName: true } },
          domainChecks: { orderBy: [{ checkedAt: "desc" }, { id: "desc" }], take: historyLimit, include: { verifiedBy: { select: { id: true, displayName: true } } } },
        },
      }),
      this.prisma.website.count({ where }),
    ]);
    const records = websites.flatMap((website) => {
      const domain = registrableDomain(website.normalizedHost);
      return domain ? [this.toRecord(website, domain)] : [];
    });
    return { domains: records, total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async history(user: AuthenticatedUser, websiteId: string) {
    const website = await this.findWebsite(user.id, websiteId, false);
    const domain = registrableDomain(website.normalizedHost);
    if (!domain) throw new BadRequestException("The registered website host is not a registrable public domain.");
    const checks = await this.prisma.domainCheck.findMany({ where: { websiteId, domain }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }], take: 100, include: { verifiedBy: { select: { id: true, displayName: true } } } });
    return { domain, history: checks.map(serializeCheck) };
  }

  async jobStatus(user: AuthenticatedUser, jobId: string) {
    const job = await this.prisma.monitoringJob.findFirst({ where: { id: jobId, type: MonitoringJobType.DOMAIN, website: { workspace: { memberships: { some: { userId: user.id } } } } }, include: { domainChecks: { take: 1, orderBy: [{ checkedAt: "desc" }, { id: "desc" }], include: { verifiedBy: { select: { id: true, displayName: true } } } } } });
    if (!job) throw new NotFoundException("Domain refresh job not found.");
    return { jobId: job.id, status: job.status, errorCode: job.errorCode, errorSummary: job.errorSummary, check: job.domainChecks[0] ? serializeCheck(job.domainChecks[0]) : null };
  }

  async setManualExpiry(user: AuthenticatedUser, websiteId: string, dto: ManualDomainExpiryDto) {
    const website = await this.findWebsite(user.id, websiteId, true);
    if (!website.authorizationAcknowledgedAt || !website.authorizationRecord) throw new ForbiddenException("Website ownership or written authorization must be acknowledged before domain monitoring.");
    const domain = registrableDomain(website.normalizedHost);
    if (!domain) throw new BadRequestException("The registered website host is not a registrable public domain.");
    const expiresAt = parseManualDate(dto.expiresAt);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const updatedWebsite = await tx.website.update({ where: { id: websiteId }, data: { manualDomainExpiresAt: expiresAt, manualDomainExpiryVerifiedAt: now, manualDomainExpiryVerifiedById: user.id } });
      await tx.domainCheck.create({ data: { websiteId, domain, lookupSource: "MANUAL", status: CheckStatus.SUCCESS, expiresAt, verifiedById: user.id, verificationNote: dto.note?.trim() || null, checkedAt: now } });
      await tx.auditLog.create({ data: { workspaceId: website.workspaceId, actorId: user.id, action: "domain.expiry.manual.verify", targetType: "website", targetId: websiteId, details: { domain, expiresAt: expiresAt.toISOString(), note: dto.note?.trim() || null } } });
      await this.prepareReminderEvents(tx, websiteId, domain, expiresAt, updatedWebsite.domainReminderDays, now);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { status: "verified", domain, expiresAt: expiresAt.toISOString(), verifiedAt: now.toISOString() };
  }

  async run(user: AuthenticatedUser, websiteId: string) {
    const website = await this.findWebsite(user.id, websiteId, true);
    if (!website.authorizationAcknowledgedAt || !website.authorizationRecord) throw new ForbiddenException("Website ownership or written authorization must be acknowledged before domain monitoring.");
    if (website.status !== WebsiteStatus.ACTIVE || !website.domainMonitoringEnabled) throw new ConflictException("Enable domain monitoring and resume the website before refreshing domain information.");
    const domain = registrableDomain(website.normalizedHost);
    if (!domain) throw new BadRequestException("The registered website host is not a registrable public domain.");
    await this.manualRateLimit.assertAllowed(user.id, "monitoring-check");

    let job: { id: string; status: MonitoringJobStatus; createdAt: Date; maxAttempts: number };
    try {
      job = await this.prisma.$transaction(async (tx) => {
        const active = await tx.monitoringJob.findFirst({ where: { websiteId, type: MonitoringJobType.DOMAIN, queueName, status: { in: [MonitoringJobStatus.PENDING, MonitoringJobStatus.RUNNING, MonitoringJobStatus.RETRYING, MonitoringJobStatus.QUEUED, MonitoringJobStatus.ACTIVE] } }, select: { id: true } });
        if (active) throw new ConflictException("A domain refresh is already queued or running for this website.");
        return tx.monitoringJob.create({ data: {
          workspaceId: website.workspaceId,
          websiteId,
          type: MonitoringJobType.DOMAIN,
          status: MonitoringJobStatus.PENDING,
          queueName,
          scheduledFor: new Date(),
          maxAttempts: 3,
          requestedById: user.id,
          captureConfig: { version: 1, domain, rootUrl: website.rootUrl, configurationUpdatedAt: website.updatedAt.toISOString() },
        }, select: { id: true, status: true, createdAt: true, maxAttempts: true } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (error && typeof error === "object" && "code" in error && String((error as { code?: unknown }).code) === "P2034") throw new ConflictException("A domain refresh was queued concurrently. Refresh the page and try again.");
      throw error;
    }
    try { await this.queue.enqueue(job.id); }
    catch {
      await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.FAILED, errorCode: "QUEUE_UNAVAILABLE", errorSummary: "The domain refresh could not be queued. Try again shortly.", finishedAt: new Date() } });
      throw new ServiceUnavailableException("The domain monitoring queue is unavailable. Try again shortly.");
    }
    return { jobId: job.id, status: job.status, queuedAt: job.createdAt.toISOString(), maxAttempts: job.maxAttempts };
  }

  private async findWebsite(userId: string, websiteId: string, write: boolean) {
    const website = await this.prisma.website.findFirst({ where: { id: websiteId, workspace: { memberships: { some: { userId } } } } });
    if (!website) throw new NotFoundException("Website not found.");
    if (write) {
      const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: website.workspaceId, userId } }, select: { role: true } });
      if (!membership) throw new NotFoundException("Website not found.");
      if (membership.role === "VIEWER") throw new ForbiddenException("You have read-only access to this website.");
    }
    return website;
  }

  private toRecord(website: Prisma.WebsiteGetPayload<{ include: { manualDomainExpiryVerifiedBy: { select: { id: true; displayName: true } }; domainChecks: { include: { verifiedBy: { select: { id: true; displayName: true } } } } } }>, domain: string): DomainExpirationRecord {
    const history = website.domainChecks.filter((check) => check.domain === domain).map(serializeCheck);
    const latest = history[0] ?? null;
    const automatic = website.domainChecks.find((check) => check.domain === domain && (check.lookupSource === "RDAP" || check.lookupSource === "WHOIS") && check.status === CheckStatus.SUCCESS && check.expiresAt !== null) ?? null;
    const manualIsNewer = website.manualDomainExpiresAt && website.manualDomainExpiryVerifiedAt && (!automatic || website.manualDomainExpiryVerifiedAt > automatic.checkedAt);
    const expiresAt = manualIsNewer ? website.manualDomainExpiresAt : automatic?.expiresAt ?? website.manualDomainExpiresAt;
    const source = manualIsNewer || (!automatic && website.manualDomainExpiresAt) ? "MANUAL" : automatic?.lookupSource ?? (latest?.source ?? "UNKNOWN");
    const now = Date.now();
    const daysRemaining = expiresAt ? Math.ceil((expiresAt.getTime() - now) / dayMs) : null;
    const status = !expiresAt ? "UNKNOWN" : expiresAt.getTime() <= now ? "EXPIRED" : daysRemaining !== null && daysRemaining <= Math.max(...website.domainReminderDays, 60) ? "EXPIRING" : "ACTIVE";
    const metadata = website.domainChecks.find((check) => check.domain === domain && check.lookupSource !== "MANUAL" && check.status === CheckStatus.SUCCESS) ?? null;
    return {
      website: { id: website.id, name: website.name, rootUrl: website.rootUrl, status: website.status },
      domain,
      registrar: metadata?.registrar ?? null,
      registeredAt: metadata?.registeredAt?.toISOString() ?? null,
      expiresAt: expiresAt?.toISOString() ?? null,
      daysRemaining,
      source,
      status,
      lastCheckedAt: latest?.checkedAt ?? null,
      lastLookupStatus: latest?.status ?? null,
      lastErrorCode: latest?.errorCode ?? null,
      domainStatuses: metadata?.domainStatuses ?? [],
      manualVerification: website.manualDomainExpiryVerifiedAt ? { verifiedAt: website.manualDomainExpiryVerifiedAt.toISOString(), verifiedBy: website.manualDomainExpiryVerifiedBy ? { id: website.manualDomainExpiryVerifiedBy.id, displayName: website.manualDomainExpiryVerifiedBy.displayName } : null } : null,
      reminderDays: website.domainReminderDays,
      history: history.slice(0, 20),
    };
  }

  private async prepareReminderEvents(tx: Prisma.TransactionClient, websiteId: string, domain: string, expiresAt: Date, reminderDays: number[], now: Date): Promise<void> {
    const allowedMilestones = [...reminderDays.map((days) => `DAYS_${days}`), "EXPIRED"];
    await tx.domainReminderEvent.updateMany({ where: { websiteId, domain, cancelledAt: null, OR: [{ expiresAt: { not: expiresAt } }, { milestone: { notIn: allowedMilestones } }] }, data: { cancelledAt: now } });
    const candidates = reminderDays.map((days) => ({ days, milestone: `DAYS_${days}`, remindAt: new Date(expiresAt.getTime() - days * dayMs) }));
    const future = candidates.filter(({ remindAt }) => remindAt.getTime() > now.getTime());
    const due = candidates.filter(({ remindAt }) => remindAt.getTime() <= now.getTime()).sort((left, right) => left.days - right.days)[0];
    const events = expiresAt <= now
      ? [{ websiteId, domain, expiresAt, milestone: "EXPIRED", remindAt: now }]
      : [...future, ...(due ? [{ ...due, remindAt: now }] : [])].map(({ milestone, remindAt }) => ({ websiteId, domain, expiresAt, milestone, remindAt }));
    if (expiresAt > now) events.push({ websiteId, domain, expiresAt, milestone: "EXPIRED", remindAt: expiresAt });
    for (const event of events) {
      await tx.domainReminderEvent.upsert({
        where: { websiteId_domain_expiresAt_milestone: { websiteId, domain, expiresAt, milestone: event.milestone } },
        create: event,
        update: { remindAt: event.remindAt, cancelledAt: null },
      });
    }
  }
}

function serializeCheck(row: { id: string; domain: string; lookupSource: string; status: CheckStatus; registrar: string | null; registeredAt: Date | null; expiresAt: Date | null; domainStatuses: string[]; errorCode: string | null; checkedAt: Date; verifiedBy: { id: string; displayName: string } | null; verificationNote: string | null }): DomainCheckRecord {
  return { id: row.id, domain: row.domain, source: row.lookupSource as DomainCheckRecord["source"], status: row.status, registrar: row.registrar, registeredAt: row.registeredAt?.toISOString() ?? null, expiresAt: row.expiresAt?.toISOString() ?? null, domainStatuses: row.domainStatuses, errorCode: row.errorCode, checkedAt: row.checkedAt.toISOString(), verifiedBy: row.verifiedBy, verificationNote: row.verificationNote };
}

function parseManualDate(value: string): Date {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T23:59:59.999Z`) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new BadRequestException("Enter a valid domain expiration date.");
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && date.toISOString().slice(0, 10) !== value) throw new BadRequestException("Enter a valid calendar expiration date.");
  return date;
}

import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { CertificateStatus, MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import { CERTIFICATE_MONITORING_QUEUE, type CertificateCheckRecord, type CertificateExpirationRecord } from "@sitesentinel/shared-types";
import { OutboundUrlValidationError } from "@sitesentinel/monitoring";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import type { AuthenticatedUser } from "../auth/auth.types";
import { CertificateQueueService } from "./certificate-queue.service";
import type { CertificateExpirationListQueryDto } from "./certificates.dto";
import { ManualCheckRateLimitService } from "../security/resource-limits.service";

const historyLimit = 30;
const dayMs = 24 * 60 * 60 * 1000;
const queueName = CERTIFICATE_MONITORING_QUEUE;

@Injectable()
export class CertificatesService {
  constructor(private readonly prisma: PrismaService, private readonly queue: CertificateQueueService, private readonly urlSecurity: OutboundUrlSecurityService, private readonly manualRateLimit: ManualCheckRateLimitService) {}

  async list(user: AuthenticatedUser, query: CertificateExpirationListQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const search = query.search?.trim();
    const where: Prisma.WebsiteWhereInput = {
      workspace: { memberships: { some: { userId: user.id } } },
      ...(query.websiteId ? { id: query.websiteId } : {}),
      OR: [{ certificateMonitoringEnabled: true }, { certificateChecks: { some: {} } }],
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
        include: { certificateChecks: { orderBy: [{ checkedAt: "desc" }, { id: "desc" }], take: historyLimit } },
      }),
      this.prisma.website.count({ where }),
    ]);
    return { certificates: websites.map(toRecord), total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async history(user: AuthenticatedUser, websiteId: string) {
    const website = await this.findWebsite(user.id, websiteId, false);
    const checks = await this.prisma.certificateCheck.findMany({ where: { websiteId }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }], take: 100 });
    return { hostname: website.normalizedHost, history: checks.map(serializeCheck) };
  }

  async jobStatus(user: AuthenticatedUser, jobId: string) {
    const job = await this.prisma.monitoringJob.findFirst({
      where: { id: jobId, type: MonitoringJobType.CERTIFICATE, website: { workspace: { memberships: { some: { userId: user.id } } } } },
      include: { certificateChecks: { take: 1, orderBy: [{ checkedAt: "desc" }, { id: "desc" }] } },
    });
    if (!job) throw new NotFoundException("Certificate check job not found.");
    return { jobId: job.id, status: job.status, errorCode: job.errorCode, errorSummary: job.errorSummary, check: job.certificateChecks[0] ? serializeCheck(job.certificateChecks[0]) : null };
  }

  async run(user: AuthenticatedUser, websiteId: string) {
    const website = await this.findWebsite(user.id, websiteId, true);
    if (!website.authorizationAcknowledgedAt || !website.authorizationRecord) throw new ForbiddenException("Written website authorization must be acknowledged before certificate monitoring.");
    if (website.status !== WebsiteStatus.ACTIVE || !website.certificateMonitoringEnabled) throw new ConflictException("Enable certificate monitoring and resume the website before refreshing its certificate.");
    if (!website.rootUrl.startsWith("https://")) throw new ConflictException("Certificate checks require the registered website URL to use HTTPS.");
    await this.manualRateLimit.assertAllowed(user.id, "monitoring-check");
    try {
      const target = await this.urlSecurity.validate(website.rootUrl);
      if (target.url.protocol !== "https:" || target.hostname !== website.normalizedHost) throw new BadRequestException("The registered HTTPS hostname does not match the website's authorized hostname.");
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(error instanceof OutboundUrlValidationError ? error.message : "The registered HTTPS host failed public destination validation.");
    }

    let job: { id: string; status: MonitoringJobStatus; createdAt: Date; maxAttempts: number };
    try {
      job = await this.prisma.$transaction(async (tx) => {
        const active = await tx.monitoringJob.findFirst({ where: { websiteId, type: MonitoringJobType.CERTIFICATE, queueName, status: { in: [MonitoringJobStatus.PENDING, MonitoringJobStatus.RUNNING, MonitoringJobStatus.RETRYING, MonitoringJobStatus.QUEUED, MonitoringJobStatus.ACTIVE] } }, select: { id: true } });
        if (active) throw new ConflictException("A certificate check is already queued or running for this website.");
        return tx.monitoringJob.create({
          data: {
            workspaceId: website.workspaceId,
            websiteId,
            type: MonitoringJobType.CERTIFICATE,
            status: MonitoringJobStatus.PENDING,
            queueName,
            scheduledFor: new Date(),
            maxAttempts: 3,
            requestedById: user.id,
            captureConfig: { version: 1, hostname: website.normalizedHost, rootUrl: website.rootUrl, configurationUpdatedAt: website.updatedAt.toISOString() },
          },
          select: { id: true, status: true, createdAt: true, maxAttempts: true },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (error && typeof error === "object" && "code" in error && String((error as { code?: unknown }).code) === "P2034") throw new ConflictException("A certificate check was queued concurrently. Refresh the page and try again.");
      throw error;
    }

    try {
      await this.queue.enqueue(job.id);
    } catch {
      await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.FAILED, errorCode: "QUEUE_UNAVAILABLE", errorSummary: "The certificate check could not be queued. Try again shortly.", finishedAt: new Date() } });
      throw new ServiceUnavailableException("The certificate monitoring queue is unavailable. Try again shortly.");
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
}

function toRecord(website: {
  id: string; name: string; rootUrl: string; normalizedHost: string; status: WebsiteStatus; certificateMonitoringEnabled: boolean; certificateReminderDays: number[];
  certificateChecks: Array<{ id: string; hostname: string; status: CertificateStatus; issuer: string | null; subject: string | null; serialNumber: string | null; notBefore: Date | null; notAfter: Date | null; daysRemaining: number | null; fingerprint: string | null; subjectAltNames: string[]; tlsProtocol: string | null; verified: boolean; verificationError: string | null; checkedAt: Date }>;
}): CertificateExpirationRecord {
  const currentHostChecks = website.certificateChecks.filter((check) => check.hostname === website.normalizedHost);
  const history = currentHostChecks.map(serializeCheck);
  const latest = currentHostChecks[0] ?? null;
  const lastCertificate = currentHostChecks.find((check) => check.notAfter !== null) ?? null;
  const expiresAt = lastCertificate?.notAfter ?? null;
  const now = Date.now();
  const daysRemaining = expiresAt ? Math.ceil((expiresAt.getTime() - now) / dayMs) : null;
  let status = latest?.status ?? CertificateStatus.UNKNOWN;
  if (latest && (latest.status === CertificateStatus.VALID || latest.status === CertificateStatus.EXPIRING_SOON) && expiresAt) {
    status = expiresAt.getTime() <= now ? CertificateStatus.EXPIRED : daysRemaining !== null && daysRemaining <= 60 ? CertificateStatus.EXPIRING_SOON : CertificateStatus.VALID;
  }
  return {
    website: { id: website.id, name: website.name, rootUrl: website.rootUrl, status: website.status },
    hostname: website.normalizedHost,
    enabled: website.certificateMonitoringEnabled,
    status,
    issuer: lastCertificate?.issuer ?? null,
    subject: lastCertificate?.subject ?? null,
    serialNumber: lastCertificate?.serialNumber ?? null,
    notBefore: lastCertificate?.notBefore?.toISOString() ?? null,
    notAfter: expiresAt?.toISOString() ?? null,
    daysRemaining,
    fingerprint: lastCertificate?.fingerprint ?? null,
    subjectAltNames: lastCertificate?.subjectAltNames ?? [],
    tlsProtocol: latest?.tlsProtocol ?? lastCertificate?.tlsProtocol ?? null,
    verified: latest?.verified ?? false,
    verificationError: latest?.verificationError ?? null,
    lastCheckedAt: latest?.checkedAt.toISOString() ?? null,
    reminderDays: website.certificateReminderDays,
    history,
  };
}

function serializeCheck(row: {
  id: string; hostname: string; status: CertificateStatus; issuer: string | null; subject: string | null; serialNumber: string | null;
  notBefore: Date | null; notAfter: Date | null; daysRemaining: number | null; fingerprint: string | null; subjectAltNames: string[]; tlsProtocol: string | null;
  verified: boolean; verificationError: string | null; checkedAt: Date;
}): CertificateCheckRecord {
  return { id: row.id, hostname: row.hostname, status: row.status, issuer: row.issuer, subject: row.subject, serialNumber: row.serialNumber, notBefore: row.notBefore?.toISOString() ?? null, notAfter: row.notAfter?.toISOString() ?? null, daysRemaining: row.daysRemaining, fingerprint: row.fingerprint, subjectAltNames: row.subjectAltNames, tlsProtocol: row.tlsProtocol, verified: row.verified, verificationError: row.verificationError, checkedAt: row.checkedAt.toISOString() };
}

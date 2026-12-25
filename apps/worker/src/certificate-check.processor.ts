import { Injectable, Logger } from "@nestjs/common";
import { CertificateStatus, IncidentSeverity, IncidentType, MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import { openOrRecordIncident, recordIncidentReminder, resolveIncident, resolveIncidentsByPrefix } from "@sitesentinel/monitoring";
import type { CertificateCheckQueuePayload } from "@sitesentinel/shared-types";
import type { Job } from "bullmq";
import { CertificateInspector, type CertificateInspectionResult } from "./certificate-inspector";

interface CertificateSnapshot {
  version: 1;
  hostname: string;
  rootUrl: string;
  configurationUpdatedAt: string;
}

class CertificateProcessingError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "CertificateProcessingError"; }
}

const reminderDays = [60, 30, 14, 7, 1];
const dayMs = 24 * 60 * 60 * 1000;

@Injectable()
export class CertificateCheckProcessor {
  private readonly logger = new Logger(CertificateCheckProcessor.name);

  constructor(private readonly prisma: PrismaService, private readonly inspector: CertificateInspector) {}

  async process(queueJob: Job<CertificateCheckQueuePayload>): Promise<void> {
    const job = await this.prisma.monitoringJob.findUnique({
      where: { id: queueJob.data.monitoringJobId },
      include: { website: { select: { id: true, workspaceId: true, rootUrl: true, normalizedHost: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true, certificateMonitoringEnabled: true, updatedAt: true } } },
    });
    if (!job || job.type !== MonitoringJobType.CERTIFICATE || job.status === MonitoringJobStatus.COMPLETED || job.status === MonitoringJobStatus.CANCELLED) return;

    const startedAt = Date.now();
    const attemptCount = queueJob.attemptsMade + 1;
    await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.RUNNING, startedAt: new Date(), attemptCount, workerId: currentWorkerId(), errorCode: null, errorSummary: null } });

    try {
      const snapshot = readSnapshot(job.captureConfig);
      const website = job.website;
      if (!website.authorizationAcknowledgedAt || !website.authorizationRecord) throw new CertificateProcessingError("AUTHORIZATION_REVOKED", "Website authorization is no longer active for this certificate check.");
      if (website.status !== WebsiteStatus.ACTIVE || !website.certificateMonitoringEnabled || website.rootUrl !== snapshot.rootUrl || website.normalizedHost !== snapshot.hostname || website.updatedAt.toISOString() !== snapshot.configurationUpdatedAt) {
        await this.finish(job.id, MonitoringJobStatus.CANCELLED, "CERTIFICATE_CONFIGURATION_CHANGED", "Website scope or certificate monitoring settings changed after this check was queued.", startedAt, attemptCount);
        return;
      }
      if (job.requestedById) {
        const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: job.workspaceId, userId: job.requestedById } }, select: { role: true } });
        if (!membership || membership.role === "VIEWER") throw new CertificateProcessingError("AUTHORIZATION_REVOKED", "Workspace access changed before this certificate check could run.");
      }

      const prior = await this.prisma.certificateCheck.findUnique({ where: { monitoringJobId_websiteId: { monitoringJobId: job.id, websiteId: job.websiteId } }, select: { id: true } });
      if (prior) { await this.finish(job.id, MonitoringJobStatus.COMPLETED, null, null, startedAt, attemptCount); return; }

      const result = await this.inspector.inspect(snapshot.hostname);
      const outcome = await this.persistResult(job, snapshot, result, startedAt, attemptCount);
      if (outcome === "duplicate") await this.finish(job.id, MonitoringJobStatus.COMPLETED, null, null, startedAt, attemptCount);
      else if (outcome === "authorization-revoked") await this.finish(job.id, MonitoringJobStatus.CANCELLED, "AUTHORIZATION_REVOKED", "Website authorization or workspace access changed before this certificate check could be saved.", startedAt, attemptCount);
      else if (outcome === "configuration-changed") await this.finish(job.id, MonitoringJobStatus.CANCELLED, "CERTIFICATE_CONFIGURATION_CHANGED", "Website scope or certificate monitoring settings changed before this check could be saved.", startedAt, attemptCount);
    } catch (error) {
      if (error instanceof CertificateProcessingError) {
        await this.finish(job.id, MonitoringJobStatus.FAILED, error.code, error.message, startedAt, attemptCount);
        return;
      }
      const lastAttempt = attemptCount >= (queueJob.opts.attempts ?? job.maxAttempts);
      await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: lastAttempt ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, errorCode: "CERTIFICATE_PERSISTENCE_FAILED", errorSummary: "The certificate inspection result could not be saved.", workerId: currentWorkerId(), ...(lastAttempt ? { finishedAt: new Date(), durationMs: Date.now() - startedAt } : {}) } });
      this.logger.warn(JSON.stringify({ event: "monitoring_job_failed", monitoringJobId: job.id, type: MonitoringJobType.CERTIFICATE, attempt: attemptCount, maxAttempts: queueJob.opts.attempts ?? job.maxAttempts, status: lastAttempt ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, errorCode: "CERTIFICATE_PERSISTENCE_FAILED", workerId: currentWorkerId() }));
      throw error;
    }
  }

  private async persistResult(
    job: { id: string; workspaceId: string; websiteId: string; requestedById: string | null },
    snapshot: CertificateSnapshot,
    result: CertificateInspectionResult,
    startedAt: number,
    attemptCount: number,
  ): Promise<"processed" | "duplicate" | "configuration-changed" | "authorization-revoked"> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sitesentinel-certificate:${job.websiteId}:${snapshot.hostname}`}))`;
      const duplicate = await tx.certificateCheck.findUnique({ where: { monitoringJobId_websiteId: { monitoringJobId: job.id, websiteId: job.websiteId } }, select: { id: true } });
      if (duplicate) return "duplicate";
      await tx.$queryRaw`SELECT "id" FROM "websites" WHERE "id" = ${job.websiteId}::uuid FOR UPDATE`;
      const current = await tx.website.findUnique({ where: { id: job.websiteId }, select: { workspaceId: true, rootUrl: true, normalizedHost: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true, certificateMonitoringEnabled: true, certificateReminderDays: true, updatedAt: true } });
      if (!current || !current.authorizationRecord || !current.authorizationAcknowledgedAt) return "authorization-revoked";
      if (current.status !== WebsiteStatus.ACTIVE || !current.certificateMonitoringEnabled || current.rootUrl !== snapshot.rootUrl || current.normalizedHost !== snapshot.hostname || current.updatedAt.toISOString() !== snapshot.configurationUpdatedAt) return "configuration-changed";
      if (job.requestedById) {
        const membership = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: job.workspaceId, userId: job.requestedById } }, select: { role: true } });
        if (!membership || membership.role === "VIEWER") return "authorization-revoked";
      }

      const checkedAt = new Date();
      const certificateCheck = await tx.certificateCheck.create({ data: {
        websiteId: job.websiteId,
        monitoringJobId: job.id,
        hostname: result.hostname,
        status: result.status as CertificateStatus,
        issuer: result.issuer,
        subject: result.subject,
        serialNumber: result.serialNumber,
        notBefore: result.notBefore,
        notAfter: result.notAfter,
        daysRemaining: result.notAfter ? Math.ceil((result.notAfter.getTime() - checkedAt.getTime()) / dayMs) : null,
        fingerprint: result.fingerprint,
        subjectAltNames: result.subjectAltNames,
        tlsProtocol: result.tlsProtocol,
        verified: result.verified,
        verificationError: result.verificationError,
        errorCode: result.status === "CONNECTION_FAILED" ? result.verificationError?.split(":", 1)[0] ?? "TLS_CONNECTION_FAILED" : result.verificationError?.split(":", 1)[0] ?? null,
        checkedAt,
      } });
      const activeReminderDays = current.certificateReminderDays.length ? current.certificateReminderDays : reminderDays;
      if (result.notAfter) await prepareReminderEvents(tx, job.websiteId, result.hostname, result.notAfter, activeReminderDays, checkedAt);
      const expiryPrefix = `ssl-expiring:website:${job.websiteId}:hostname:${result.hostname}:expiry:`;
      const expiredPrefix = `ssl-expired:website:${job.websiteId}:hostname:${result.hostname}:expiry:`;
      const invalidKey = `ssl-invalid:website:${job.websiteId}:hostname:${result.hostname}`;
      const remainingDays = result.notAfter ? Math.ceil((result.notAfter.getTime() - checkedAt.getTime()) / dayMs) : null;
      if (result.status === CertificateStatus.EXPIRED || (remainingDays !== null && remainingDays <= 0)) {
        const expiryVersion = result.notAfter?.toISOString() ?? "unknown";
        const expiredKey = `${expiredPrefix}${expiryVersion}`;
        await resolveIncidentsByPrefix(tx, expiryPrefix, `certificate-expired:${job.id}`, checkedAt, "The previous certificate expiry condition changed to expired.");
        await resolveIncidentsByPrefix(tx, expiredPrefix, `certificate-expiry-updated:${job.id}`, checkedAt, "Certificate expiry information changed.", undefined, expiredKey);
        await resolveIncident(tx, { dedupeKey: invalidKey, eventKey: `certificate-invalid-cleared:${certificateCheck.id}`, resolvedAt: checkedAt, summary: "The certificate is expired; the prior validation error condition has cleared.", monitoringJobId: job.id, certificateCheckId: certificateCheck.id });
        const incidentState = await openOrRecordIncident(tx, {
          workspaceId: job.workspaceId, websiteId: job.websiteId, type: IncidentType.SSL_EXPIRED, severity: IncidentSeverity.CRITICAL,
          dedupeKey: expiredKey, eventKey: `ssl-expired:${certificateCheck.id}`, title: "TLS certificate has expired",
          summary: `${result.hostname} has an expired TLS certificate.`, detailsText: result.verificationError ?? "The certificate validity period has ended.", detectedAt: checkedAt,
          monitoringJobId: job.id, certificateCheckId: certificateCheck.id,
          details: { hostname: result.hostname, notAfter: result.notAfter?.toISOString() ?? null, fingerprint: result.fingerprint } as Prisma.InputJsonObject,
        });
        if (incidentState && !incidentState.created) await recordIncidentReminder(tx, { dedupeKey: expiredKey, milestone: "EXPIRED", eventKey: `certificate-reminder:${job.websiteId}:${result.hostname}:${expiryVersion}:EXPIRED`, detectedAt: checkedAt, summary: `The TLS certificate for ${result.hostname} has expired.`, details: { hostname: result.hostname, notAfter: result.notAfter?.toISOString() ?? null } as Prisma.InputJsonObject });
      } else if (result.status === CertificateStatus.HOSTNAME_MISMATCH || result.status === CertificateStatus.UNTRUSTED || result.status === CertificateStatus.NOT_YET_VALID) {
        await resolveIncidentsByPrefix(tx, expiryPrefix, `certificate-invalid:${job.id}`, checkedAt, "A certificate validation error replaced the expiry warning.");
        await resolveIncidentsByPrefix(tx, expiredPrefix, `certificate-invalid:${job.id}`, checkedAt, "A certificate validation error replaced the expiry incident.");
        await openOrRecordIncident(tx, {
          workspaceId: job.workspaceId, websiteId: job.websiteId, type: IncidentType.SSL_INVALID, severity: IncidentSeverity.HIGH,
          dedupeKey: invalidKey, eventKey: `ssl-invalid:${certificateCheck.id}`, title: "TLS certificate validation failed",
          summary: `The TLS certificate for ${result.hostname} failed hostname, trust or validity checks.`, detailsText: result.verificationError ?? result.status, detectedAt: checkedAt,
          monitoringJobId: job.id, certificateCheckId: certificateCheck.id,
          details: { hostname: result.hostname, status: result.status, verificationError: result.verificationError } as Prisma.InputJsonObject,
        });
      } else if (remainingDays !== null && remainingDays <= Math.max(...activeReminderDays)) {
        const expiryVersion = result.notAfter?.toISOString() ?? "unknown";
        const expiringKey = `${expiryPrefix}${expiryVersion}`;
        await resolveIncidentsByPrefix(tx, expiredPrefix, `certificate-renewed:${job.id}`, checkedAt, "The certificate is no longer expired.");
        await resolveIncidentsByPrefix(tx, expiryPrefix, `certificate-expiry-updated:${job.id}`, checkedAt, "Certificate expiry information changed.", undefined, expiringKey);
        await resolveIncident(tx, { dedupeKey: invalidKey, eventKey: `certificate-validity-restored:${certificateCheck.id}`, resolvedAt: checkedAt, summary: "TLS certificate hostname and trust validation succeeded again.", monitoringJobId: job.id, certificateCheckId: certificateCheck.id });
        const incidentState = await openOrRecordIncident(tx, {
          workspaceId: job.workspaceId, websiteId: job.websiteId, type: IncidentType.SSL_EXPIRING,
          severity: (remainingDays ?? 60) <= 7 ? IncidentSeverity.HIGH : IncidentSeverity.MEDIUM,
          dedupeKey: expiringKey, eventKey: `ssl-expiring:${certificateCheck.id}`, title: "TLS certificate is approaching expiry",
          summary: `${result.hostname} certificate expires in ${remainingDays ?? "an unknown number of"} day${remainingDays === 1 ? "" : "s"}.`, detailsText: `Certificate expiry date: ${result.notAfter?.toISOString().slice(0, 10) ?? "unknown"}.`, detectedAt: checkedAt,
          monitoringJobId: job.id, certificateCheckId: certificateCheck.id,
          details: { hostname: result.hostname, notAfter: result.notAfter?.toISOString() ?? null, daysRemaining: remainingDays, fingerprint: result.fingerprint } as Prisma.InputJsonObject,
        });
        const dueMilestone = result.notAfter ? activeReminderDays.filter((days) => (remainingDays ?? Number.MAX_SAFE_INTEGER) <= days).sort((a, b) => a - b)[0] : undefined;
        if (dueMilestone !== undefined && incidentState && !incidentState.created) await recordIncidentReminder(tx, { dedupeKey: expiringKey, milestone: `DAYS_${dueMilestone}`, eventKey: `certificate-reminder:${job.websiteId}:${result.hostname}:${expiryVersion}:DAYS_${dueMilestone}`, detectedAt: checkedAt, summary: `The TLS certificate for ${result.hostname} expires in ${remainingDays} day${remainingDays === 1 ? "" : "s"}.`, details: { hostname: result.hostname, notAfter: expiryVersion, daysRemaining: remainingDays } as Prisma.InputJsonObject });
      } else if (result.status === CertificateStatus.VALID) {
        await resolveIncidentsByPrefix(tx, expiryPrefix, `certificate-valid:${certificateCheck.id}`, checkedAt, "The TLS certificate is valid and is outside the expiry reminder window.");
        await resolveIncidentsByPrefix(tx, expiredPrefix, `certificate-renewed:${certificateCheck.id}`, checkedAt, "The TLS certificate was renewed and is no longer expired.");
        await resolveIncident(tx, { dedupeKey: invalidKey, eventKey: `certificate-validity-restored:${certificateCheck.id}`, resolvedAt: checkedAt, summary: "TLS certificate hostname and trust validation succeeded again.", monitoringJobId: job.id, certificateCheckId: certificateCheck.id });
      }
      await tx.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.COMPLETED, finishedAt: checkedAt, durationMs: Date.now() - startedAt, attemptCount, errorCode: null, errorSummary: null } });
      return "processed";
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5000, timeout: 30000 });
  }

  private async finish(jobId: string, status: MonitoringJobStatus, errorCode: string | null, errorSummary: string | null, startedAt: number, attemptCount: number): Promise<void> {
    await this.prisma.monitoringJob.update({ where: { id: jobId }, data: { status, finishedAt: new Date(), durationMs: Date.now() - startedAt, attemptCount, errorCode, errorSummary } });
  }
}

function currentWorkerId(): string { return `${process.env.WORKER_ID?.trim() || process.env.HOSTNAME || "worker"}:${process.pid}`.slice(0, 120); }

function readSnapshot(value: Prisma.JsonValue | null): CertificateSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CertificateProcessingError("INVALID_CERTIFICATE_CONFIG", "The queued certificate configuration is invalid.");
  const data = value as Record<string, unknown>;
  if (data.version !== 1 || typeof data.hostname !== "string" || typeof data.rootUrl !== "string" || typeof data.configurationUpdatedAt !== "string") throw new CertificateProcessingError("INVALID_CERTIFICATE_CONFIG", "The queued certificate configuration is invalid.");
  return { version: 1, hostname: data.hostname, rootUrl: data.rootUrl, configurationUpdatedAt: data.configurationUpdatedAt };
}

async function prepareReminderEvents(tx: Prisma.TransactionClient, websiteId: string, hostname: string, notAfter: Date, reminderDays: number[], now: Date): Promise<void> {
  await tx.certificateReminderEvent.updateMany({ where: { websiteId, cancelledAt: null, OR: [{ hostname: { not: hostname } }, { hostname, notAfter: { not: notAfter } }] }, data: { cancelledAt: now } });
  const future = reminderDays
    .map((days) => ({ milestone: `DAYS_${days}`, remindAt: new Date(notAfter.getTime() - days * dayMs) }))
    .filter((event) => event.remindAt > now);
  const due = reminderDays.map((days) => ({ days, milestone: `DAYS_${days}`, remindAt: new Date(notAfter.getTime() - days * dayMs) })).filter((event) => event.remindAt <= now).sort((a, b) => a.days - b.days)[0];
  const events = notAfter <= now
    ? [{ websiteId, hostname, notAfter, milestone: "EXPIRED", remindAt: now }]
    : [...future.map((event) => ({ websiteId, hostname, notAfter, ...event })), ...(due ? [{ websiteId, hostname, notAfter, milestone: due.milestone, remindAt: now }] : []), { websiteId, hostname, notAfter, milestone: "EXPIRED", remindAt: notAfter }];
  for (const event of events) {
    await tx.certificateReminderEvent.upsert({
      where: { websiteId_hostname_notAfter_milestone: { websiteId, hostname, notAfter, milestone: event.milestone } },
      create: event,
      update: { remindAt: event.remindAt, cancelledAt: null },
    });
  }
}

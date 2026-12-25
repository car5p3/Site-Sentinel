import { Injectable, Logger } from "@nestjs/common";
import { CheckStatus, IncidentSeverity, IncidentType, MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import { DomainRegistryLookup, openOrRecordIncident, recordIncidentReminder, registrableDomain, resolveIncidentsByPrefix, type DomainRegistryResult } from "@sitesentinel/monitoring";
import type { DomainCheckQueuePayload } from "@sitesentinel/shared-types";
import type { Job } from "bullmq";

class DomainProcessingError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "DomainProcessingError"; }
}

@Injectable()
export class DomainCheckProcessor {
  private readonly logger = new Logger(DomainCheckProcessor.name);
  constructor(private readonly prisma: PrismaService, private readonly registry: DomainRegistryLookup) {}

  async process(queueJob: Job<DomainCheckQueuePayload>): Promise<void> {
    const job = await this.prisma.monitoringJob.findUnique({
      where: { id: queueJob.data.monitoringJobId },
      include: { website: { select: { id: true, workspaceId: true, rootUrl: true, normalizedHost: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true, domainMonitoringEnabled: true, domainReminderDays: true, manualDomainExpiresAt: true, manualDomainExpiryVerifiedAt: true, updatedAt: true } } },
    });
    if (!job || job.type !== MonitoringJobType.DOMAIN || job.status === MonitoringJobStatus.COMPLETED || job.status === MonitoringJobStatus.CANCELLED) return;
    const startedAt = Date.now();
    const attemptCount = queueJob.attemptsMade + 1;
    await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.RUNNING, startedAt: new Date(), attemptCount, workerId: currentWorkerId(), errorCode: null, errorSummary: null } });

    try {
      const snapshot = readSnapshot(job.captureConfig);
      const website = job.website;
      if (!website.authorizationAcknowledgedAt || !website.authorizationRecord) throw new DomainProcessingError("AUTHORIZATION_REVOKED", "Website authorization is no longer active for this domain check.");
      if (website.status !== WebsiteStatus.ACTIVE || !website.domainMonitoringEnabled || website.rootUrl !== snapshot.rootUrl || website.updatedAt.toISOString() !== snapshot.configurationUpdatedAt || registrableDomain(website.normalizedHost) !== snapshot.domain) {
        await this.finish(job.id, MonitoringJobStatus.CANCELLED, "DOMAIN_CONFIGURATION_CHANGED", "Website scope or domain monitoring settings changed after this refresh was queued.", startedAt, attemptCount);
        return;
      }
      if (job.requestedById) {
        const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: job.workspaceId, userId: job.requestedById } }, select: { role: true } });
        if (!membership || membership.role === "VIEWER") throw new DomainProcessingError("AUTHORIZATION_REVOKED", "Workspace access changed before this domain refresh could run.");
      }
      const exists = await this.prisma.domainCheck.findUnique({ where: { monitoringJobId_websiteId: { monitoringJobId: job.id, websiteId: job.websiteId } }, select: { id: true } });
      if (exists) { await this.finish(job.id, MonitoringJobStatus.COMPLETED, null, null, startedAt, attemptCount); return; }

      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const cachedBeforeLookup = await this.prisma.domainCheck.findFirst({ where: { domain: snapshot.domain, lookupSource: { in: ["RDAP", "WHOIS", "UNKNOWN"] }, checkedAt: { gte: cutoff } }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }] });
      const lookupResult = cachedBeforeLookup ? fromCache(cachedBeforeLookup, snapshot.domain) : await this.registry.lookup(snapshot.domain);
      const outcome = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sitesentinel-domain:${snapshot.domain}`}))`;
        const duplicate = await tx.domainCheck.findUnique({ where: { monitoringJobId_websiteId: { monitoringJobId: job.id, websiteId: job.websiteId } }, select: { id: true } });
        if (duplicate) return "duplicate" as const;
        await tx.$queryRaw`SELECT "id" FROM "websites" WHERE "id" = ${job.websiteId}::uuid FOR UPDATE`;
        const currentWebsite = await tx.website.findUnique({ where: { id: job.websiteId }, select: { id: true, workspaceId: true, rootUrl: true, normalizedHost: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true, domainMonitoringEnabled: true, domainReminderDays: true, manualDomainExpiresAt: true, manualDomainExpiryVerifiedAt: true, updatedAt: true } });
        if (!currentWebsite || !currentWebsite.authorizationAcknowledgedAt || !currentWebsite.authorizationRecord) return "authorization-revoked" as const;
        if (currentWebsite.status !== WebsiteStatus.ACTIVE || !currentWebsite.domainMonitoringEnabled || currentWebsite.rootUrl !== snapshot.rootUrl || currentWebsite.updatedAt.toISOString() !== snapshot.configurationUpdatedAt || registrableDomain(currentWebsite.normalizedHost) !== snapshot.domain) return "configuration-changed" as const;
        if (job.requestedById) {
          const membership = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: job.workspaceId, userId: job.requestedById } }, select: { role: true } });
          if (!membership || membership.role === "VIEWER") return "authorization-revoked" as const;
        }
        const cached = await tx.domainCheck.findFirst({ where: { domain: snapshot.domain, lookupSource: { in: ["RDAP", "WHOIS", "UNKNOWN"] }, checkedAt: { gte: cutoff } }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }] });
        const result = cached ? fromCache(cached, snapshot.domain) : lookupResult;
        const checkedAt = cached?.checkedAt ?? new Date();
        const domainCheck = await tx.domainCheck.create({ data: { websiteId: job.websiteId, monitoringJobId: job.id, domain: snapshot.domain, lookupSource: result.source, status: result.status === "SUCCESS" ? CheckStatus.SUCCESS : CheckStatus.ERROR, registrar: result.registrar, registeredAt: result.registeredAt, expiresAt: result.expiresAt, domainStatuses: result.domainStatuses, errorCode: result.errorCode, checkedAt } });

        const priorAutomatic = await tx.domainCheck.findFirst({ where: { websiteId: job.websiteId, domain: snapshot.domain, lookupSource: { in: ["RDAP", "WHOIS"] }, status: CheckStatus.SUCCESS, expiresAt: { not: null }, monitoringJobId: { not: job.id } }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }] });
        const automaticExpiry = result.expiresAt ?? priorAutomatic?.expiresAt ?? null;
        const manualIsNewer = currentWebsite.manualDomainExpiresAt && currentWebsite.manualDomainExpiryVerifiedAt && (!automaticExpiry || currentWebsite.manualDomainExpiryVerifiedAt > (result.expiresAt ? checkedAt : priorAutomatic?.checkedAt ?? new Date(0)));
        const effectiveExpiry = manualIsNewer ? currentWebsite.manualDomainExpiresAt : automaticExpiry ?? currentWebsite.manualDomainExpiresAt;
        const detectedAt = new Date();
        const base = `website:${job.websiteId}:domain:${snapshot.domain}:expiry:`;
        const expiringPrefix = `domain-expiring:${base}`;
        const expiredPrefix = `domain-expired:${base}`;
        if (effectiveExpiry) {
          await prepareReminderEvents(tx, job.websiteId, snapshot.domain, effectiveExpiry, currentWebsite.domainReminderDays, detectedAt);
          const remainingDays = Math.ceil((effectiveExpiry.getTime() - detectedAt.getTime()) / dayMs);
          const expiryVersion = effectiveExpiry.toISOString();
          const expiringKey = `${expiringPrefix}${expiryVersion}`;
          const expiredKey = `${expiredPrefix}${expiryVersion}`;
          if (remainingDays <= 0) {
            await resolveIncidentsByPrefix(tx, expiringPrefix, `domain-expired:${job.id}`, detectedAt, "The previous domain expiry condition changed to expired.");
            await resolveIncidentsByPrefix(tx, expiredPrefix, `domain-expiry-updated:${job.id}`, detectedAt, "The domain registration expiry information changed.", undefined, expiredKey);
            const incidentState = await openOrRecordIncident(tx, {
              workspaceId: job.workspaceId, websiteId: job.websiteId, type: IncidentType.DOMAIN_EXPIRED, severity: IncidentSeverity.CRITICAL,
              dedupeKey: expiredKey, eventKey: `domain-expired:${domainCheck.id}`, title: "Domain registration has expired",
              summary: `${snapshot.domain} expired on ${effectiveExpiry.toISOString().slice(0, 10)}.`, detailsText: `Expiry source: ${manualIsNewer ? "MANUAL" : result.expiresAt ? result.source : priorAutomatic?.lookupSource ?? "MANUAL"}.`,
              detectedAt, monitoringJobId: job.id, domainCheckId: domainCheck.id,
              details: { domain: snapshot.domain, expiresAt: effectiveExpiry.toISOString(), source: manualIsNewer ? "MANUAL" : result.expiresAt ? result.source : priorAutomatic?.lookupSource ?? "MANUAL" } as Prisma.InputJsonObject,
            });
            if (incidentState && !incidentState.created) await recordIncidentReminder(tx, { dedupeKey: expiredKey, milestone: "EXPIRED", eventKey: `domain-reminder:${job.websiteId}:${snapshot.domain}:${expiryVersion}:EXPIRED`, detectedAt, summary: `The domain ${snapshot.domain} has expired.`, details: { domain: snapshot.domain, expiresAt: expiryVersion } as Prisma.InputJsonObject });
          } else {
            await resolveIncidentsByPrefix(tx, expiredPrefix, `domain-renewed:${job.id}`, detectedAt, "The domain registration is no longer expired.");
            const maximumReminderDays = Math.max(...currentWebsite.domainReminderDays, 0);
            if (remainingDays <= maximumReminderDays) {
              await resolveIncidentsByPrefix(tx, expiringPrefix, `domain-expiry-updated:${job.id}`, detectedAt, "The domain registration expiry information changed.", undefined, expiringKey);
              const severity = remainingDays <= 7 ? IncidentSeverity.HIGH : IncidentSeverity.MEDIUM;
              const incidentState = await openOrRecordIncident(tx, {
                workspaceId: job.workspaceId, websiteId: job.websiteId, type: IncidentType.DOMAIN_EXPIRING, severity,
                dedupeKey: expiringKey, eventKey: `domain-expiring:${domainCheck.id}`, title: "Domain registration is approaching expiry",
                summary: `${snapshot.domain} expires in ${remainingDays} day${remainingDays === 1 ? "" : "s"}.`, detailsText: `Domain expiry date: ${effectiveExpiry.toISOString().slice(0, 10)}.`,
                detectedAt, monitoringJobId: job.id, domainCheckId: domainCheck.id,
                details: { domain: snapshot.domain, expiresAt: expiryVersion, daysRemaining: remainingDays, source: manualIsNewer ? "MANUAL" : result.expiresAt ? result.source : priorAutomatic?.lookupSource ?? "MANUAL" } as Prisma.InputJsonObject,
              });
              const dueMilestone = currentWebsite.domainReminderDays.filter((days) => remainingDays <= days).sort((a, b) => a - b)[0];
              if (dueMilestone !== undefined && incidentState && !incidentState.created) await recordIncidentReminder(tx, { dedupeKey: expiringKey, milestone: `DAYS_${dueMilestone}`, eventKey: `domain-reminder:${job.websiteId}:${snapshot.domain}:${expiryVersion}:DAYS_${dueMilestone}`, detectedAt, summary: `${snapshot.domain} expires in ${remainingDays} day${remainingDays === 1 ? "" : "s"}.`, details: { domain: snapshot.domain, expiresAt: expiryVersion, daysRemaining: remainingDays } as Prisma.InputJsonObject });
            } else {
              await resolveIncidentsByPrefix(tx, expiringPrefix, `domain-expiry-not-near:${job.id}`, detectedAt, "The domain registration expiry is outside the configured reminder window.");
            }
          }
        }
        await tx.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.COMPLETED, finishedAt: new Date(), durationMs: Date.now() - startedAt, attemptCount, errorCode: null, errorSummary: null } });
        return "processed" as const;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5000, timeout: 30000 });
      if (outcome === "duplicate") await this.finish(job.id, MonitoringJobStatus.COMPLETED, null, null, startedAt, attemptCount);
      else if (outcome === "configuration-changed") await this.finish(job.id, MonitoringJobStatus.CANCELLED, "DOMAIN_CONFIGURATION_CHANGED", "Website scope or domain monitoring settings changed after this refresh was queued.", startedAt, attemptCount);
      else if (outcome === "authorization-revoked") await this.finish(job.id, MonitoringJobStatus.CANCELLED, "AUTHORIZATION_REVOKED", "Website authorization or workspace access changed before this domain refresh could run.", startedAt, attemptCount);
    } catch (error) {
      if (error instanceof DomainProcessingError) {
        await this.finish(job.id, MonitoringJobStatus.FAILED, error.code, error.message, startedAt, attemptCount);
        return;
      }
      const lastAttempt = attemptCount >= (queueJob.opts.attempts ?? job.maxAttempts);
      const code = "DOMAIN_PERSISTENCE_FAILED";
      const message = "The domain lookup result could not be saved.";
      await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: lastAttempt ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, errorCode: code, errorSummary: message, workerId: currentWorkerId(), ...(lastAttempt ? { finishedAt: new Date(), durationMs: Date.now() - startedAt } : {}) } });
      this.logger.warn(JSON.stringify({ event: "monitoring_job_failed", monitoringJobId: job.id, type: MonitoringJobType.DOMAIN, attempt: attemptCount, maxAttempts: queueJob.opts.attempts ?? job.maxAttempts, status: lastAttempt ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, errorCode: code, workerId: currentWorkerId() }));
      throw error;
    }
  }

  private async finish(jobId: string, status: MonitoringJobStatus, errorCode: string | null, errorSummary: string | null, startedAt: number, attemptCount: number): Promise<void> {
    await this.prisma.monitoringJob.update({ where: { id: jobId }, data: { status, finishedAt: new Date(), durationMs: Date.now() - startedAt, attemptCount, errorCode, errorSummary } });
  }
}

function currentWorkerId(): string { return `${process.env.WORKER_ID?.trim() || process.env.HOSTNAME || "worker"}:${process.pid}`.slice(0, 120); }

interface DomainSnapshot { version: 1; domain: string; rootUrl: string; configurationUpdatedAt: string; }
function readSnapshot(value: Prisma.JsonValue | null): DomainSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DomainProcessingError("INVALID_DOMAIN_CONFIG", "The queued domain configuration is invalid.");
  const data = value as Record<string, unknown>;
  if (data.version !== 1 || typeof data.domain !== "string" || typeof data.rootUrl !== "string" || typeof data.configurationUpdatedAt !== "string" || registrableDomain(data.domain) !== data.domain) throw new DomainProcessingError("INVALID_DOMAIN_CONFIG", "The queued domain configuration is invalid.");
  return { version: 1, domain: data.domain, rootUrl: data.rootUrl, configurationUpdatedAt: data.configurationUpdatedAt };
}

function fromCache(row: { lookupSource: string; status: CheckStatus; registrar: string | null; registeredAt: Date | null; expiresAt: Date | null; domainStatuses: string[]; errorCode: string | null }, domain: string): DomainRegistryResult {
  return { domain, source: row.lookupSource as DomainRegistryResult["source"], status: row.status === CheckStatus.SUCCESS ? "SUCCESS" : "ERROR", registrar: row.registrar, registeredAt: row.registeredAt, expiresAt: row.expiresAt, domainStatuses: row.domainStatuses, errorCode: row.errorCode };
}

async function prepareReminderEvents(tx: Prisma.TransactionClient, websiteId: string, domain: string, expiresAt: Date, reminderDays: number[], now: Date): Promise<void> {
  const milestones = [...reminderDays.map((days) => `DAYS_${days}`), "EXPIRED"];
  await tx.domainReminderEvent.updateMany({ where: { websiteId, domain, cancelledAt: null, OR: [{ expiresAt: { not: expiresAt } }, { milestone: { notIn: milestones } }] }, data: { cancelledAt: now } });
  const events: Array<{ websiteId: string; domain: string; expiresAt: Date; milestone: string; remindAt: Date }> = [];
  const due = reminderDays.filter((days) => expiresAt.getTime() - days * dayMs <= now.getTime()).sort((a, b) => a - b)[0];
  for (const days of reminderDays) {
    const remindAt = new Date(expiresAt.getTime() - days * dayMs);
    if (remindAt > now) events.push({ websiteId, domain, expiresAt, milestone: `DAYS_${days}`, remindAt });
  }
  if (expiresAt <= now) events.push({ websiteId, domain, expiresAt, milestone: "EXPIRED", remindAt: now });
  else if (due !== undefined) events.push({ websiteId, domain, expiresAt, milestone: `DAYS_${due}`, remindAt: now });
  if (expiresAt > now) events.push({ websiteId, domain, expiresAt, milestone: "EXPIRED", remindAt: expiresAt });
  for (const event of events) {
    await tx.domainReminderEvent.upsert({
      where: { websiteId_domain_expiresAt_milestone: { websiteId, domain, expiresAt, milestone: event.milestone } },
      create: event,
      update: { remindAt: event.remindAt, cancelledAt: null },
    });
  }
}

const dayMs = 24 * 60 * 60 * 1000;

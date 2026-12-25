import { Injectable, Logger } from "@nestjs/common";
import { CheckStatus, IncidentSeverity, IncidentType, MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import { openOrRecordIncident, resolveIncident, UptimeHttpChecker, type UptimeHttpCheckOptions, type UptimeHttpCheckResult } from "@sitesentinel/monitoring";
import type { UptimeCheckQueuePayload } from "@sitesentinel/shared-types";
import type { Job } from "bullmq";

interface UptimeSnapshot extends UptimeHttpCheckOptions {
  version: number;
  configurationUpdatedAt: string;
  uptimeEnabled: boolean;
  keywordEnabled: boolean;
}

class UptimeProcessingError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "UptimeProcessingError"; }
}

@Injectable()
export class UptimeCheckProcessor {
  private readonly logger = new Logger(UptimeCheckProcessor.name);
  constructor(private readonly prisma: PrismaService, private readonly checker: UptimeHttpChecker) {}

  async process(queueJob: Job<UptimeCheckQueuePayload>): Promise<void> {
    const job = await this.prisma.monitoringJob.findUnique({
      where: { id: queueJob.data.monitoringJobId },
      include: { websitePage: { include: { website: { select: { id: true, rootUrl: true, status: true, authorizationRecord: true, authorizationAcknowledgedAt: true } }, monitorConfig: true } } },
    });
    if (!job || job.type !== MonitoringJobType.UPTIME || job.status === MonitoringJobStatus.COMPLETED || job.status === MonitoringJobStatus.CANCELLED) return;
    const startedAt = Date.now();
    const attemptCount = queueJob.attemptsMade + 1;
    await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.RUNNING, startedAt: new Date(), attemptCount, workerId: currentWorkerId(), errorCode: null, errorSummary: null } });

    let snapshot: UptimeSnapshot;
    try {
      snapshot = this.readSnapshot(job.captureConfig);
      const page = job.websitePage;
      if (!page || !page.website.authorizationAcknowledgedAt || !page.website.authorizationRecord) throw new UptimeProcessingError("AUTHORIZATION_REVOKED", "Website authorization is no longer active for this HTTP check.");
      if (page.website.status !== WebsiteStatus.ACTIVE || !page.enabled || page.url !== snapshot.url || page.website.rootUrl !== snapshot.authorizedRootUrl) {
        await this.finishWithoutCheck(job.id, "CANCELLED", "CHECK_SCOPE_CHANGED", "The website was paused or its registered URL changed after this check was queued.", startedAt, attemptCount);
        return;
      }
      if (!page.monitorConfig || page.monitorConfig.updatedAt.toISOString() !== snapshot.configurationUpdatedAt) {
        await this.finishWithoutCheck(job.id, "CANCELLED", "CHECK_CONFIGURATION_CHANGED", "The page monitoring configuration changed after this check was queued. Run a fresh check.", startedAt, attemptCount);
        return;
      }
      if (job.requestedById) {
        const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: job.workspaceId, userId: job.requestedById } }, select: { role: true } });
        if (!membership || membership.role === "VIEWER") throw new UptimeProcessingError("AUTHORIZATION_REVOKED", "Workspace access changed before this HTTP check could run.");
      }

      const existingCheck = await this.prisma.uptimeCheck.findUnique({ where: { monitoringJobId_websitePageId: { monitoringJobId: job.id, websitePageId: page.id } }, select: { id: true } });
      if (existingCheck) {
        await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.COMPLETED, finishedAt: new Date(), durationMs: Date.now() - startedAt, attemptCount, errorCode: null, errorSummary: null } });
        return;
      }

      const now = new Date();
      const maintenance = await this.prisma.maintenanceWindow.findFirst({
        where: {
          workspaceId: job.workspaceId,
          enabled: true,
          startsAt: { lte: now },
          endsAt: { gt: now },
          OR: [{ websitePageId: page.id }, { websitePageId: null, websiteId: page.websiteId }],
        },
        select: { id: true, name: true },
      });
      const result = maintenance ? null : await this.checker.check(snapshot);
      await this.persistCheck(job, snapshot, result, maintenance ? { id: maintenance.id, name: maintenance.name } : null, startedAt, attemptCount);
    } catch (error) {
      if (error instanceof UptimeProcessingError) {
        await this.finishWithoutCheck(job.id, "FAILED", error.code, error.message, startedAt, attemptCount);
        return;
      }
      const attemptLimit = queueJob.opts.attempts ?? job.maxAttempts;
      const isLastAttempt = attemptCount >= attemptLimit;
      const classified = this.classifyPersistenceError(error);
      await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: isLastAttempt ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, errorCode: classified.code, errorSummary: classified.message, workerId: currentWorkerId(), ...(isLastAttempt ? { finishedAt: new Date(), durationMs: Date.now() - startedAt } : {}) } });
      this.logger.warn(JSON.stringify({ event: "monitoring_job_failed", monitoringJobId: job.id, type: MonitoringJobType.UPTIME, attempt: attemptCount, maxAttempts: attemptLimit, status: isLastAttempt ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, errorCode: classified.code, workerId: currentWorkerId() }));
      throw error;
    }
  }

  private async persistCheck(
    job: { id: string; workspaceId: string; websiteId: string; websitePageId: string | null },
    snapshot: UptimeSnapshot,
    result: UptimeHttpCheckResult | null,
    maintenance: { id: string; name: string } | null,
    startedAt: number,
    attemptCount: number,
  ): Promise<void> {
    if (!job.websitePageId) throw new UptimeProcessingError("PAGE_REMOVED", "The registered website page no longer exists.");
    const checkedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sitesentinel-uptime:${job.websitePageId}`}))`;
      const existing = await tx.uptimeCheck.findUnique({ where: { monitoringJobId_websitePageId: { monitoringJobId: job.id, websitePageId: job.websitePageId! } }, select: { id: true } });
      if (existing) {
        await tx.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.COMPLETED, finishedAt: new Date(), durationMs: Date.now() - startedAt, attemptCount, errorCode: null, errorSummary: null } });
        return;
      }

      const status = maintenance ? CheckStatus.MAINTENANCE : result?.status === "SUCCESS" ? CheckStatus.SUCCESS : result?.status === "FAILURE" ? CheckStatus.FAILURE : CheckStatus.ERROR;
      const failureMessage = maintenance ? `Skipped during maintenance window: ${maintenance.name}` : result?.failureMessage ?? null;
      const check = await tx.uptimeCheck.create({
        data: {
          websiteId: job.websiteId,
          websitePageId: job.websitePageId,
          monitoringJobId: job.id,
          status,
          httpStatusCode: maintenance ? null : result?.httpStatusCode ?? null,
          responseTimeMs: maintenance ? null : result?.responseTimeMs ?? null,
          keywordMatched: maintenance ? null : snapshot.keywordEnabled ? result?.keywordMatched ?? null : null,
          keywordErrorCode: maintenance ? "MAINTENANCE_WINDOW" : snapshot.keywordEnabled ? result?.keywordErrorCode ?? null : null,
          errorCode: maintenance ? "MAINTENANCE_WINDOW" : result?.errorCode ?? null,
          failureMessage,
          redirectCount: maintenance ? 0 : result?.redirectCount ?? 0,
          redirectChain: maintenance ? Prisma.DbNull : (result?.redirectChain ?? []) as Prisma.InputJsonArray,
          checkedAt,
        },
      });

      if (!maintenance && result) {
        if (snapshot.uptimeEnabled) {
          if (status === CheckStatus.SUCCESS) {
            await resolveIncident(tx, { dedupeKey: `website-down:page:${job.websitePageId}`, eventKey: `uptime-recovered:${check.id}`, resolvedAt: checkedAt, summary: "The website passed an HTTP availability check.", monitoringJobId: job.id, uptimeCheckId: check.id });
          } else if (isConfirmedWebsiteFailure(result)) {
            const lastSuccess = await tx.uptimeCheck.findFirst({ where: { websitePageId: job.websitePageId, status: CheckStatus.SUCCESS }, orderBy: [{ checkedAt: "desc" }, { id: "desc" }], select: { checkedAt: true } });
            const failureChecks = await tx.uptimeCheck.findMany({ where: { websitePageId: job.websitePageId, status: { in: [CheckStatus.FAILURE, CheckStatus.ERROR] }, ...(lastSuccess ? { checkedAt: { gt: lastSuccess.checkedAt } } : {}) }, orderBy: [{ checkedAt: "asc" }, { id: "asc" }], select: { checkedAt: true, status: true, errorCode: true } });
            const failures = failureChecks.filter((failed) => failed.status === CheckStatus.FAILURE || isConfirmedUptimeError(failed.errorCode));
            if (failures.length >= 3) {
              const description = result.failureMessage ?? result.errorCode ?? "The website did not return an expected HTTP response.";
              await openOrRecordIncident(tx, {
                workspaceId: job.workspaceId, websiteId: job.websiteId, websitePageId: job.websitePageId,
                type: IncidentType.WEBSITE_DOWN, severity: IncidentSeverity.CRITICAL,
                dedupeKey: `website-down:page:${job.websitePageId}`, eventKey: `uptime-failed:${check.id}`,
                title: "Website availability check failed", summary: description, detailsText: `${description}${result.httpStatusCode ? ` (HTTP ${result.httpStatusCode})` : ""}`,
                detectedAt: failures[0]?.checkedAt ?? checkedAt, lastDetectedAt: checkedAt, failureCountIncrement: 1, failureCountInitial: failures.length, monitoringJobId: job.id, uptimeCheckId: check.id,
              });
            }
          }
        }
        if (snapshot.keywordEnabled && status === CheckStatus.SUCCESS) {
          const keywordKey = `keyword-missing:page:${job.websitePageId}`;
          if (result.keywordMatched === false && result.keywordErrorCode === "KEYWORDS_NOT_FOUND") {
            await openOrRecordIncident(tx, {
              workspaceId: job.workspaceId, websiteId: job.websiteId, websitePageId: job.websitePageId,
              type: IncidentType.KEYWORD_MISSING, severity: IncidentSeverity.HIGH,
              dedupeKey: keywordKey, eventKey: `keyword-missing:${check.id}`,
              title: "Expected page keywords are missing", summary: "The HTTP response succeeded but did not contain the configured expected keywords.",
              detailsText: "The configured keyword match rule was not satisfied.", detectedAt: checkedAt, monitoringJobId: job.id, uptimeCheckId: check.id,
            });
          } else if (result.keywordMatched === true) {
            await resolveIncident(tx, { dedupeKey: keywordKey, eventKey: `keyword-restored:${check.id}`, resolvedAt: checkedAt, summary: "The configured expected keywords were found again.", monitoringJobId: job.id, uptimeCheckId: check.id });
          }
        }
      }
      await tx.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.COMPLETED, finishedAt: new Date(), durationMs: Date.now() - startedAt, attemptCount, errorCode: null, errorSummary: null } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private readSnapshot(value: Prisma.JsonValue | null): UptimeSnapshot {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new UptimeProcessingError("INVALID_CHECK_CONFIG", "The queued HTTP check configuration is invalid.");
    const data = value as Record<string, unknown>;
    const statuses = data.expectedStatusCodes;
    const keywords = data.expectedKeywords;
    if (data.version !== 1 || typeof data.pageUrl !== "string" || typeof data.authorizedRootUrl !== "string" || typeof data.configurationUpdatedAt !== "string" || typeof data.timeoutMs !== "number" || typeof data.maxRedirects !== "number" || typeof data.maxResponseBytes !== "number" || typeof data.uptimeEnabled !== "boolean" || typeof data.keywordEnabled !== "boolean" || typeof data.keywordCaseSensitive !== "boolean" || (data.keywordMatchMode !== "ALL" && data.keywordMatchMode !== "ANY") || !Array.isArray(statuses) || statuses.some((code) => typeof code !== "number") || !Array.isArray(keywords) || keywords.some((keyword) => typeof keyword !== "string")) {
      throw new UptimeProcessingError("INVALID_CHECK_CONFIG", "The queued HTTP check configuration is invalid.");
    }
    return {
      version: 1,
      url: data.pageUrl,
      authorizedRootUrl: data.authorizedRootUrl,
      configurationUpdatedAt: data.configurationUpdatedAt,
      timeoutMs: data.timeoutMs,
      maxRedirects: data.maxRedirects,
      maxResponseBytes: data.maxResponseBytes,
      expectedStatusCodes: statuses as number[],
      expectedKeywords: keywords as string[],
      keywordCaseSensitive: data.keywordCaseSensitive,
      keywordMatchMode: data.keywordMatchMode,
      uptimeEnabled: data.uptimeEnabled,
      keywordEnabled: data.keywordEnabled,
    };
  }

  private async finishWithoutCheck(jobId: string, status: "FAILED" | "CANCELLED", errorCode: string, message: string, startedAt: number, attemptCount: number): Promise<void> {
    await this.prisma.monitoringJob.update({ where: { id: jobId }, data: { status: status === "CANCELLED" ? MonitoringJobStatus.CANCELLED : MonitoringJobStatus.FAILED, finishedAt: new Date(), durationMs: Date.now() - startedAt, attemptCount, errorCode, errorSummary: message } });
  }

  private classifyPersistenceError(error: unknown): { code: string; message: string } {
    if (error instanceof UptimeProcessingError) return { code: error.code, message: error.message };
    return { code: "UPTIME_PERSISTENCE_FAILED", message: "The HTTP check result could not be saved." };
  }
}

function currentWorkerId(): string { return `${process.env.WORKER_ID?.trim() || process.env.HOSTNAME || "worker"}:${process.pid}`.slice(0, 120); }

function isConfirmedWebsiteFailure(result: UptimeHttpCheckResult): boolean {
  return result.status === "FAILURE" || isConfirmedUptimeError(result.errorCode);
}

function isConfirmedUptimeError(code: string | null | undefined): boolean {
  return ["DNS_ERROR", "CONNECTION_TIMEOUT", "TLS_CERTIFICATE_ERROR", "CONNECTION_FAILURE", "REDIRECT_LIMIT"].includes(code ?? "");
}

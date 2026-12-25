import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { Queue } from "bullmq";
import { MonitoringScheduleType, MonitoringJobType, Prisma, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import { CERTIFICATE_MONITORING_QUEUE, DOMAIN_MONITORING_QUEUE, UPTIME_CHECK_QUEUE, VISUAL_CAPTURE_QUEUE } from "@sitesentinel/shared-types";

export interface ScheduledMonitoringPayload { scheduleId: string; }
export interface RuntimeMonitoringPayload { monitoringJobId?: string; scheduleId?: string; configurationHash?: string; generation?: number; }

export interface ScheduledMonitoringQueues {
  visual: Queue<RuntimeMonitoringPayload>;
  uptime: Queue<RuntimeMonitoringPayload>;
  domain: Queue<RuntimeMonitoringPayload>;
  certificate: Queue<RuntimeMonitoringPayload>;
}

interface ScheduleDefinition {
  scheduleKey: string;
  type: MonitoringScheduleType;
  jobType: MonitoringJobType;
  queueName: string;
  websiteId: string;
  websitePageId: string | null;
  viewportId: string | null;
  workspaceId: string;
  intervalMinutes: number;
  timezone: string;
  captureConfig: Prisma.InputJsonObject;
}

@Injectable()
export class MonitoringScheduler {
  private readonly logger = new Logger(MonitoringScheduler.name);
  private reconciling = false;

  constructor(private readonly prisma: PrismaService) {}

  async reconcile(queues: ScheduledMonitoringQueues): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const definitions = await this.desiredSchedules();
      const desiredKeys = new Set(definitions.map(({ scheduleKey }) => scheduleKey));
      for (const definition of definitions) {
        try { await this.upsertSchedule(definition, queueFor(definition.type, queues)); }
        catch (error) { this.logger.error(JSON.stringify({ event: "monitoring_schedule_reconcile_failed", scheduleKey: definition.scheduleKey, error: error instanceof Error ? error.name : "unknown" })); }
      }

      const persisted = await this.prisma.monitoringSchedule.findMany({ where: { scheduleKey: { startsWith: "sitesentinel:v1:" } }, select: { id: true, scheduleKey: true, queueName: true, enabled: true, generation: true } });
      for (const schedule of persisted) {
        if (desiredKeys.has(schedule.scheduleKey)) continue;
        const queue = queueForQueueName(schedule.queueName, queues);
        await queue.removeJobScheduler(schedule.scheduleKey).catch(() => false);
        if (schedule.enabled) await this.prisma.monitoringSchedule.update({ where: { id: schedule.id }, data: { enabled: false, generation: { increment: 1 }, nextRunAt: null } });
      }

      await this.removeOrphanedSchedulers(queues, desiredKeys);
    } finally {
      this.reconciling = false;
    }
  }

  private async desiredSchedules(): Promise<ScheduleDefinition[]> {
    const websites = await this.prisma.website.findMany({
      where: { status: WebsiteStatus.ACTIVE, authorizationRecord: { not: null }, authorizationAcknowledgedAt: { not: null } },
      orderBy: { id: "asc" },
      include: { pages: { where: { enabled: true }, orderBy: { id: "asc" }, include: { monitorConfig: { include: { viewports: { orderBy: { viewportId: "asc" }, include: { viewport: true } } } }, ignoreRegions: true } } },
    });
    const result: ScheduleDefinition[] = [];
    for (const website of websites) {
      const common = { websiteId: website.id, workspaceId: website.workspaceId, timezone: website.monitoringTimezone };
      if (website.domainMonitoringEnabled) result.push({ ...common, scheduleKey: `sitesentinel:v1:domain:${website.id}`, type: MonitoringScheduleType.DOMAIN, jobType: MonitoringJobType.DOMAIN, queueName: DOMAIN_MONITORING_QUEUE, websitePageId: null, viewportId: null, intervalMinutes: website.domainIntervalMinutes, captureConfig: { version: 1, domain: website.normalizedHost, rootUrl: website.rootUrl, configurationUpdatedAt: website.updatedAt.toISOString() } });
      if (website.certificateMonitoringEnabled) result.push({ ...common, scheduleKey: `sitesentinel:v1:certificate:${website.id}`, type: MonitoringScheduleType.CERTIFICATE, jobType: MonitoringJobType.CERTIFICATE, queueName: CERTIFICATE_MONITORING_QUEUE, websitePageId: null, viewportId: null, intervalMinutes: website.certificateIntervalMinutes, captureConfig: { version: 1, hostname: website.normalizedHost, rootUrl: website.rootUrl, configurationUpdatedAt: website.updatedAt.toISOString() } });

      for (const page of website.pages) {
        const config = page.monitorConfig;
        if (!config) continue;
        const pageCommon = { ...common, websitePageId: page.id };
        if (config.visualEnabled) {
          const maskSelectors = page.ignoreRegions.filter(({ enabled }) => enabled).flatMap(({ selector }) => selector ? [selector] : []);
          for (const { viewport } of config.viewports) {
            const captureConfig: Prisma.InputJsonObject = {
              version: 1,
              pageUrl: page.url,
              authorizedRootUrl: website.rootUrl,
              timezoneId: website.monitoringTimezone,
              fullPage: config.fullPage,
              waitUntil: config.waitUntil,
              navigationTimeoutMs: Math.min(config.timeoutMs, 120_000),
              readinessSelector: config.readinessSelector,
              pixelThreshold: config.pixelThreshold,
              alertThresholdPercent: config.diffThreshold * 100,
              dynamicMaskSelectors: maskSelectors,
              consentBannerSelectors: config.consentBannerSelectors,
              captureConfigHash: config.captureConfigHash,
              viewports: [{ id: viewport.id, key: viewport.key, name: viewport.name, width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.deviceScaleFactor, isMobile: viewport.isMobile, hasTouch: viewport.hasTouch, isBuiltIn: viewport.isBuiltIn }],
              responseResults: [],
            };
            result.push({ ...pageCommon, scheduleKey: `sitesentinel:v1:visual:${page.id}:${viewport.id}`, type: MonitoringScheduleType.VISUAL, jobType: MonitoringJobType.VISUAL, queueName: VISUAL_CAPTURE_QUEUE, viewportId: viewport.id, intervalMinutes: config.visualIntervalMinutes, captureConfig });
          }
        }
        if (config.uptimeEnabled) result.push({ ...pageCommon, scheduleKey: `sitesentinel:v1:uptime:${page.id}`, type: MonitoringScheduleType.UPTIME, jobType: MonitoringJobType.UPTIME, queueName: UPTIME_CHECK_QUEUE, viewportId: null, intervalMinutes: config.uptimeIntervalMinutes, captureConfig: uptimeSnapshot(page.url, website.rootUrl, website.monitoringTimezone, config, true, false) });
        if (config.keywordEnabled) result.push({ ...pageCommon, scheduleKey: `sitesentinel:v1:keyword:${page.id}`, type: MonitoringScheduleType.KEYWORD, jobType: MonitoringJobType.UPTIME, queueName: UPTIME_CHECK_QUEUE, viewportId: null, intervalMinutes: config.keywordIntervalMinutes, captureConfig: uptimeSnapshot(page.url, website.rootUrl, website.monitoringTimezone, config, false, true) });
      }
    }
    return result;
  }

  private async upsertSchedule(definition: ScheduleDefinition, queue: Queue<RuntimeMonitoringPayload>): Promise<void> {
    const configurationHash = createHash("sha256").update(JSON.stringify({ type: definition.type, intervalMinutes: definition.intervalMinutes, timezone: definition.timezone, captureConfig: definition.captureConfig })).digest("hex");
    const prior = await this.prisma.monitoringSchedule.findUnique({ where: { scheduleKey: definition.scheduleKey }, select: { id: true, configurationHash: true, enabled: true, generation: true } });
    const generation = prior ? prior.generation + (prior.enabled && prior.configurationHash === configurationHash ? 0 : 1) : 1;
    const row = prior
      ? await this.prisma.monitoringSchedule.update({ where: { id: prior.id }, data: { type: definition.type, queueName: definition.queueName, workspaceId: definition.workspaceId, websiteId: definition.websiteId, websitePageId: definition.websitePageId, viewportId: definition.viewportId, intervalMinutes: definition.intervalMinutes, timezone: definition.timezone, configurationHash, generation, captureConfig: definition.captureConfig, enabled: true } })
      : await this.prisma.monitoringSchedule.create({ data: { scheduleKey: definition.scheduleKey, type: definition.type, queueName: definition.queueName, workspaceId: definition.workspaceId, websiteId: definition.websiteId, websitePageId: definition.websitePageId, viewportId: definition.viewportId, intervalMinutes: definition.intervalMinutes, timezone: definition.timezone, configurationHash, generation, captureConfig: definition.captureConfig, enabled: true } });
    const redisScheduler = await queue.getJobScheduler(definition.scheduleKey);
    const pattern = cronPattern(definition.intervalMinutes);
    const changed = !prior || !prior.enabled || prior.configurationHash !== configurationHash || !redisScheduler || redisScheduler.pattern !== pattern || redisScheduler.tz !== definition.timezone;
    const next = changed
      ? await queue.upsertJobScheduler(definition.scheduleKey, { pattern, tz: definition.timezone }, { name: "scheduled-monitoring-check", data: { scheduleId: row.id, configurationHash, generation }, opts: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 } })
      : undefined;
    const nextRunAt = next?.opts.prevMillis ? new Date(next.opts.prevMillis) : redisScheduler?.next ? new Date(redisScheduler.next) : null;
    if (nextRunAt) await this.prisma.monitoringSchedule.update({ where: { id: row.id }, data: { nextRunAt } });
  }

  private async removeOrphanedSchedulers(queues: ScheduledMonitoringQueues, desiredKeys: Set<string>): Promise<void> {
    const entries: Array<[string, Queue<RuntimeMonitoringPayload>]> = [[VISUAL_CAPTURE_QUEUE, queues.visual], [UPTIME_CHECK_QUEUE, queues.uptime], [DOMAIN_MONITORING_QUEUE, queues.domain], [CERTIFICATE_MONITORING_QUEUE, queues.certificate]];
    for (const [, queue] of entries) {
      const schedulers = await queue.getJobSchedulers(0, -1);
      for (const scheduler of schedulers) if (scheduler.key.startsWith("sitesentinel:v1:") && !desiredKeys.has(scheduler.key)) await queue.removeJobScheduler(scheduler.key);
    }
  }
}

export function cronPattern(intervalMinutes: number): string {
  if (!Number.isSafeInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) throw new Error("The monitoring interval is invalid.");
  if (intervalMinutes === 1440) return "0 0 * * *";
  if (intervalMinutes === 60) return "0 * * * *";
  if (intervalMinutes < 60 && 60 % intervalMinutes === 0) return `*/${intervalMinutes} * * * *`;
  if (intervalMinutes % 60 === 0 && 1440 % intervalMinutes === 0) return `0 */${intervalMinutes / 60} * * *`;
  throw new Error("The monitoring interval must map to a timezone-aware cron interval.");
}

function uptimeSnapshot(pageUrl: string, authorizedRootUrl: string, timezone: string, config: { updatedAt: Date; uptimeTimeoutMs: number; expectedStatusCodes: number[]; maxRedirects: number; maxResponseBytes: number; keywordCaseSensitive: boolean; keywordMatchMode: "ALL" | "ANY"; requiredKeywords: string[] }, uptimeEnabled: boolean, keywordEnabled: boolean): Prisma.InputJsonObject {
  return { version: 1, pageUrl, authorizedRootUrl, timezoneId: timezone, configurationUpdatedAt: config.updatedAt.toISOString(), uptimeEnabled, expectedStatusCodes: config.expectedStatusCodes, timeoutMs: config.uptimeTimeoutMs, maxRedirects: config.maxRedirects, maxResponseBytes: config.maxResponseBytes, keywordEnabled, expectedKeywords: keywordEnabled ? config.requiredKeywords : [], keywordCaseSensitive: config.keywordCaseSensitive, keywordMatchMode: config.keywordMatchMode };
}

function queueFor(type: MonitoringScheduleType, queues: ScheduledMonitoringQueues): Queue<RuntimeMonitoringPayload> {
  if (type === MonitoringScheduleType.VISUAL) return queues.visual;
  if (type === MonitoringScheduleType.DOMAIN) return queues.domain;
  if (type === MonitoringScheduleType.CERTIFICATE) return queues.certificate;
  return queues.uptime;
}

function queueForQueueName(queueName: string, queues: ScheduledMonitoringQueues): Queue<RuntimeMonitoringPayload> {
  if (queueName === VISUAL_CAPTURE_QUEUE) return queues.visual;
  if (queueName === DOMAIN_MONITORING_QUEUE) return queues.domain;
  if (queueName === CERTIFICATE_MONITORING_QUEUE) return queues.certificate;
  return queues.uptime;
}

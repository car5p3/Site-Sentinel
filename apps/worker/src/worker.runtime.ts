import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { BackgroundJobType, MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService } from "@sitesentinel/database";
import { Queue, Worker, type Job } from "bullmq";
import Redis from "ioredis";
import {
  CERTIFICATE_MONITORING_QUEUE,
  DOMAIN_MONITORING_QUEUE,
  MONITORING_HISTORY_CLEANUP_QUEUE,
  NOTIFICATION_DELIVERY_QUEUE,
  STORAGE_CLEANUP_QUEUE,
  UPTIME_CHECK_QUEUE,
  VISUAL_CAPTURE_QUEUE,
  VISUAL_COMPARISON_QUEUE,
  VISUAL_COMPARISON_EVENT_QUEUE,
  type NotificationDeliveryQueuePayload,
  type NotificationMessageData,
  type VisualComparisonEventPayload,
  type VisualComparisonWorkPayload,
} from "@sitesentinel/shared-types";
import { VisualCaptureProcessor } from "./visual-capture.processor";
import { VisualComparisonProcessor } from "./visual-comparison.processor";
import { VisualComparisonQueueClient } from "./visual-comparison-queue.client";
import { UptimeCheckProcessor } from "./uptime-check.processor";
import { DomainCheckProcessor } from "./domain-check.processor";
import { CertificateCheckProcessor } from "./certificate-check.processor";
import { MonitoringScheduler, type RuntimeMonitoringPayload, type ScheduledMonitoringQueues } from "./monitoring-scheduler";
import { ScheduledMonitoringDispatcher } from "./scheduled-monitoring-dispatcher";
import { WebsiteConcurrencyGate } from "./website-concurrency-gate";
import { BackgroundJobProcessor, type RetentionPayload } from "./background-job-processor";
import { NotificationDeliveryProcessor, eventTypeForIncident } from "./notifications/notification-delivery.processor";

type QueueHandle = Queue<RuntimeMonitoringPayload>;
type NotificationPayload = NotificationDeliveryQueuePayload;

const notificationOutboxInclude = {
  incident: {
    include: {
      website: { select: { id: true, name: true, rootUrl: true } },
      websitePage: { select: { id: true, name: true, url: true } },
    },
  },
} satisfies Prisma.NotificationOutboxEventInclude;

const notificationTimelineInclude = {
  visualComparison: { select: { result: true, changePercentage: true, changedPixels: true } },
  uptimeCheck: { select: { status: true, httpStatusCode: true, responseTimeMs: true, errorCode: true, keywordMatched: true, failureMessage: true } },
  domainCheck: { select: { domain: true, expiresAt: true, checkedAt: true, lookupSource: true } },
  certificateCheck: { select: { hostname: true, status: true, notAfter: true, daysRemaining: true, verified: true, verificationError: true } },
} satisfies Prisma.IncidentTimelineEventInclude;

@Injectable()
export class WorkerRuntime implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerRuntime.name);
  private queues: Queue[] = [];
  private workers: Worker[] = [];
  private recoveryTimer?: NodeJS.Timeout;
  private scheduleTimer?: NodeJS.Timeout;
  private recovering = false;
  private reconciling = false;
  private shutdownRequested = false;
  private heartbeatRedis?: Redis;
  private heartbeatTimer?: NodeJS.Timeout;
  private readonly visualConcurrency: number;
  private readonly visualComparisonConcurrency: number;
  private readonly uptimeConcurrency: number;
  private readonly domainConcurrency: number;
  private readonly certificateConcurrency: number;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly visualProcessor: VisualCaptureProcessor,
    private readonly visualComparisonProcessor: VisualComparisonProcessor,
    private readonly visualComparisonQueue: VisualComparisonQueueClient,
    private readonly uptimeProcessor: UptimeCheckProcessor,
    private readonly domainProcessor: DomainCheckProcessor,
    private readonly certificateProcessor: CertificateCheckProcessor,
    private readonly scheduler: MonitoringScheduler,
    private readonly dispatcher: ScheduledMonitoringDispatcher,
    private readonly siteGate: WebsiteConcurrencyGate,
    private readonly backgroundProcessor: BackgroundJobProcessor,
    @Optional() private readonly notificationProcessor?: NotificationDeliveryProcessor,
  ) {
    this.visualConcurrency = envInteger(config, "VISUAL_CAPTURE_CONCURRENCY", 1, 1, 20);
    this.visualComparisonConcurrency = envInteger(config, "VISUAL_COMPARISON_CONCURRENCY", 2, 1, 20);
    this.uptimeConcurrency = envInteger(config, "UPTIME_CHECK_CONCURRENCY", 10, 1, 100);
    this.domainConcurrency = envInteger(config, "DOMAIN_CHECK_CONCURRENCY", 2, 1, 20);
    this.certificateConcurrency = envInteger(config, "TLS_CHECK_CONCURRENCY", 5, 1, 50);
  }

  async onApplicationBootstrap(): Promise<void> {
    const connection = this.redisConnection(this.config.getOrThrow<string>("REDIS_URL"));
    const defaultJobOptions = { attempts: 3, backoff: { type: "exponential" as const, delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 };
    const visualQueue = this.queue<RuntimeMonitoringPayload>(VISUAL_CAPTURE_QUEUE, connection, defaultJobOptions);
    const uptimeQueue = this.queue<RuntimeMonitoringPayload>(UPTIME_CHECK_QUEUE, connection, defaultJobOptions);
    const domainQueue = this.queue<RuntimeMonitoringPayload>(DOMAIN_MONITORING_QUEUE, connection, defaultJobOptions);
    const certificateQueue = this.queue<RuntimeMonitoringPayload>(CERTIFICATE_MONITORING_QUEUE, connection, defaultJobOptions);
    this.queue<VisualComparisonEventPayload>(VISUAL_COMPARISON_EVENT_QUEUE, connection, { ...defaultJobOptions, attempts: 5 });
    const notificationQueue = this.queue<NotificationPayload>(NOTIFICATION_DELIVERY_QUEUE, connection, { ...defaultJobOptions, attempts: 5, backoff: { type: "exponential" as const, delay: 2000 } });
    const storageQueue = this.queue<RetentionPayload>(STORAGE_CLEANUP_QUEUE, connection, defaultJobOptions);
    const historyQueue = this.queue<RetentionPayload>(MONITORING_HISTORY_CLEANUP_QUEUE, connection, defaultJobOptions);

    this.workers = [
      this.monitoringWorker(VISUAL_CAPTURE_QUEUE, this.visualConcurrency, (job) => this.handleMonitoring(job, visualQueue, this.visualProcessor.process.bind(this.visualProcessor))),
      this.createWorker(VISUAL_COMPARISON_QUEUE, (job) => this.processVisualComparison(job as Job<VisualComparisonWorkPayload>), connection, this.visualComparisonConcurrency, 180_000),
      this.monitoringWorker(UPTIME_CHECK_QUEUE, this.uptimeConcurrency, (job) => this.handleMonitoring(job, uptimeQueue, this.uptimeProcessor.process.bind(this.uptimeProcessor))),
      this.monitoringWorker(DOMAIN_MONITORING_QUEUE, this.domainConcurrency, (job) => this.handleMonitoring(job, domainQueue, this.domainProcessor.process.bind(this.domainProcessor))),
      this.monitoringWorker(CERTIFICATE_MONITORING_QUEUE, this.certificateConcurrency, (job) => this.handleMonitoring(job, certificateQueue, this.certificateProcessor.process.bind(this.certificateProcessor))),
      this.createWorker(VISUAL_COMPARISON_EVENT_QUEUE, (job) => this.processComparisonEvent(job as Job<VisualComparisonEventPayload>), connection, 5, 60_000),
      this.createWorker(NOTIFICATION_DELIVERY_QUEUE, (job) => this.processNotificationJob(job as Job<NotificationPayload>, notificationQueue), connection, envInteger(this.config, "NOTIFICATION_DELIVERY_CONCURRENCY", 5, 1, 50), 30_000),
      this.createWorker(STORAGE_CLEANUP_QUEUE, (job) => this.backgroundProcessor.run(BackgroundJobType.STORAGE_CLEANUP, job as Job<RetentionPayload>), connection, 1, 180_000),
      this.createWorker(MONITORING_HISTORY_CLEANUP_QUEUE, (job) => this.backgroundProcessor.run(BackgroundJobType.MONITORING_HISTORY_CLEANUP, job as Job<RetentionPayload>), connection, 1, 60_000),
    ];
    await Promise.all([...this.queues.map((queue) => queue.waitUntilReady()), ...this.workers.map((worker) => worker.waitUntilReady())]);
    await this.startHeartbeat();
    await Promise.all([this.upsertBackgroundScheduler(storageQueue, "sitesentinel:storage-cleanup", "0 3 * * *", "scheduled-storage-cleanup"), this.upsertBackgroundScheduler(historyQueue, "sitesentinel:history-cleanup", "0 4 * * *", "scheduled-history-cleanup"), this.upsertNotificationSweep(notificationQueue)]);
    await Promise.all([this.recoverQueue(visualQueue, MonitoringJobType.VISUAL, "capture-page"), this.recoverQueue(uptimeQueue, MonitoringJobType.UPTIME, "check-page-uptime"), this.recoverQueue(domainQueue, MonitoringJobType.DOMAIN, "refresh-domain-expiry"), this.recoverQueue(certificateQueue, MonitoringJobType.CERTIFICATE, "inspect-website-certificate")]);
    await this.reconcileSchedules({ visual: visualQueue, uptime: uptimeQueue, domain: domainQueue, certificate: certificateQueue });
    this.recoveryTimer = setInterval(() => { void this.runRecovery([visualQueue, uptimeQueue, domainQueue, certificateQueue]); }, 15_000);
    this.scheduleTimer = setInterval(() => { void this.reconcileSchedules({ visual: visualQueue, uptime: uptimeQueue, domain: domainQueue, certificate: certificateQueue }); }, 30_000);
    this.recoveryTimer.unref?.();
    this.scheduleTimer.unref?.();
    this.logger.log(JSON.stringify({ event: "worker_runtime_ready", queues: [VISUAL_CAPTURE_QUEUE, VISUAL_COMPARISON_QUEUE, VISUAL_COMPARISON_EVENT_QUEUE, UPTIME_CHECK_QUEUE, DOMAIN_MONITORING_QUEUE, CERTIFICATE_MONITORING_QUEUE, NOTIFICATION_DELIVERY_QUEUE, STORAGE_CLEANUP_QUEUE, MONITORING_HISTORY_CLEANUP_QUEUE], concurrency: { visual: this.visualConcurrency, visualComparison: this.visualComparisonConcurrency, uptime: this.uptimeConcurrency, domain: this.domainConcurrency, tls: this.certificateConcurrency, notifications: envInteger(this.config, "NOTIFICATION_DELIVERY_CONCURRENCY", 5, 1, 50) }, workerId: this.workerId() }));
  }

  async onApplicationShutdown(): Promise<void> {
    this.shutdownRequested = true;
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
    if (this.scheduleTimer) clearInterval(this.scheduleTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.heartbeatRedis) {
      const key = this.heartbeatKey();
      await this.heartbeatRedis.del(key).catch(() => undefined);
      await this.heartbeatRedis.quit().catch(() => this.heartbeatRedis?.disconnect());
    }
    await Promise.all(this.workers.map((worker) => worker.close()));
    await Promise.all(this.queues.map((queue) => queue.close()));
    await this.visualComparisonQueue.close();
  }

  private processVisualComparison(job: Job<VisualComparisonWorkPayload>): Promise<Prisma.InputJsonObject> {
    return this.visualComparisonProcessor.process(job);
  }

  private async handleMonitoring(queueJob: Job<RuntimeMonitoringPayload>, queue: QueueHandle, process: (job: Job<{ monitoringJobId: string }>) => Promise<void>): Promise<void> {
    if (queueJob.data.scheduleId) {
      await this.dispatcher.run(queueJob, queue, process);
      return;
    }
    const jobId = queueJob.data.monitoringJobId;
    if (!jobId) throw new Error("A monitoring queue job is missing both its schedule and monitoring job identifier.");
    const row = await this.prisma.monitoringJob.findUnique({ where: { id: jobId }, select: { websiteId: true } });
    if (!row) return;
    try { await this.siteGate.run(row.websiteId, () => process(queueJob as Job<{ monitoringJobId: string }>)); }
    catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("SITE_CONCURRENCY_LIMIT")) throw error;
      const attempt = queueJob.attemptsMade + 1;
      const final = attempt >= (queueJob.opts.attempts ?? 3);
      await this.prisma.monitoringJob.update({ where: { id: jobId }, data: { status: final ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, attemptCount: attempt, errorCode: "SITE_CONCURRENCY_LIMIT", errorSummary: "The website reached its configured concurrent check limit.", ...(final ? { finishedAt: new Date() } : {}) } });
      throw error;
    }
  }

  private async processComparisonEvent(job: Job<VisualComparisonEventPayload>): Promise<void> {
    const event = job.data;
    const comparison = await this.prisma.visualComparison.findFirst({ where: { id: event.comparisonId, monitoringJobId: event.monitoringJobId, websiteId: event.websiteId, websitePageId: event.websitePageId, baselineId: event.baselineId, result: "CHANGED" }, select: { id: true } });
    if (!comparison) {
      this.logger.warn(JSON.stringify({ event: "visual_comparison_event_stale", eventId: event.eventId, comparisonId: event.comparisonId }));
      return;
    }
    const pending = await this.prisma.notificationDelivery.findMany({ where: { monitoringJobId: event.monitoringJobId, status: "PENDING" }, select: { id: true, manualRetryCount: true } });
    const notificationQueue = this.queues.find((queue) => queue.name === NOTIFICATION_DELIVERY_QUEUE) as Queue<NotificationPayload> | undefined;
    for (const delivery of pending) await notificationQueue?.add("deliver-notification", { deliveryId: delivery.id, retryGeneration: delivery.manualRetryCount }, { jobId: `notification-${delivery.id}-r${delivery.manualRetryCount}` });
    this.logger.log(JSON.stringify({ event: "visual_comparison_event_processed", eventId: event.eventId, comparisonId: event.comparisonId, queuedDeliveries: pending.length }));
  }

  private async processNotificationJob(job: Job<NotificationPayload>, queue: Queue<NotificationPayload>): Promise<void> {
    if (job.data.sweep) {
      await this.publishOutbox(queue);
      const now = new Date();
      const due = await this.prisma.notificationDelivery.findMany({ where: { status: { in: ["PENDING", "RETRYING"] }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] }, orderBy: { createdAt: "asc" }, take: 100, select: { id: true, manualRetryCount: true } });
      const stale = await this.prisma.notificationDelivery.findMany({ where: { status: "SENDING", updatedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }, orderBy: { updatedAt: "asc" }, take: 100, select: { id: true, manualRetryCount: true } });
      for (const delivery of [...due, ...stale]) await queue.add("deliver-notification", { deliveryId: delivery.id, retryGeneration: delivery.manualRetryCount }, { jobId: `notification-${delivery.id}-r${delivery.manualRetryCount}` });
      return;
    }
    if (job.data.outboxEventId) {
      await this.consumeOutboxEvent(job.data.outboxEventId, queue);
      return;
    }
    const deliveryId = job.data.deliveryId;
    if (!deliveryId) throw new Error("A notification queue job is missing its delivery identifier.");
    if (!this.notificationProcessor) throw new Error("Notification delivery processing is not configured.");
    await this.notificationProcessor.process(job);
  }

  private async publishOutbox(queue: Queue<NotificationPayload>): Promise<void> {
    const pending = await this.prisma.notificationOutboxEvent.findMany({ where: { processedAt: null, availableAt: { lte: new Date() } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 100, select: { id: true, publishedAt: true } });
    for (const event of pending) {
      const jobId = `outbox-${event.id}`;
      const queued = await queue.getJob(jobId);
      if (queued) {
        if (await queued.getState() === "failed") await queued.retry("failed");
      } else {
        await queue.add("process-notification-outbox", { outboxEventId: event.id }, { jobId });
      }
      if (!event.publishedAt) await this.prisma.notificationOutboxEvent.updateMany({ where: { id: event.id, publishedAt: null }, data: { publishedAt: new Date() } });
    }
  }

  private async consumeOutboxEvent(outboxEventId: string, queue: Queue<NotificationPayload>): Promise<void> {
    try {
      const deliveryIds = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sitesentinel-notification-outbox:${outboxEventId}`}, 0))`;
      const event = await tx.notificationOutboxEvent.findUnique({ where: { id: outboxEventId }, include: notificationOutboxInclude });
      if (!event || event.processedAt) return [];
      const incident = event.incident;
      if (incident) {
        const eventType = eventTypeForIncident(incident.type, event.type);
        const originalTimelineEventKey = event.dedupeKey.slice(event.dedupeKey.indexOf(":") + 1);
        const timeline = await tx.incidentTimelineEvent.findUnique({ where: { eventKey: originalTimelineEventKey }, include: notificationTimelineInclude });
        const website = incident.website;
        const page = incident.websitePage;
        const evidence = notificationValues(timeline);
        const websiteRecovery = event.type === "INCIDENT_RECOVERED" && incident.type === "WEBSITE_DOWN";
        const message: NotificationMessageData = {
          eventType,
          title: websiteRecovery ? "Website recovered" : event.type === "INCIDENT_RECOVERED" ? `Incident resolved: ${incident.title}` : incident.title,
          summary: timeline?.summary ?? incident.details ?? incident.title,
          websiteName: website.name,
          websiteId: website.id,
          affectedUrl: page?.url ?? website.rootUrl,
          incidentType: incident.type,
          severity: incident.severity,
          detectedAt: (timeline?.createdAt ?? incident.detectedAt).toISOString(),
          dashboardUrl: `${new URL(this.config.get<string>("WEB_ORIGIN", "http://localhost:3000")!).origin}/incidents/${incident.id}`,
          values: evidence,
        };
        const channels = await tx.notificationChannel.findMany({ where: { workspaceId: event.workspaceId, enabled: true, websites: { some: { websiteId: website.id } } }, select: { id: true, cooldownSeconds: true, eventPreferences: true, websites: { where: { websiteId: website.id }, select: { isUserDefault: true, eventPreferencesOverride: true, cooldownSecondsOverride: true, notifyRecoveryOverride: true } } } });
        for (const channel of channels) {
          const assignment = channel.websites[0];
          const events = assignment?.isUserDefault && assignment.eventPreferencesOverride ? assignment.eventPreferencesOverride : channel.eventPreferences;
          if (!events.includes(eventType)) continue;
          if (event.type === "INCIDENT_RECOVERED" && assignment?.isUserDefault && assignment.notifyRecoveryOverride === false) continue;
          const cooldownSeconds = assignment?.isUserDefault && assignment.cooldownSecondsOverride !== null && assignment.cooldownSecondsOverride !== undefined ? assignment.cooldownSecondsOverride : channel.cooldownSeconds;
          const cutoff = new Date(Date.now() - cooldownSeconds * 1000);
          const cooldownHit = cooldownSeconds > 0 ? await tx.notificationDelivery.findFirst({ where: { notificationChannelId: channel.id, websiteId: website.id, eventType, createdAt: { gte: cutoff }, status: { in: ["PENDING", "SENDING", "RETRYING", "SENT", "FAILED"] } }, select: { id: true } }) : null;
          await tx.notificationDelivery.createMany({ data: [{
            workspaceId: event.workspaceId,
            notificationChannelId: channel.id,
            incidentId: incident.id,
            websiteId: website.id,
            eventType,
            dedupeKey: `outbox:${event.id}:channel:${channel.id}`,
            outboxEventId: event.id,
            payload: message as unknown as Prisma.InputJsonValue,
            status: cooldownHit ? "SKIPPED" : "PENDING",
            ...(cooldownHit ? { errorCode: "COOLDOWN_SUPPRESSED" } : {}),
          }] , skipDuplicates: true });
        }
      }
      await tx.notificationOutboxEvent.update({ where: { id: event.id }, data: { processedAt: new Date(), attemptCount: { increment: 1 }, lastErrorCode: null } });
      return (await tx.notificationDelivery.findMany({ where: { outboxEventId: event.id, status: "PENDING" }, select: { id: true, manualRetryCount: true } }));
      }, { isolationLevel: "Serializable" });
      for (const delivery of deliveryIds) await queue.add("deliver-notification", { deliveryId: delivery.id, retryGeneration: delivery.manualRetryCount }, { jobId: `notification-${delivery.id}-r${delivery.manualRetryCount}` });
    } catch (error) {
      await this.prisma.notificationOutboxEvent.updateMany({ where: { id: outboxEventId, processedAt: null }, data: { attemptCount: { increment: 1 }, lastErrorCode: "OUTBOX_PROCESSING_FAILED" } });
      throw error;
    }
  }

  private async upsertBackgroundScheduler(queue: Queue<RetentionPayload>, id: string, pattern: string, name: string): Promise<void> {
    await queue.upsertJobScheduler(id, { pattern, tz: "UTC" }, { name, data: {} as RetentionPayload, opts: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 } });
  }

  private async upsertNotificationSweep(queue: Queue<NotificationPayload>): Promise<void> {
    await queue.upsertJobScheduler("sitesentinel:notification-delivery-sweep", { pattern: "* * * * *", tz: "UTC" }, { name: "scheduled-notification-delivery-sweep", data: { sweep: true }, opts: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 } });
  }

  private async reconcileSchedules(queues: ScheduledMonitoringQueues): Promise<void> {
    if (this.shutdownRequested || this.reconciling) return;
    this.reconciling = true;
    try { await this.scheduler.reconcile(queues); }
    catch (error) { this.logger.error(JSON.stringify({ event: "monitoring_schedule_reconcile_failed", error: error instanceof Error ? error.name : "unknown" })); }
    finally { this.reconciling = false; }
  }

  private async runRecovery(queues: QueueHandle[]): Promise<void> {
    if (this.shutdownRequested || this.recovering) return;
    this.recovering = true;
    try {
      await Promise.all([
        this.recoverQueue(queues[0]!, MonitoringJobType.VISUAL, "capture-page"),
        this.recoverQueue(queues[1]!, MonitoringJobType.UPTIME, "check-page-uptime"),
        this.recoverQueue(queues[2]!, MonitoringJobType.DOMAIN, "refresh-domain-expiry"),
        this.recoverQueue(queues[3]!, MonitoringJobType.CERTIFICATE, "inspect-website-certificate"),
      ]);
    } catch (error) { this.logger.warn(JSON.stringify({ event: "monitoring_job_recovery_failed", error: error instanceof Error ? error.name : "unknown" })); }
    finally { this.recovering = false; }
  }

  private async recoverQueue(queue: QueueHandle, type: MonitoringJobType, taskName: string): Promise<void> {
    const staleBefore = new Date(Date.now() - 180_000);
    const rows = await this.prisma.monitoringJob.findMany({
      where: { queueName: queue.name, type, OR: [
        { status: { in: [MonitoringJobStatus.PENDING, MonitoringJobStatus.RETRYING, MonitoringJobStatus.QUEUED] } },
        { status: { in: [MonitoringJobStatus.RUNNING, MonitoringJobStatus.ACTIVE] }, updatedAt: { lt: staleBefore } },
      ] },
      orderBy: { createdAt: "asc" }, take: type === MonitoringJobType.VISUAL ? 50 : 100, select: { id: true, status: true },
    });
    for (const row of rows) {
      if (await queue.getJob(row.id)) continue;
      if (row.status === MonitoringJobStatus.RUNNING || row.status === MonitoringJobStatus.ACTIVE) {
        await this.prisma.monitoringJob.update({ where: { id: row.id }, data: { status: MonitoringJobStatus.PENDING, errorCode: "WORKER_RESTART_RECOVERY", errorSummary: "A worker stopped during execution; the idempotent job was recovered.", finishedAt: null } });
      }
      try { await queue.add(taskName, { monitoringJobId: row.id }, { jobId: row.id }); }
      catch (error) { this.logger.warn(JSON.stringify({ event: "monitoring_job_requeue_failed", monitoringJobId: row.id, queueName: queue.name, error: error instanceof Error ? error.name : "unknown" })); }
    }
  }

  private monitoringWorker(name: string, concurrency: number, process: (job: Job<RuntimeMonitoringPayload>) => Promise<void>): Worker<RuntimeMonitoringPayload> {
    return this.createWorker(name, process, this.redisConnection(this.config.getOrThrow<string>("REDIS_URL")), concurrency, 180_000);
  }

  private createWorker<T>(name: string, process: (job: Job<T>) => Promise<unknown>, connection: ReturnType<WorkerRuntime["redisConnection"]>, concurrency: number, lockDuration: number): Worker<T> {
    const worker = new Worker<T>(name, process, { connection, concurrency, lockDuration, stalledInterval: 30_000, maxStalledCount: 2 });
    worker.on("error", (error) => this.logger.warn(JSON.stringify({ event: "bullmq_worker_error", queueName: name, error: error.name })));
    worker.on("failed", (job, error) => {
      this.logger.warn(JSON.stringify({ event: "bullmq_job_failed", queueName: name, queueJobId: job?.id ?? null, attempt: (job?.attemptsMade ?? 0), error: error.name }));
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) void this.recordTerminalMonitoringFailure(name, job as Job<RuntimeMonitoringPayload>, error).catch((failure) => this.logger.error(JSON.stringify({ event: "bullmq_failure_persist_failed", queueName: name, queueJobId: job.id, error: failure instanceof Error ? failure.name : "unknown" })));
    });
    this.workers.push(worker);
    return worker;
  }

  private async recordTerminalMonitoringFailure(queueName: string, queueJob: Job<RuntimeMonitoringPayload>, cause: Error): Promise<void> {
    let jobId = queueJob.data.monitoringJobId;
    if (!jobId && queueJob.data.scheduleId) {
      const schedule = await this.prisma.monitoringSchedule.findUnique({ where: { id: queueJob.data.scheduleId }, select: { id: true, scheduleKey: true, queueName: true } });
      if (!schedule) return;
      const scheduledMillis = queueJob.opts.prevMillis ?? queueJob.timestamp;
      const logical = await this.prisma.monitoringJob.findUnique({ where: { queueName_dedupeKey: { queueName: schedule.queueName, dedupeKey: `${schedule.scheduleKey}:${scheduledMillis}` } }, select: { id: true } });
      jobId = logical?.id;
    }
    if (!jobId) return;
    const current = await this.prisma.monitoringJob.findUnique({ where: { id: jobId }, select: { status: true, startedAt: true } });
    if (!current || new Set<MonitoringJobStatus>([MonitoringJobStatus.COMPLETED, MonitoringJobStatus.FAILED, MonitoringJobStatus.CANCELLED, MonitoringJobStatus.SKIPPED, MonitoringJobStatus.MISSED]).has(current.status)) return;
    const startedAt = current.startedAt?.getTime();
    await this.prisma.monitoringJob.update({ where: { id: jobId }, data: { status: MonitoringJobStatus.FAILED, finishedAt: new Date(), durationMs: startedAt ? Math.max(0, Date.now() - startedAt) : null, attemptCount: queueJob.attemptsMade, workerId: this.workerId(), errorCode: "WORKER_JOB_FAILED", errorSummary: cause.name === "UnrecoverableError" ? "The worker marked this job as unrecoverable." : "The queue exhausted its attempts before the monitoring job completed." } });
  }

  private queue<T>(name: string, connection: ReturnType<WorkerRuntime["redisConnection"]>, defaultJobOptions: Record<string, unknown>): Queue<T> {
    const queue = new Queue<T>(name, { connection, defaultJobOptions });
    this.queues.push(queue);
    return queue;
  }

  private workerId(): string { return `${this.config.get<string>("WORKER_ID")?.trim() || process.env.HOSTNAME || "worker"}:${process.pid}`.slice(0, 120); }

  private heartbeatKey(): string { return `sitesentinel:worker:heartbeat:${encodeURIComponent(this.workerId())}`; }

  private async startHeartbeat(): Promise<void> {
    const redis = new Redis(this.config.getOrThrow<string>("REDIS_URL"), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 3000, connectionName: `sitesentinel-heartbeat-${process.pid}` });
    redis.on("error", (error: Error) => this.logger.warn(JSON.stringify({ event: "worker_heartbeat_redis_error", workerId: this.workerId(), error: error.name })));
    await redis.connect();
    this.heartbeatRedis = redis;
    const writeHeartbeat = async () => {
      if (this.shutdownRequested || !this.heartbeatRedis) return;
      const heartbeat = JSON.stringify({ workerId: this.workerId(), heartbeatAt: new Date().toISOString(), queues: [VISUAL_CAPTURE_QUEUE, VISUAL_COMPARISON_QUEUE, VISUAL_COMPARISON_EVENT_QUEUE, UPTIME_CHECK_QUEUE, DOMAIN_MONITORING_QUEUE, CERTIFICATE_MONITORING_QUEUE, NOTIFICATION_DELIVERY_QUEUE, STORAGE_CLEANUP_QUEUE, MONITORING_HISTORY_CLEANUP_QUEUE] });
      try { await this.heartbeatRedis.set(this.heartbeatKey(), heartbeat, "EX", 35); }
      catch (error) { this.logger.warn(JSON.stringify({ event: "worker_heartbeat_failed", workerId: this.workerId(), error: error instanceof Error ? error.name : "unknown" })); }
    };
    await writeHeartbeat();
    this.heartbeatTimer = setInterval(() => { void writeHeartbeat(); }, 10_000);
    this.heartbeatTimer.unref?.();
  }

  private redisConnection(value: string) {
    const url = new URL(value);
    if (url.protocol !== "redis:" && url.protocol !== "rediss:") throw new Error("REDIS_URL must use redis:// or rediss://.");
    const database = url.pathname.replace(/^\//, "");
    return { host: url.hostname, port: Number(url.port || 6379), ...(url.username ? { username: decodeURIComponent(url.username) } : {}), ...(url.password ? { password: decodeURIComponent(url.password) } : {}), ...(database ? { db: Number(database) } : {}), ...(url.protocol === "rediss:" ? { tls: {} } : {}), maxRetriesPerRequest: null, enableReadyCheck: true };
  }
}

function envInteger(config: ConfigService, name: string, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(config.get<string>(name, String(fallback)));
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  return parsed;
}

function notificationValues(timeline: { visualComparison: { result: string; changePercentage: number | null; changedPixels: bigint | null } | null; uptimeCheck: { status: string; httpStatusCode: number | null; responseTimeMs: number | null; errorCode: string | null; keywordMatched: boolean | null; failureMessage: string | null } | null; domainCheck: { domain: string; expiresAt: Date | null; checkedAt: Date; lookupSource: string } | null; certificateCheck: { hostname: string; status: string; notAfter: Date | null; daysRemaining: number | null; verified: boolean; verificationError: string | null } | null } | null | undefined): Record<string, string | number | boolean | null> {
  if (!timeline) return {};
  const values: Record<string, string | number | boolean | null> = {};
  if (timeline.visualComparison) {
    values.comparisonResult = timeline.visualComparison.result;
    values.differencePercentage = timeline.visualComparison.changePercentage;
    values.changedPixels = timeline.visualComparison.changedPixels?.toString() ?? null;
  }
  if (timeline.uptimeCheck) {
    values.checkStatus = timeline.uptimeCheck.status;
    values.httpStatusCode = timeline.uptimeCheck.httpStatusCode;
    values.responseTimeMs = timeline.uptimeCheck.responseTimeMs;
    values.errorCode = timeline.uptimeCheck.errorCode;
    values.keywordMatched = timeline.uptimeCheck.keywordMatched;
    if (timeline.uptimeCheck.failureMessage) values.failure = timeline.uptimeCheck.failureMessage.slice(0, 300);
  }
  if (timeline.domainCheck) {
    values.domain = timeline.domainCheck.domain;
    values.expirationDate = timeline.domainCheck.expiresAt?.toISOString() ?? null;
    values.remainingDays = timeline.domainCheck.expiresAt ? Math.ceil((timeline.domainCheck.expiresAt.getTime() - Date.now()) / 86_400_000) : null;
    values.lookupSource = timeline.domainCheck.lookupSource;
  }
  if (timeline.certificateCheck) {
    values.hostname = timeline.certificateCheck.hostname;
    values.certificateStatus = timeline.certificateCheck.status;
    values.expirationDate = timeline.certificateCheck.notAfter?.toISOString() ?? null;
    values.remainingDays = timeline.certificateCheck.daysRemaining;
    values.verified = timeline.certificateCheck.verified;
    if (timeline.certificateCheck.verificationError) values.verificationError = timeline.certificateCheck.verificationError.slice(0, 300);
  }
  return values;
}

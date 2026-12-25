import type { ConfigService } from "@nestjs/config";
import { MonitoringJobStatus, PrismaService } from "@sitesentinel/database";
import type { Job } from "bullmq";
import { WorkerRuntime } from "../src/worker.runtime";
import type { RuntimeMonitoringPayload } from "../src/monitoring-scheduler";
import { WebsiteConcurrencyGate } from "../src/website-concurrency-gate";
import { MonitoringScheduler } from "../src/monitoring-scheduler";
import { ScheduledMonitoringDispatcher } from "../src/scheduled-monitoring-dispatcher";
import { BackgroundJobProcessor } from "../src/background-job-processor";
import { VisualCaptureProcessor } from "../src/visual-capture.processor";
import { VisualComparisonProcessor } from "../src/visual-comparison.processor";
import { VisualComparisonQueueClient } from "../src/visual-comparison-queue.client";
import { UptimeCheckProcessor } from "../src/uptime-check.processor";
import { DomainCheckProcessor } from "../src/domain-check.processor";
import { CertificateCheckProcessor } from "../src/certificate-check.processor";

const mockRedisInstances: Array<{ on: jest.Mock; connect: jest.Mock; set: jest.Mock; del: jest.Mock; quit: jest.Mock; disconnect: jest.Mock }> = [];
jest.mock("ioredis", () => ({ __esModule: true, default: jest.fn().mockImplementation(() => {
  const client = { on: jest.fn().mockReturnThis(), connect: jest.fn().mockResolvedValue(undefined), set: jest.fn().mockResolvedValue("OK"), del: jest.fn().mockResolvedValue(1), quit: jest.fn().mockResolvedValue("OK"), disconnect: jest.fn() };
  mockRedisInstances.push(client);
  return client;
}) }));

describe("WorkerRuntime terminal recovery", () => {
  it("publishes an expiring worker heartbeat and removes it on shutdown", async () => {
    mockRedisInstances.length = 0;
    const runtime = createRuntime({} as PrismaService);
    const internal = runtime as unknown as { startHeartbeat: () => Promise<void> };
    await internal.startHeartbeat();
    const redis = mockRedisInstances[0]!;
    expect(redis.set).toHaveBeenCalledWith(expect.stringMatching(/^sitesentinel:worker:heartbeat:/), expect.stringContaining('"heartbeatAt"'), "EX", 35);
    await runtime.onApplicationShutdown();
    expect(redis.del).toHaveBeenCalledWith(expect.stringMatching(/^sitesentinel:worker:heartbeat:/));
    expect(redis.quit).toHaveBeenCalled();
  });

  it("records BullMQ's final retry failure when a stalled monitoring job never completed its processor", async () => {
    const startedAt = new Date("2026-01-01T00:00:00.000Z");
    const prisma = {
      monitoringJob: { findUnique: jest.fn().mockResolvedValue({ status: MonitoringJobStatus.RUNNING, startedAt }), update: jest.fn().mockResolvedValue({}) },
      monitoringSchedule: { findUnique: jest.fn() },
    };
    const runtime = createRuntime(prisma as unknown as PrismaService);
    const queueJob = { data: { monitoringJobId: "job-id" }, attemptsMade: 3, opts: { attempts: 3 }, timestamp: startedAt.getTime() } as Job<RuntimeMonitoringPayload>;
    const call = (runtime as unknown as { recordTerminalMonitoringFailure: (queueName: string, job: Job<RuntimeMonitoringPayload>, error: Error) => Promise<void> }).recordTerminalMonitoringFailure.bind(runtime);

    await call("uptime-check", queueJob, Object.assign(new Error("job stalled"), { name: "Error" }));

    expect(prisma.monitoringJob.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "job-id" }, data: expect.objectContaining({ status: MonitoringJobStatus.FAILED, errorCode: "WORKER_JOB_FAILED", attemptCount: 3, workerId: expect.any(String) }) }));
  });
});

describe("WorkerRuntime visual comparison queue", () => {
  it("returns the comparison processor result to BullMQ", async () => {
    const result = { comparisonId: "comparison-1", result: "NO_BASELINE" };
    const processor = { process: jest.fn().mockResolvedValue(result) };
    const runtime = createRuntime({} as PrismaService, processor as unknown as VisualComparisonProcessor);
    const job = { data: { monitoringJobId: "monitoring-job-1" } } as Job;
    const handle = (runtime as unknown as { processVisualComparison: (value: Job) => Promise<unknown> }).processVisualComparison.bind(runtime);

    await expect(handle(job)).resolves.toBe(result);
    expect(processor.process).toHaveBeenCalledWith(job);
  });
});

describe("WorkerRuntime notification outbox", () => {
  it("creates channel deliveries once and marks the durable outbox event processed", async () => {
    const event = {
      id: "outbox-1", workspaceId: "workspace-1", incidentId: "incident-1", type: "INCIDENT_CREATED", dedupeKey: "incident-created:uptime-failed:check-1", processedAt: null,
      incident: { id: "incident-1", type: "WEBSITE_DOWN", severity: "CRITICAL", title: "Website availability check failed", details: "HTTP check failed", detectedAt: new Date("2026-12-23T12:00:00.000Z"), website: { id: "website-1", name: "Authorized site", rootUrl: "https://example.com/" }, websitePage: { id: "page-1", name: "Home", url: "https://example.com/" } },
    };
    const deliveries: Array<{ id: string; outboxEventId: string; notificationChannelId: string; status: string; payload: any }> = [];
    const prisma: any = {
      $transaction: jest.fn(async (callback: (tx: any) => Promise<unknown>) => callback({
        $executeRaw: jest.fn().mockResolvedValue(1),
        notificationOutboxEvent: {
          findUnique: jest.fn(async () => ({ ...event })),
          update: jest.fn(async ({ data }: any) => { Object.assign(event, data, { processedAt: data.processedAt }); return event; }),
        },
        incidentTimelineEvent: { findUnique: jest.fn().mockResolvedValue({ createdAt: new Date("2026-12-23T12:00:00.000Z"), summary: "The website did not respond.", visualComparison: null, uptimeCheck: { status: "FAILURE", httpStatusCode: 503, responseTimeMs: 400, errorCode: null, keywordMatched: null, failureMessage: "HTTP 503" }, domainCheck: null, certificateCheck: null }) },
        notificationChannel: { findMany: jest.fn().mockResolvedValue([{ id: "channel-1", cooldownSeconds: 300, eventPreferences: ["WEBSITE_OFFLINE"], websites: [{ isUserDefault: false, eventPreferencesOverride: [], cooldownSecondsOverride: null, notifyRecoveryOverride: null }] }, { id: "channel-2", cooldownSeconds: 300, eventPreferences: ["WEBSITE_OFFLINE"], websites: [{ isUserDefault: false, eventPreferencesOverride: [], cooldownSecondsOverride: null, notifyRecoveryOverride: null }] }]) },
        notificationDelivery: {
          findFirst: jest.fn().mockResolvedValue(null),
          createMany: jest.fn(async ({ data }: any) => { for (const row of data) if (!deliveries.some((item) => item.outboxEventId === row.outboxEventId && row.notificationChannelId === item.notificationChannelId)) deliveries.push({ id: `delivery-${deliveries.length + 1}`, outboxEventId: row.outboxEventId, notificationChannelId: row.notificationChannelId, status: row.status, payload: row.payload }); return { count: data.length }; }),
          findMany: jest.fn(async () => deliveries.filter((row) => row.outboxEventId === event.id && row.status === "PENDING").map((row) => ({ id: row.id, manualRetryCount: 0 }))),
        },
      })),
    };
    const runtime = createRuntime(prisma as PrismaService);
    const queue = { add: jest.fn().mockResolvedValue({}) };
    const process = (runtime as unknown as { processNotificationJob: (job: Job<{ outboxEventId: string }>, queue: unknown) => Promise<void> }).processNotificationJob.bind(runtime);
    const job = { data: { outboxEventId: event.id } } as Job<{ outboxEventId: string }>;

    await process(job, queue);
    await process(job, queue);

    expect(event.processedAt).toBeInstanceOf(Date);
    expect(deliveries).toHaveLength(2);
    expect(deliveries[0]?.payload).toMatchObject({ eventType: "WEBSITE_OFFLINE", affectedUrl: "https://example.com/", values: { httpStatusCode: 503, responseTimeMs: 400 } });
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenCalledWith("deliver-notification", expect.objectContaining({ deliveryId: "delivery-1", retryGeneration: 0 }), { jobId: "notification-delivery-1-r0" });
  });

  it("records cooldown suppression instead of queueing a repeated notification", async () => {
    const event = {
      id: "outbox-cooldown", workspaceId: "workspace-1", incidentId: "incident-1", type: "INCIDENT_CREATED", dedupeKey: "incident-created:uptime-failed:check-2", processedAt: null,
      incident: { id: "incident-1", type: "WEBSITE_DOWN", severity: "CRITICAL", title: "Website availability check failed", details: null, detectedAt: new Date(), website: { id: "website-1", name: "Authorized site", rootUrl: "https://example.com/" }, websitePage: null },
    };
    const createdRows: any[] = [];
    const prisma: any = {
      $transaction: jest.fn(async (callback: (tx: any) => Promise<unknown>) => callback({
        $executeRaw: jest.fn().mockResolvedValue(1),
        notificationOutboxEvent: { findUnique: jest.fn().mockResolvedValue(event), update: jest.fn().mockResolvedValue({}) },
        incidentTimelineEvent: { findUnique: jest.fn().mockResolvedValue(null) },
        notificationChannel: { findMany: jest.fn().mockResolvedValue([{ id: "channel-1", cooldownSeconds: 300, eventPreferences: ["WEBSITE_OFFLINE"], websites: [{ isUserDefault: false, eventPreferencesOverride: [], cooldownSecondsOverride: null, notifyRecoveryOverride: null }] }]) },
        notificationDelivery: {
          findFirst: jest.fn().mockResolvedValue({ id: "recent-delivery" }),
          createMany: jest.fn(async ({ data }: any) => { createdRows.push(...data); return { count: data.length }; }),
          findMany: jest.fn().mockResolvedValue([]),
        },
      })),
    };
    const runtime = createRuntime(prisma as PrismaService);
    const queue = { add: jest.fn() };
    const process = (runtime as unknown as { processNotificationJob: (job: Job<{ outboxEventId: string }>, queue: unknown) => Promise<void> }).processNotificationJob.bind(runtime);

    await process({ data: { outboxEventId: event.id } } as Job<{ outboxEventId: string }>, queue);

    expect(createdRows[0]).toMatchObject({ status: "SKIPPED", errorCode: "COOLDOWN_SUPPRESSED", eventType: "WEBSITE_OFFLINE" });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("uses per-website default event and cooldown preferences for newly assigned channels", async () => {
    const event = notificationOutboxFixture("INCIDENT_CREATED", "WEBSITE_DOWN");
    const createdRows: any[] = [];
    const deliveryFindFirst = jest.fn().mockResolvedValue(null);
    const prisma: any = {
      $transaction: jest.fn(async (callback: (tx: any) => Promise<unknown>) => callback({
        $executeRaw: jest.fn().mockResolvedValue(1),
        notificationOutboxEvent: { findUnique: jest.fn().mockResolvedValue(event), update: jest.fn().mockResolvedValue({}) },
        incidentTimelineEvent: { findUnique: jest.fn().mockResolvedValue(null) },
        notificationChannel: { findMany: jest.fn().mockResolvedValue([{ id: "channel-default", cooldownSeconds: 300, eventPreferences: [], websites: [{ isUserDefault: true, eventPreferencesOverride: ["WEBSITE_OFFLINE"], cooldownSecondsOverride: 0, notifyRecoveryOverride: true }] }]) },
        notificationDelivery: {
          findFirst: deliveryFindFirst,
          createMany: jest.fn(async ({ data }: any) => { createdRows.push(...data); return { count: data.length }; }),
          findMany: jest.fn().mockResolvedValue([{ id: "delivery-default", manualRetryCount: 0 }]),
        },
      })),
    };
    const runtime = createRuntime(prisma as PrismaService);
    const queue = { add: jest.fn().mockResolvedValue({}) };
    const process = (runtime as unknown as { processNotificationJob: (job: Job<{ outboxEventId: string }>, queue: unknown) => Promise<void> }).processNotificationJob.bind(runtime);

    await process({ data: { outboxEventId: event.id } } as Job<{ outboxEventId: string }>, queue);

    expect(createdRows).toHaveLength(1);
    expect(createdRows[0]).toMatchObject({ status: "PENDING", eventType: "WEBSITE_OFFLINE", notificationChannelId: "channel-default" });
    expect(deliveryFindFirst).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith("deliver-notification", expect.objectContaining({ deliveryId: "delivery-default" }), expect.any(Object));
  });

  it("suppresses recovery delivery when the saved default says not to notify on recovery", async () => {
    const event = notificationOutboxFixture("INCIDENT_RECOVERED", "WEBSITE_DOWN");
    event.type = "INCIDENT_RECOVERED";
    const createMany = jest.fn();
    const prisma: any = {
      $transaction: jest.fn(async (callback: (tx: any) => Promise<unknown>) => callback({
        $executeRaw: jest.fn().mockResolvedValue(1),
        notificationOutboxEvent: { findUnique: jest.fn().mockResolvedValue(event), update: jest.fn().mockResolvedValue({}) },
        incidentTimelineEvent: { findUnique: jest.fn().mockResolvedValue(null) },
        notificationChannel: { findMany: jest.fn().mockResolvedValue([{ id: "channel-default", cooldownSeconds: 30, eventPreferences: ["WEBSITE_RECOVERED"], websites: [{ isUserDefault: true, eventPreferencesOverride: ["WEBSITE_RECOVERED"], cooldownSecondsOverride: 30, notifyRecoveryOverride: false }] }]) },
        notificationDelivery: { findFirst: jest.fn(), createMany, findMany: jest.fn().mockResolvedValue([]) },
      })),
    };
    const runtime = createRuntime(prisma as PrismaService);
    const queue = { add: jest.fn() };
    const process = (runtime as unknown as { processNotificationJob: (job: Job<{ outboxEventId: string }>, queue: unknown) => Promise<void> }).processNotificationJob.bind(runtime);

    await process({ data: { outboxEventId: event.id } } as Job<{ outboxEventId: string }>, queue);

    expect(createMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });
});

function createRuntime(prisma: PrismaService, visualComparisonProcessor = {} as VisualComparisonProcessor): WorkerRuntime {
  const config = { get: jest.fn().mockImplementation((key: string, fallback?: string) => key === "WORKER_ID" ? "phase12-worker-test" : fallback), getOrThrow: jest.fn().mockReturnValue("redis://127.0.0.1:6379/0") } as unknown as ConfigService;
  return new WorkerRuntime(config, prisma, {} as VisualCaptureProcessor, visualComparisonProcessor, { close: jest.fn().mockResolvedValue(undefined) } as unknown as VisualComparisonQueueClient, {} as UptimeCheckProcessor, {} as DomainCheckProcessor, {} as CertificateCheckProcessor, {} as MonitoringScheduler, {} as ScheduledMonitoringDispatcher, {} as WebsiteConcurrencyGate, {} as BackgroundJobProcessor);
}

function notificationOutboxFixture(type: string, incidentType: string) {
  return {
    id: `outbox-${type.toLowerCase()}`, workspaceId: "workspace-1", incidentId: "incident-1", type, dedupeKey: `${type.toLowerCase()}:check-1`, processedAt: null,
    incident: { id: "incident-1", type: incidentType, severity: "CRITICAL", title: "Website availability check failed", details: null, detectedAt: new Date(), website: { id: "website-1", name: "Authorized site", rootUrl: "https://example.com/" }, websitePage: null },
  };
}

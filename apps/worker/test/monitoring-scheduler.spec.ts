import { WebsiteStatus, PrismaService } from "@sitesentinel/database";
import { MonitoringScheduler, cronPattern, type ScheduledMonitoringQueues } from "../src/monitoring-scheduler";

describe("MonitoringScheduler", () => {
  it("reconciles one persistent schedule per page check, viewport and website domain/certificate check", async () => {
    const prisma = makePrisma([activeWebsite()]);
    const queues = makeQueues();
    const scheduler = new MonitoringScheduler(prisma.value);

    await scheduler.reconcile(queues.value);

    expect(prisma.monitoringSchedule.create).toHaveBeenCalledTimes(5);
    expect(queues.visual.upsertJobScheduler).toHaveBeenCalledWith(expect.stringMatching(/^sitesentinel:v1:visual:/), { pattern: "0 * * * *", tz: "Asia/Karachi" }, expect.objectContaining({ name: "scheduled-monitoring-check", data: expect.objectContaining({ scheduleId: "schedule-1" }) }));
    expect(queues.uptime.upsertJobScheduler).toHaveBeenCalledWith(expect.stringMatching(/^sitesentinel:v1:uptime:/), { pattern: "*/5 * * * *", tz: "Asia/Karachi" }, expect.any(Object));
    expect(queues.uptime.upsertJobScheduler).toHaveBeenCalledWith(expect.stringMatching(/^sitesentinel:v1:keyword:/), { pattern: "*/10 * * * *", tz: "Asia/Karachi" }, expect.any(Object));
    expect(queues.domain.upsertJobScheduler).toHaveBeenCalledWith(expect.stringMatching(/^sitesentinel:v1:domain:/), { pattern: "0 0 * * *", tz: "Asia/Karachi" }, expect.any(Object));
    expect(queues.certificate.upsertJobScheduler).toHaveBeenCalledTimes(1);
  });

  it("removes persisted Redis schedules when monitoring is paused", async () => {
    const prisma = makePrisma([]);
    prisma.monitoringSchedule.findMany.mockResolvedValue([{ id: "stale-id", scheduleKey: "sitesentinel:v1:uptime:paused-page", queueName: "uptime-check", enabled: true }]);
    const queues = makeQueues();
    const scheduler = new MonitoringScheduler(prisma.value);

    await scheduler.reconcile(queues.value);

    expect(queues.uptime.removeJobScheduler).toHaveBeenCalledWith("sitesentinel:v1:uptime:paused-page");
    expect(prisma.monitoringSchedule.update).toHaveBeenCalledWith({ where: { id: "stale-id" }, data: { enabled: false, generation: { increment: 1 }, nextRunAt: null } });
  });

  it("starts a new schedule generation when paused monitoring is resumed", async () => {
    const prisma = makePrisma([activeWebsite()]);
    prisma.monitoringSchedule.findUnique.mockResolvedValue({ id: "schedule-existing", configurationHash: "old-hash", enabled: false, generation: 4 });
    prisma.monitoringSchedule.update.mockImplementation(({ data }: any) => Promise.resolve({ id: "schedule-existing", generation: data.generation, ...data }));
    const queues = makeQueues();
    const scheduler = new MonitoringScheduler(prisma.value);

    await scheduler.reconcile(queues.value);

    expect(queues.visual.upsertJobScheduler).toHaveBeenCalledWith(expect.any(String), expect.any(Object), expect.objectContaining({ data: expect.objectContaining({ generation: 5 }) }));
  });

  it.each([[1, "*/1 * * * *"], [5, "*/5 * * * *"], [60, "0 * * * *"], [180, "0 */3 * * *"], [1440, "0 0 * * *"]])("maps %i minutes to a supported recurring scheduler pattern", (minutes, expected) => {
    expect(cronPattern(minutes)).toBe(expected);
  });
});

function makeQueues() {
  const makeQueue = () => ({ getJobScheduler: jest.fn().mockResolvedValue(null), upsertJobScheduler: jest.fn().mockResolvedValue({ opts: { prevMillis: Date.now() + 60_000 } }), getJobSchedulers: jest.fn().mockResolvedValue([]), removeJobScheduler: jest.fn().mockResolvedValue(true) });
  const visual = makeQueue(); const uptime = makeQueue(); const domain = makeQueue(); const certificate = makeQueue();
  return { visual, uptime, domain, certificate, value: { visual, uptime, domain, certificate } as unknown as ScheduledMonitoringQueues };
}

function makePrisma(websites: unknown[]) {
  const db: any = {
    website: { findMany: jest.fn().mockResolvedValue(websites) },
    monitoringSchedule: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: "schedule-1", ...data })),
      update: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  return { ...db, value: db as PrismaService };
}

function activeWebsite() {
  return {
    id: "website-1", workspaceId: "workspace-1", status: WebsiteStatus.ACTIVE, authorizationRecord: "written authorization", authorizationAcknowledgedAt: new Date("2026-01-01T00:00:00Z"),
    monitoringTimezone: "Asia/Karachi", domainMonitoringEnabled: true, domainIntervalMinutes: 1440, certificateMonitoringEnabled: true, certificateIntervalMinutes: 720, normalizedHost: "example.test", rootUrl: "https://example.test/", updatedAt: new Date("2026-01-01T00:00:00Z"),
    pages: [{ id: "page-1", url: "https://example.test/", enabled: true, ignoreRegions: [], monitorConfig: {
      updatedAt: new Date("2026-01-01T00:00:00.000Z"), visualEnabled: true, visualIntervalMinutes: 60, uptimeEnabled: true, uptimeIntervalMinutes: 5, keywordEnabled: true, keywordIntervalMinutes: 10,
      fullPage: true, waitUntil: "load", timeoutMs: 30000, readinessSelector: null, pixelThreshold: 0.1, diffThreshold: 0.005, captureConfigHash: "hash",
      uptimeTimeoutMs: 5000, expectedStatusCodes: [200], maxRedirects: 3, maxResponseBytes: 65536, keywordCaseSensitive: false, keywordMatchMode: "ALL", requiredKeywords: ["ready"],
      consentBannerSelectors: [], viewports: [{ viewport: { id: "viewport-1", key: "desktop", name: "Desktop", width: 1280, height: 800, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isBuiltIn: true } }],
    } }],
  };
}

import { MonitoringJobStatus, MonitoringJobType, MonitoringScheduleType, PrismaService } from "@sitesentinel/database";
import type { Job, Queue } from "bullmq";
import { ScheduledMonitoringDispatcher } from "../src/scheduled-monitoring-dispatcher";
import type { RuntimeMonitoringPayload } from "../src/monitoring-scheduler";
import { WebsiteConcurrencyGate } from "../src/website-concurrency-gate";

const websiteId = "20000000-0000-4000-8000-000000000001";
const scheduleId = "30000000-0000-4000-8000-000000000001";
const runAt = new Date("2026-01-01T00:00:00.000Z");

describe("ScheduledMonitoringDispatcher", () => {
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(runAt); });
  afterEach(() => { jest.useRealTimers(); });

  it("uses a deterministic database key and executes a scheduled page check only once", async () => {
    const db = makePrisma();
    const gate = { run: jest.fn(async (_websiteId: string, operation: () => Promise<void>) => operation()) };
    const dispatcher = new ScheduledMonitoringDispatcher(db.value, gate as unknown as WebsiteConcurrencyGate);
    const queue = { getJobScheduler: jest.fn().mockResolvedValue({ next: runAt.getTime() + 300_000 }) } as unknown as Queue<RuntimeMonitoringPayload>;
    const processor = jest.fn(async () => { db.state.job.status = MonitoringJobStatus.COMPLETED; });
    const queueJob = makeQueueJob();

    await dispatcher.run(queueJob, queue, processor);
    await dispatcher.run(queueJob, queue, processor);

    expect(db.monitoringJob.create).toHaveBeenCalledTimes(1);
    expect(db.monitoringJob.create.mock.calls[0]?.[0].data).toMatchObject({ status: MonitoringJobStatus.PENDING, type: MonitoringJobType.UPTIME, dedupeKey: `sitesentinel:v1:uptime:page-1:${runAt.getTime()}`, scheduledFor: runAt });
    expect(processor).toHaveBeenCalledTimes(1);
    expect(gate.run).toHaveBeenCalledWith(websiteId, expect.any(Function));
  });

  it("records paused and overdue scheduled checks without starting network work", async () => {
    const paused = makePrisma();
    paused.state.schedule.website.status = "PAUSED";
    const dispatcher = new ScheduledMonitoringDispatcher(paused.value, { run: async (_id: string, operation: () => Promise<void>) => operation() } as unknown as WebsiteConcurrencyGate);
    const processor = jest.fn();
    await dispatcher.run(makeQueueJob(), { getJobScheduler: jest.fn().mockResolvedValue({ next: null }) } as unknown as Queue<RuntimeMonitoringPayload>, processor);
    expect(paused.monitoringJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: MonitoringJobStatus.SKIPPED, errorCode: "MONITORING_PAUSED" }) }));
    expect(processor).not.toHaveBeenCalled();

    const missed = makePrisma();
    const lateJob = makeQueueJob(new Date(runAt.getTime() - 20 * 60_000));
    const missedDispatcher = new ScheduledMonitoringDispatcher(missed.value, { run: async (_id: string, operation: () => Promise<void>) => operation() } as unknown as WebsiteConcurrencyGate);
    await missedDispatcher.run(lateJob, { getJobScheduler: jest.fn().mockResolvedValue({ next: null }) } as unknown as Queue<RuntimeMonitoringPayload>, processor);
    expect(missed.monitoringJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: MonitoringJobStatus.MISSED, errorCode: "SCHEDULE_MISSED" }) }));
    expect(processor).not.toHaveBeenCalled();
  });

  it("skips delayed Redis jobs from an older schedule generation after a settings change", async () => {
    const db = makePrisma();
    db.state.schedule.generation = 2;
    db.state.schedule.configurationHash = "current-hash";
    const dispatcher = new ScheduledMonitoringDispatcher(db.value, { run: async (_id: string, operation: () => Promise<void>) => operation() } as unknown as WebsiteConcurrencyGate);
    const processor = jest.fn();
    const stale = makeQueueJob(runAt, { configurationHash: "old-hash", generation: 1 });

    await dispatcher.run(stale, { getJobScheduler: jest.fn().mockResolvedValue({ next: null }) } as unknown as Queue<RuntimeMonitoringPayload>, processor);

    expect(db.monitoringJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: MonitoringJobStatus.SKIPPED, errorCode: "STALE_SCHEDULE_CONFIGURATION" }) }));
    expect(processor).not.toHaveBeenCalled();
  });

  it("records maintenance misses for domain checks without running the registry lookup", async () => {
    const db = makePrisma();
    db.state.schedule.type = MonitoringScheduleType.DOMAIN;
    db.state.schedule.websitePageId = null;
    db.state.schedule.websitePage = null;
    db.state.schedule.website.domainMonitoringEnabled = true;
    db.maintenanceWindow.findFirst.mockResolvedValue({ id: "maintenance-id" });
    const dispatcher = new ScheduledMonitoringDispatcher(db.value, { run: async (_id: string, operation: () => Promise<void>) => operation() } as unknown as WebsiteConcurrencyGate);
    const processor = jest.fn();

    await dispatcher.run(makeQueueJob(), { getJobScheduler: jest.fn().mockResolvedValue({ next: null }) } as unknown as Queue<RuntimeMonitoringPayload>, processor);

    expect(db.monitoringJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: MonitoringJobStatus.SKIPPED, errorCode: "MAINTENANCE_WINDOW" }) }));
    expect(processor).not.toHaveBeenCalled();
  });

  it("ignores a queue event after its website schedule was deleted", async () => {
    const db = makePrisma();
    db.monitoringSchedule.findUnique.mockResolvedValue(null);
    const dispatcher = new ScheduledMonitoringDispatcher(db.value, { run: async (_id: string, operation: () => Promise<void>) => operation() } as unknown as WebsiteConcurrencyGate);
    const processor = jest.fn();

    await dispatcher.run(makeQueueJob(), { getJobScheduler: jest.fn().mockResolvedValue({ next: null }) } as unknown as Queue<RuntimeMonitoringPayload>, processor);

    expect(db.monitoringJob.create).not.toHaveBeenCalled();
    expect(processor).not.toHaveBeenCalled();
  });
});

function makePrisma() {
  const state: any = {
    schedule: {
      id: scheduleId, scheduleKey: "sitesentinel:v1:uptime:page-1", queueName: "uptime-check", workspaceId: "workspace-1", websiteId,
      websitePageId: "page-1", viewportId: null, intervalMinutes: 5, enabled: true, captureConfig: { version: 1 }, type: MonitoringScheduleType.UPTIME,
      generation: 1, configurationHash: "config-hash",
      website: { id: websiteId, createdById: "creator-1", status: "ACTIVE", authorizationRecord: "written authorization", authorizationAcknowledgedAt: runAt, domainMonitoringEnabled: false, certificateMonitoringEnabled: false, workspace: { memberships: [{ userId: "creator-1" }] } },
      websitePage: { enabled: true, monitorConfig: { uptimeEnabled: true, keywordEnabled: false, visualEnabled: false, viewports: [] } },
    },
    job: null,
  };
  const db: any = {
    monitoringSchedule: { findUnique: jest.fn().mockImplementation(() => Promise.resolve(state.schedule)), update: jest.fn().mockResolvedValue({}) },
    monitoringJob: {
      findUnique: jest.fn().mockImplementation(() => Promise.resolve(state.job)),
      create: jest.fn().mockImplementation(({ data }: any) => { state.job = { id: "job-1", ...data }; return Promise.resolve(state.job); }),
      update: jest.fn().mockImplementation(({ data }: any) => { Object.assign(state.job, data); return Promise.resolve(state.job); }),
    },
    maintenanceWindow: { findFirst: jest.fn().mockResolvedValue(null) },
    state,
  };
  return { ...db, value: db as PrismaService };
}

function makeQueueJob(date = runAt, payload: Pick<RuntimeMonitoringPayload, "configurationHash" | "generation"> = {}): Job<RuntimeMonitoringPayload> { return { data: { scheduleId, ...payload }, opts: { prevMillis: date.getTime(), attempts: 3 }, timestamp: date.getTime(), attemptsMade: 0, updateProgress: jest.fn() } as unknown as Job<RuntimeMonitoringPayload>; }

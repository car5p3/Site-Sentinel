import { CheckStatus, MonitoringJobStatus, MonitoringJobType, PrismaService } from "@sitesentinel/database";
import type { DomainCheckQueuePayload } from "@sitesentinel/shared-types";
import type { Job } from "bullmq";
import { DomainRegistryLookup, type DomainRegistryResult } from "@sitesentinel/monitoring";
import { DomainCheckProcessor } from "../src/domain-check.processor";
import { attachIncidentDelegates } from "./incident-mocks";

const websiteId = "40000000-0000-4000-8000-000000000001";
const workspaceId = "50000000-0000-4000-8000-000000000001";
const userId = "60000000-0000-4000-8000-000000000001";
const updatedAt = new Date("2026-01-01T00:00:00.000Z");
interface TestDomainCheck { id: string; websiteId: string; domain: string; monitoringJobId: string | null; lookupSource: string; status: CheckStatus; registrar: string | null; registeredAt: Date | null; expiresAt: Date | null; domainStatuses: string[]; errorCode: string | null; checkedAt: Date; }
interface TestReminder { websiteId: string; domain: string; expiresAt: Date; milestone: string; remindAt: Date; cancelledAt: Date | null; }

describe("DomainCheckProcessor", () => {
  let processor: DomainCheckProcessor;
  let db: ReturnType<typeof makeDatabase>;
  let registry: DomainRegistryLookup & { lookup: jest.Mock };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    db = makeDatabase();
    activeDb = db;
    registry = Object.assign(new DomainRegistryLookup({ get: jest.fn(), whois: jest.fn() }), { lookup: jest.fn() });
    processor = new DomainCheckProcessor(db.value, registry);
  });
  afterEach(() => jest.useRealTimers());

  it("stores registry results and prepares unique reminder milestones", async () => {
    registry.lookup.mockResolvedValue(result("2030-06-01T00:00:00.000Z"));
    await processor.process(queueJob("first"));
    await processor.process(queueJob("first"));

    expect(db.state.checks).toHaveLength(1);
    expect(db.state.job).toMatchObject({ status: MonitoringJobStatus.COMPLETED });
    expect(db.state.reminders.map((event) => event.milestone)).toEqual(expect.arrayContaining(["DAYS_60", "DAYS_30", "DAYS_14", "DAYS_7", "DAYS_1", "EXPIRED"]));
    expect(new Set(db.state.reminders.map((event) => `${event.expiresAt}:${event.milestone}`)).size).toBe(db.state.reminders.length);
    expect(registry.lookup).toHaveBeenCalledTimes(1);
  });

  it("uses recent shared domain results to avoid duplicate lookups across websites", async () => {
    db.state.checks.push({ id: "cached", websiteId: "other-website", domain: "example.com", monitoringJobId: "old-job", lookupSource: "RDAP", status: CheckStatus.SUCCESS, registrar: "Cached Registrar", registeredAt: null, expiresAt: new Date("2030-06-01T00:00:00.000Z"), domainStatuses: ["active"], errorCode: null, checkedAt: new Date("2025-12-31T23:00:00.000Z") });
    await processor.process(queueJob("cache-hit"));

    expect(registry.lookup).not.toHaveBeenCalled();
    expect(db.state.checks.find((check) => check.monitoringJobId === "cache-hit")).toMatchObject({ registrar: "Cached Registrar", expiresAt: new Date("2030-06-01T00:00:00.000Z") });
  });

  it("cancels stale reminders after a registry reports renewal with a changed expiry", async () => {
    registry.lookup.mockResolvedValueOnce(result("2026-04-01T00:00:00.000Z")).mockResolvedValueOnce(result("2026-07-01T00:00:00.000Z"));
    await processor.process(queueJob("initial-expiry"));
    jest.setSystemTime(new Date("2026-01-03T00:00:00.000Z"));
    await processor.process(queueJob("renewed-expiry"));

    const active = db.state.reminders.filter((event) => event.cancelledAt === null);
    const cancelled = db.state.reminders.filter((event) => event.cancelledAt !== null);
    expect(cancelled.length).toBeGreaterThan(0);
    expect(active.every((event) => event.expiresAt.toISOString() === "2026-07-01T00:00:00.000Z")).toBe(true);
  });

  it("opens a domain-expiry incident and resolves the old expiry when the registration is renewed", async () => {
    registry.lookup.mockResolvedValueOnce(result("2026-01-11T00:00:00.000Z")).mockResolvedValueOnce(result("2027-01-01T00:00:00.000Z"));
    await processor.process(queueJob("domain-near-expiry"));
    expect((db.state as any).incidents).toHaveLength(1);
    expect((db.state as any).incidents[0]).toMatchObject({ type: "DOMAIN_EXPIRING", status: "OPEN" });

    jest.setSystemTime(new Date("2026-01-03T00:00:00.000Z"));
    await processor.process(queueJob("domain-renewed"));
    expect((db.state as any).incidents[0]).toMatchObject({ status: "RESOLVED" });
  });

  it("does not count a duplicate delivery as a second domain check", async () => {
    registry.lookup.mockResolvedValue(result("2030-06-01T00:00:00.000Z"));
    const job = queueJob("duplicate");
    await processor.process(job);
    await processor.process(job);
    expect(registry.lookup).toHaveBeenCalledTimes(1);
    expect(db.state.checks.filter((check) => check.monitoringJobId === "duplicate")).toHaveLength(1);
  });

  it("cancels a refresh when website settings change while the registry request is in flight", async () => {
    registry.lookup.mockImplementation(async () => {
      db.state.currentWebsite.domainReminderDays = [30, 7];
      db.state.currentWebsite.updatedAt = new Date("2026-01-01T00:01:00.000Z");
      return result("2030-06-01T00:00:00.000Z");
    });

    await processor.process(queueJob("settings-race"));

    expect(db.state.checks).toHaveLength(0);
    expect(db.state.job).toMatchObject({ status: MonitoringJobStatus.CANCELLED, errorCode: "DOMAIN_CONFIGURATION_CHANGED" });
  });
});

function makeDatabase() {
  const initialJob = jobRecord("first");
  const state: { job: Record<string, any>; currentWebsite: Record<string, any>; checks: TestDomainCheck[]; reminders: TestReminder[]; incidents?: Array<Record<string, any>>; timeline?: Array<Record<string, any>>; outbox?: Array<Record<string, any>> } = { job: initialJob, currentWebsite: { ...initialJob.website }, checks: [], reminders: [] };
  const db: any = {
    monitoringJob: {
      findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(where.id === state.job.id ? { ...state.job, website: { ...state.job.website } } : null)),
      update: jest.fn().mockImplementation(({ data }: any) => { Object.assign(state.job, data); return Promise.resolve(state.job); }),
    },
    workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
    website: { findUnique: jest.fn().mockImplementation(() => Promise.resolve(state.currentWebsite)) },
    domainCheck: {
      findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(state.checks.find((row) => row.monitoringJobId === where.monitoringJobId_websiteId.monitoringJobId && row.websiteId === where.monitoringJobId_websiteId.websiteId) ?? null)),
      findFirst: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(state.checks.filter((row) => (!where.domain || row.domain === where.domain) && (!where.websiteId || row.websiteId === where.websiteId) && (!where.lookupSource?.in || where.lookupSource.in.includes(row.lookupSource)) && (!where.checkedAt?.gte || row.checkedAt >= where.checkedAt.gte) && (!where.status || row.status === where.status) && (!where.expiresAt || row.expiresAt !== null) && (!where.monitoringJobId?.not || row.monitoringJobId !== where.monitoringJobId.not)).sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime())[0] ?? null)),
      create: jest.fn().mockImplementation(({ data }: { data: Omit<TestDomainCheck, "id"> }) => { const row = { id: `check-${state.checks.length + 1}`, ...data }; state.checks.push(row); return Promise.resolve(row); }),
    },
    domainReminderEvent: {
      updateMany: jest.fn().mockImplementation(({ where, data }: any) => { for (const event of state.reminders) if (event.websiteId === where.websiteId && event.domain === where.domain && event.cancelledAt === null && (event.expiresAt.getTime() !== where.OR[0].expiresAt.not.getTime() || !where.OR[1].milestone.notIn.includes(event.milestone))) Object.assign(event, data); return Promise.resolve({ count: 0 }); }),
      upsert: jest.fn().mockImplementation(({ create, update }: { create: Omit<TestReminder, "cancelledAt">; update: Partial<TestReminder> }) => {
        const existing = state.reminders.find((event) => event.websiteId === create.websiteId && event.domain === create.domain && event.expiresAt.getTime() === create.expiresAt.getTime() && event.milestone === create.milestone);
        if (existing) Object.assign(existing, update);
        else state.reminders.push({ ...create, cancelledAt: null });
        return Promise.resolve(existing ?? create);
      }),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn().mockImplementation((callback: (client: unknown) => Promise<unknown>) => callback(db)),
    state,
  };
  attachIncidentDelegates(db, state);
  return { value: db as PrismaService, state };
}

function jobRecord(id: string) {
  return {
    id,
    type: MonitoringJobType.DOMAIN,
    status: MonitoringJobStatus.QUEUED,
    workspaceId,
    websiteId,
    requestedById: userId,
    maxAttempts: 3,
    captureConfig: { version: 1, domain: "example.com", rootUrl: "https://www.example.com/", configurationUpdatedAt: updatedAt.toISOString() },
    website: { id: websiteId, workspaceId, rootUrl: "https://www.example.com/", normalizedHost: "www.example.com", status: "ACTIVE", authorizationRecord: "written authorization", authorizationAcknowledgedAt: updatedAt, domainMonitoringEnabled: true, domainReminderDays: [60, 30, 14, 7, 1], manualDomainExpiresAt: null, manualDomainExpiryVerifiedAt: null, updatedAt },
  };
}

function queueJob(id: string): Job<DomainCheckQueuePayload> { dbJobId(id); return { id, data: { monitoringJobId: id }, attemptsMade: 0, opts: { attempts: 3 } } as unknown as Job<DomainCheckQueuePayload>; }
let activeDb: ReturnType<typeof makeDatabase>;
function dbJobId(id: string) {
  activeDb.state.job = jobRecord(id);
  activeDb.state.currentWebsite = { ...activeDb.state.job.website };
}

function result(expires: string): DomainRegistryResult { return { domain: "example.com", source: "RDAP", status: "SUCCESS", registrar: "Example Registrar", registeredAt: new Date("2020-01-01T00:00:00.000Z"), expiresAt: new Date(expires), domainStatuses: ["active"], errorCode: null }; }

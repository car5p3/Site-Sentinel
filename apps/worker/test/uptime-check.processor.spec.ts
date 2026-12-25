import { CheckStatus, IncidentStatus, IncidentType, MonitoringJobStatus, MonitoringJobType, PrismaService } from "@sitesentinel/database";
import type { Job } from "bullmq";
import type { UptimeCheckQueuePayload } from "@sitesentinel/shared-types";
import { UptimeHttpChecker, type UptimeHttpCheckResult } from "@sitesentinel/monitoring";
import { UptimeCheckProcessor } from "../src/uptime-check.processor";
import { attachIncidentDelegates } from "./incident-mocks";

const pageId = "30000000-0000-4000-8000-000000000001";
const websiteId = "40000000-0000-4000-8000-000000000001";
const workspaceId = "50000000-0000-4000-8000-000000000001";
const configUpdatedAt = new Date("2026-01-01T00:00:00.000Z");

describe("UptimeCheckProcessor", () => {
  let processor: UptimeCheckProcessor;
  let db: ReturnType<typeof mockDatabase>;
  let checker: UptimeHttpChecker & { check: jest.Mock };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    db = mockDatabase();
    activeDatabase = db;
    checker = Object.assign(new UptimeHttpChecker(), { check: jest.fn() });
    processor = new UptimeCheckProcessor(db.prisma, checker);
  });

  afterEach(() => { jest.useRealTimers(); });

  it("opens one outage on the third consecutive failed logical check and resolves it on recovery", async () => {
    checker.check.mockResolvedValue(failure("CONNECTION_FAILURE", "A connection to the website could not be completed."));
    for (let index = 1; index <= 3; index += 1) {
      jest.setSystemTime(new Date(`2026-01-01T00:0${index}:00.000Z`));
      await processor.process(queueJob(`failure-${index}`));
    }

    expect(db.state.checks).toHaveLength(3);
    expect(db.state.incidents).toHaveLength(1);
    expect(db.state.incidents[0]).toMatchObject({ status: IncidentStatus.OPEN, failureCount: 3, detectedAt: new Date("2026-01-01T00:01:00.000Z") });

    jest.setSystemTime(new Date("2026-01-01T00:04:00.000Z"));
    await processor.process(queueJob("failure-4"));
    expect(db.state.incidents).toHaveLength(1);
    expect(db.state.incidents[0]).toMatchObject({ status: IncidentStatus.OPEN, failureCount: 4 });

    checker.check.mockResolvedValue(success());
    jest.setSystemTime(new Date("2026-01-01T00:05:00.000Z"));
    await processor.process(queueJob("recovery"));
    expect(db.state.incidents).toHaveLength(1);
    expect(db.state.incidents[0]).toMatchObject({ status: IncidentStatus.RESOLVED, resolvedAt: new Date("2026-01-01T00:05:00.000Z") });
  });

  it("records an in-window maintenance miss without making a request or opening an outage", async () => {
    db.maintenanceWindow.findFirst.mockResolvedValue({ id: "window-1", name: "Planned deployment" });

    await processor.process(queueJob("maintenance"));

    expect(checker.check).not.toHaveBeenCalled();
    expect(db.state.checks).toHaveLength(1);
    expect(db.state.checks[0]).toMatchObject({ status: CheckStatus.MAINTENANCE, errorCode: "MAINTENANCE_WINDOW", keywordErrorCode: "MAINTENANCE_WINDOW" });
    expect(db.state.incidents).toHaveLength(0);
  });

  it("keeps keyword misses separate from HTTP availability and outage failures", async () => {
    const keywordJob = queueJob("keyword-miss");
    const snapshot = db.state.job.captureConfig as Record<string, unknown>;
    snapshot.keywordEnabled = true;
    snapshot.expectedKeywords = ["healthy"];
    checker.check.mockResolvedValue({ ...success(), keywordMatched: false, keywordErrorCode: "KEYWORDS_NOT_FOUND" });

    await processor.process(keywordJob);

    expect(db.state.checks[0]).toMatchObject({ status: CheckStatus.SUCCESS, keywordMatched: false, keywordErrorCode: "KEYWORDS_NOT_FOUND", errorCode: null });
    expect(db.state.incidents).toHaveLength(1);
    expect(db.state.incidents[0]).toMatchObject({ type: IncidentType.KEYWORD_MISSING, status: IncidentStatus.OPEN, occurrenceCount: 1 });

    const recoveryJob = queueJob("keyword-recovered");
    const recoverySnapshot = db.state.job.captureConfig as Record<string, unknown>;
    recoverySnapshot.keywordEnabled = true;
    recoverySnapshot.expectedKeywords = ["healthy"];
    checker.check.mockResolvedValue({ ...success(), keywordMatched: true });
    await processor.process(recoveryJob);
    expect(db.state.incidents[0]).toMatchObject({ status: IncidentStatus.RESOLVED });
  });

  it("keeps internal request failures separate from confirmed website outages", async () => {
    checker.check.mockResolvedValue({ ...failure("REQUEST_ERROR", "A local request failed."), errorCode: "REQUEST_ERROR" });
    for (let index = 1; index <= 4; index += 1) await processor.process(queueJob(`internal-error-${index}`));
    expect(db.state.checks).toHaveLength(4);
    expect(db.state.incidents).toHaveLength(0);
  });

  it("treats duplicate delivery as the same logical check", async () => {
    checker.check.mockResolvedValue(failure("CONNECTION_TIMEOUT", "The HTTP connection or response timed out."));
    const duplicate = queueJob("duplicate");
    await processor.process(duplicate);
    await processor.process(duplicate);

    expect(checker.check).toHaveBeenCalledTimes(1);
    expect(db.state.checks).toHaveLength(1);
    expect(db.state.incidents).toHaveLength(0);
  });

  it("rejects a manual check if the requester no longer has workspace access", async () => {
    const revokedJob = queueJob("revoked-access");
    db.state.job.requestedById = "user-1";
    db.workspaceMembership.findUnique.mockResolvedValue(null);

    await processor.process(revokedJob);

    expect(checker.check).not.toHaveBeenCalled();
    expect(db.state.checks).toHaveLength(0);
    expect(db.state.job).toMatchObject({ status: MonitoringJobStatus.FAILED, errorCode: "AUTHORIZATION_REVOKED" });
  });
});

function mockDatabase() {
  const state: { job: Record<string, unknown>; checks: Array<Record<string, unknown>>; incidents: Array<Record<string, any>>; timeline: Array<Record<string, any>>; outbox: Array<Record<string, any>> } = { job: jobRecord("first"), checks: [], incidents: [], timeline: [], outbox: [] };
  const db = {
    monitoringJob: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(where.id === state.job.id ? state.job : null)),
      update: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => { Object.assign(state.job, data); return Promise.resolve(state.job); }),
    },
    uptimeCheck: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { monitoringJobId_websitePageId: { monitoringJobId: string } } }) => Promise.resolve(state.checks.find((check) => check.monitoringJobId === where.monitoringJobId_websitePageId.monitoringJobId) ?? null)),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => { const check = { id: `check-${state.checks.length + 1}`, ...data }; state.checks.push(check); return Promise.resolve(check); }),
      findFirst: jest.fn().mockImplementation(({ where }: { where: { status?: CheckStatus; websitePageId?: string } }) => Promise.resolve(state.checks.filter((check) => (!where.websitePageId || check.websitePageId === where.websitePageId) && (!where.status || check.status === where.status)).sort((a, b) => (b.checkedAt as Date).getTime() - (a.checkedAt as Date).getTime())[0] ?? null)),
      findMany: jest.fn().mockImplementation(({ where }: { where: { websitePageId?: string; status?: { in?: CheckStatus[] }; checkedAt?: { gt?: Date } } }) => Promise.resolve(state.checks.filter((check) => (!where.websitePageId || check.websitePageId === where.websitePageId) && (!where.status?.in || where.status.in.includes(check.status as CheckStatus)) && (!where.checkedAt?.gt || (check.checkedAt as Date) > where.checkedAt.gt!)).sort((a, b) => (a.checkedAt as Date).getTime() - (b.checkedAt as Date).getTime()))),
    },
    incident: {
      findFirst: jest.fn().mockImplementation(({ where }: { where: { dedupeKey?: string; status?: { in: IncidentStatus[] } } }) => Promise.resolve(state.incidents.find((incident) => (!where.dedupeKey || incident.dedupeKey === where.dedupeKey) && (!where.status?.in || where.status.in.includes(incident.status as IncidentStatus))) ?? null)),
      findMany: jest.fn().mockImplementation(({ where }: { where: { dedupeKey?: { startsWith: string }; status?: { in: IncidentStatus[] } } }) => Promise.resolve(state.incidents.filter((incident) => (!where.dedupeKey || incident.dedupeKey.startsWith(where.dedupeKey.startsWith)) && (!where.status?.in || where.status.in.includes(incident.status as IncidentStatus))).map((incident) => ({ dedupeKey: incident.dedupeKey })))),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, any> }) => { const incident = { id: `incident-${state.incidents.length + 1}`, ...data }; state.incidents.push(incident); return Promise.resolve(incident); }),
      update: jest.fn().mockImplementation(({ where, data }: { where: { id: string }; data: Record<string, any> }) => { const incident = state.incidents.find((item) => item.id === where.id)!; for (const [key, value] of Object.entries(data)) incident[key] = value && typeof value === "object" && "increment" in value ? (incident[key] ?? 0) + Number((value as { increment: number }).increment) : value; return Promise.resolve(incident); }),
    },
    incidentTimelineEvent: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { eventKey: string } }) => Promise.resolve(state.timeline.find((event) => event.eventKey === where.eventKey) ?? null)),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, any> }) => { const event = { id: `timeline-${state.timeline.length + 1}`, ...data }; state.timeline.push(event); return Promise.resolve(event); }),
    },
    notificationOutboxEvent: { createMany: jest.fn().mockImplementation(({ data }: { data: Array<Record<string, any>> }) => { for (const event of data) if (!state.outbox.some((row) => row.dedupeKey === event.dedupeKey)) state.outbox.push(event); return Promise.resolve({ count: data.length }); }) },
    maintenanceWindow: { findFirst: jest.fn().mockResolvedValue(null) },
    workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn().mockImplementation((callback: (transaction: unknown) => Promise<unknown>) => callback(db)),
    state,
  };
  attachIncidentDelegates(db, state);
  return { ...db, prisma: db as unknown as PrismaService, state };
}

function jobRecord(id: string) {
  return {
    id,
    type: MonitoringJobType.UPTIME,
    status: MonitoringJobStatus.QUEUED,
    workspaceId,
    websiteId,
    websitePageId: pageId,
    requestedById: null,
    maxAttempts: 3,
    captureConfig: {
      version: 1,
      pageUrl: "https://example.com/health",
      authorizedRootUrl: "https://example.com",
      configurationUpdatedAt: configUpdatedAt.toISOString(),
      uptimeEnabled: true,
      expectedStatusCodes: [200],
      timeoutMs: 1000,
      maxRedirects: 3,
      maxResponseBytes: 65536,
      keywordEnabled: false,
      expectedKeywords: [],
      keywordCaseSensitive: false,
      keywordMatchMode: "ALL",
    },
    websitePage: {
      id: pageId,
      websiteId,
      url: "https://example.com/health",
      enabled: true,
      website: { id: websiteId, rootUrl: "https://example.com", status: "ACTIVE", authorizationRecord: "written authorization", authorizationAcknowledgedAt: new Date() },
      monitorConfig: { updatedAt: configUpdatedAt },
    },
  };
}

function queueJob(id: string): Job<UptimeCheckQueuePayload> {
  dbStateJobId(id);
  return { id, data: { monitoringJobId: id }, attemptsMade: 0, opts: { attempts: 3 } } as unknown as Job<UptimeCheckQueuePayload>;
}

function dbStateJobId(id: string) {
  activeDatabase.state.job = jobRecord(id);
}

let activeDatabase: ReturnType<typeof mockDatabase>;

function success(): UptimeHttpCheckResult { return { status: "SUCCESS", httpStatusCode: 200, responseTimeMs: 120, errorCode: null, failureMessage: null, keywordMatched: null, keywordErrorCode: null, redirectCount: 0, redirectChain: ["https://example.com/health"] }; }
function failure(errorCode: string, failureMessage: string): UptimeHttpCheckResult { return { status: "ERROR", httpStatusCode: null, responseTimeMs: 1000, errorCode, failureMessage, keywordMatched: null, keywordErrorCode: null, redirectCount: 0, redirectChain: ["https://example.com/health"] }; }

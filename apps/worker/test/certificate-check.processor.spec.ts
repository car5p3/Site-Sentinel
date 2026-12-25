import { CertificateStatus, MonitoringJobStatus, MonitoringJobType, PrismaService } from "@sitesentinel/database";
import type { CertificateCheckQueuePayload } from "@sitesentinel/shared-types";
import type { Job } from "bullmq";
import { CertificateInspector, type CertificateInspectionResult } from "../src/certificate-inspector";
import { CertificateCheckProcessor } from "../src/certificate-check.processor";
import { attachIncidentDelegates } from "./incident-mocks";

const websiteId = "40000000-0000-4000-8000-000000000001";
const workspaceId = "50000000-0000-4000-8000-000000000001";
const updatedAt = new Date("2026-01-01T00:00:00.000Z");

describe("CertificateCheckProcessor", () => {
  let processor: CertificateCheckProcessor;
  let db: ReturnType<typeof makeDatabase>;
  let inspector: CertificateInspector & { inspect: jest.Mock };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(updatedAt);
    db = makeDatabase();
    activeDb = db;
    inspector = Object.assign(new CertificateInspector(), { inspect: jest.fn() });
    processor = new CertificateCheckProcessor(db.value, inspector);
  });
  afterEach(() => jest.useRealTimers());

  it("stores complete certificate diagnostics and prepares deduplicated expiry milestones", async () => {
    inspector.inspect.mockResolvedValue(result("2030-06-01T00:00:00.000Z"));
    await processor.process(queueJob("first"));
    await processor.process(queueJob("first"));

    expect(db.state.checks).toHaveLength(1);
    expect(db.state.checks[0]).toMatchObject({ status: CertificateStatus.VALID, hostname: "www.example.com", issuer: "CN=Example Test CA", fingerprint: "AA:BB", subjectAltNames: ["www.example.com"] });
    expect(db.state.job).toMatchObject({ status: MonitoringJobStatus.COMPLETED });
    expect(db.state.reminders.map((event) => event.milestone)).toEqual(expect.arrayContaining(["DAYS_60", "DAYS_30", "DAYS_14", "DAYS_7", "DAYS_1", "EXPIRED"]));
    expect(new Set(db.state.reminders.map((event) => `${event.notAfter}:${event.milestone}`)).size).toBe(db.state.reminders.length);
    expect(inspector.inspect).toHaveBeenCalledTimes(1);
  });

  it("uses each website's configured certificate reminder milestones", async () => {
    inspector.inspect.mockResolvedValue(result("2026-06-01T00:00:00.000Z"));
    const job = queueJob("custom-certificate-reminders");
    db.state.currentWebsite.certificateReminderDays = [30, 7];
    await processor.process(job);
    expect(db.state.reminders.map((event) => event.milestone)).toEqual(expect.arrayContaining(["DAYS_30", "DAYS_7", "EXPIRED"]));
    expect(db.state.reminders.map((event) => event.milestone)).not.toEqual(expect.arrayContaining(["DAYS_60", "DAYS_14", "DAYS_1"]));
  });

  it("cancels old reminders and tracks a renewed certificate expiry", async () => {
    inspector.inspect.mockResolvedValueOnce(result("2026-04-01T00:00:00.000Z")).mockResolvedValueOnce(result("2026-07-01T00:00:00.000Z"));
    await processor.process(queueJob("initial-expiry"));
    jest.setSystemTime(new Date("2026-01-03T00:00:00.000Z"));
    await processor.process(queueJob("renewed-expiry", new Date("2026-01-03T00:00:00.000Z")));

    expect(db.state.checks).toHaveLength(2);
    expect(db.state.reminders.some((event) => event.cancelledAt !== null)).toBe(true);
    expect(db.state.reminders.filter((event) => event.cancelledAt === null).every((event) => event.notAfter.toISOString() === "2026-07-01T00:00:00.000Z")).toBe(true);
  });

  it("records expired certificates and prepares an expired milestone", async () => {
    inspector.inspect.mockResolvedValue({ ...result("2025-12-01T00:00:00.000Z"), status: "EXPIRED", verified: false });
    await processor.process(queueJob("expired"));
    expect(db.state.checks[0]).toMatchObject({ status: CertificateStatus.EXPIRED, verified: false });
    expect(db.state.reminders).toHaveLength(1);
    expect(db.state.reminders[0]).toMatchObject({ milestone: "EXPIRED", remindAt: updatedAt });
    expect((db.state as any).incidents[0]).toMatchObject({ type: "SSL_EXPIRED", status: "OPEN" });
  });

  it("opens a certificate validation incident for an untrusted certificate", async () => {
    inspector.inspect.mockResolvedValue({ ...result("2026-01-11T00:00:00.000Z"), status: "UNTRUSTED", verified: false, verificationError: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
    await processor.process(queueJob("invalid-certificate"));
    expect((db.state as any).incidents).toHaveLength(1);
    expect((db.state as any).incidents[0]).toMatchObject({ type: "SSL_INVALID", status: "OPEN" });
  });

  it("opens an expiring incident and resolves it after certificate renewal", async () => {
    inspector.inspect.mockResolvedValueOnce(result("2026-01-11T00:00:00.000Z")).mockResolvedValueOnce(result("2030-06-01T00:00:00.000Z"));
    await processor.process(queueJob("certificate-near-expiry"));
    expect((db.state as any).incidents).toHaveLength(1);
    expect((db.state as any).incidents[0]).toMatchObject({ type: "SSL_EXPIRING", status: "OPEN" });
    jest.setSystemTime(new Date("2026-01-03T00:00:00.000Z"));
    await processor.process(queueJob("certificate-renewed", new Date("2026-01-03T00:00:00.000Z")));
    expect((db.state as any).incidents[0]).toMatchObject({ status: "RESOLVED" });
  });

  it("does not inspect or save again for duplicate delivery", async () => {
    inspector.inspect.mockResolvedValue(result("2030-06-01T00:00:00.000Z"));
    const duplicate = queueJob("duplicate");
    await processor.process(duplicate);
    await processor.process(duplicate);
    expect(inspector.inspect).toHaveBeenCalledTimes(1);
    expect(db.state.checks).toHaveLength(1);
  });

  it("cancels when written authorization has been revoked", async () => {
    const unauthorized = queueJob("authorization-revoked");
    db.state.currentWebsite.authorizationRecord = null;
    db.state.job.website.authorizationRecord = null;
    await processor.process(unauthorized);
    expect(inspector.inspect).not.toHaveBeenCalled();
    expect(db.state.checks).toHaveLength(0);
    expect(db.state.job).toMatchObject({ status: MonitoringJobStatus.FAILED, errorCode: "AUTHORIZATION_REVOKED" });
  });
});

function makeDatabase() {
  const job = jobRecord("first");
  const state: { job: Record<string, any>; currentWebsite: Record<string, any>; checks: Array<Record<string, any>>; reminders: Array<Record<string, any>>; incidents?: Array<Record<string, any>>; timeline?: Array<Record<string, any>>; outbox?: Array<Record<string, any>> } = { job, currentWebsite: { ...job.website }, checks: [], reminders: [] };
  const db: any = {
    monitoringJob: {
      findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(where.id === state.job.id ? { ...state.job, website: { ...state.job.website } } : null)),
      update: jest.fn().mockImplementation(({ data }: any) => { Object.assign(state.job, data); return Promise.resolve(state.job); }),
    },
    workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
    website: { findUnique: jest.fn().mockImplementation(() => Promise.resolve(state.currentWebsite)) },
    certificateCheck: {
      findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(state.checks.find((check) => check.monitoringJobId === where.monitoringJobId_websiteId.monitoringJobId && check.websiteId === where.monitoringJobId_websiteId.websiteId) ?? null)),
      create: jest.fn().mockImplementation(({ data }: any) => { const check = { id: `check-${state.checks.length + 1}`, ...data }; state.checks.push(check); return Promise.resolve(check); }),
    },
    certificateReminderEvent: {
      updateMany: jest.fn().mockImplementation(({ where, data }: any) => { for (const event of state.reminders) if (event.websiteId === where.websiteId && event.cancelledAt === null && (event.hostname !== where.OR[0].hostname.not || (event.hostname === where.OR[1].hostname && event.notAfter.getTime() !== where.OR[1].notAfter.not.getTime()))) Object.assign(event, data); return Promise.resolve({ count: 0 }); }),
      upsert: jest.fn().mockImplementation(({ create, update }: any) => {
        const existing = state.reminders.find((event) => event.websiteId === create.websiteId && event.hostname === create.hostname && event.notAfter.getTime() === create.notAfter.getTime() && event.milestone === create.milestone);
        if (existing) Object.assign(existing, update);
        else state.reminders.push({ ...create, cancelledAt: null });
        return Promise.resolve(existing ?? create);
      }),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn().mockImplementation((callback: (transaction: unknown) => Promise<unknown>) => callback(db)),
    state,
  };
  attachIncidentDelegates(db, state);
  return { value: db as PrismaService, state };
}

function jobRecord(id: string, date = updatedAt) {
  return {
    id, type: MonitoringJobType.CERTIFICATE, status: MonitoringJobStatus.QUEUED, workspaceId, websiteId, requestedById: null, maxAttempts: 3,
    captureConfig: { version: 1, hostname: "www.example.com", rootUrl: "https://www.example.com/", configurationUpdatedAt: date.toISOString() },
    website: { id: websiteId, workspaceId, rootUrl: "https://www.example.com/", normalizedHost: "www.example.com", status: "ACTIVE", authorizationRecord: "written authorization", authorizationAcknowledgedAt: updatedAt, certificateMonitoringEnabled: true, certificateReminderDays: [60, 30, 14, 7, 1], updatedAt: date },
  };
}

function queueJob(id: string, date = updatedAt): Job<CertificateCheckQueuePayload> {
  activeDb.state.job = jobRecord(id, date);
  activeDb.state.currentWebsite = { ...activeDb.state.job.website };
  return { id, data: { monitoringJobId: id }, attemptsMade: 0, opts: { attempts: 3 } } as unknown as Job<CertificateCheckQueuePayload>;
}
let activeDb: ReturnType<typeof makeDatabase>;

function result(notAfter: string): CertificateInspectionResult {
  return { hostname: "www.example.com", status: "VALID", issuer: "CN=Example Test CA", subject: "CN=www.example.com", serialNumber: "ABCD", notBefore: new Date("2025-01-01T00:00:00.000Z"), notAfter: new Date(notAfter), fingerprint: "AA:BB", subjectAltNames: ["www.example.com"], tlsProtocol: "TLSv1.3", verified: true, verificationError: null };
}

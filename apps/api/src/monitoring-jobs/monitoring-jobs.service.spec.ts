import { ConflictException, ForbiddenException } from "@nestjs/common";
import { MonitoringJobStatus, MonitoringJobType, PrismaService } from "@sitesentinel/database";
import type { ConfigService } from "@nestjs/config";
import { MonitoringJobsService } from "./monitoring-jobs.service";
import type { AuthenticatedUser } from "../auth/auth.types";

const mockQueueAdd = jest.fn();
const mockQueueClose = jest.fn();
jest.mock("bullmq", () => ({ Queue: jest.fn().mockImplementation(() => ({ add: mockQueueAdd, close: mockQueueClose })) }));

const user: AuthenticatedUser = { id: "10000000-0000-4000-8000-000000000001", email: "owner@example.test", displayName: "Owner", role: "USER", createdAt: "2026-01-01T00:00:00.000Z" };
const jobId = "20000000-0000-4000-8000-000000000001";
const websiteId = "30000000-0000-4000-8000-000000000001";
const workspaceId = "40000000-0000-4000-8000-000000000001";

describe("MonitoringJobsService", () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it("lists only workspace-visible history with pagination and a next schedule time", async () => {
    const db = makePrisma();
    db.monitoringJob.findMany.mockResolvedValue([{ ...jobRow(), monitoringSchedule: { nextRunAt: new Date("2026-02-01T00:00:00.000Z") } }]);
    db.monitoringJob.count.mockResolvedValue(21);
    const service = makeService(db.value);

    const result = await service.list(user, { page: 2, pageSize: 20, type: MonitoringJobType.UPTIME, status: MonitoringJobStatus.FAILED });

    expect(result).toMatchObject({ total: 21, page: 2, pageSize: 20, pageCount: 2 });
    expect(result.jobs[0]).toMatchObject({ status: "FAILED", nextScheduledAt: "2026-02-01T00:00:00.000Z", website: { name: "Example" }, page: { name: "Home" } });
    expect(db.monitoringJob.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 20, take: 20, where: expect.objectContaining({ type: "UPTIME", status: "FAILED", website: { workspace: { memberships: { some: { userId: user.id } } } } }) }));
  });

  it("creates a new retry row and enqueues it with a deterministic queue id", async () => {
    const db = makePrisma();
    const service = makeService(db.value);

    const result = await service.retry(user, jobId);

    expect(result).toEqual({ jobId: "retry-1", status: MonitoringJobStatus.PENDING });
    expect(db.tx.monitoringJob.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: MonitoringJobStatus.PENDING, retryOfJobId: jobId, retrySequence: 1, dedupeKey: `manual-retry:${jobId}:1`, requestedById: user.id }) , select: { id: true, status: true } });
    expect(mockQueueAdd).toHaveBeenCalledWith("check-page-uptime", { monitoringJobId: "retry-1" }, { jobId: "retry-1" });
  });

  it("rejects viewer retries and does not enqueue work", async () => {
    const db = makePrisma();
    db.workspaceMembership.findUnique.mockResolvedValue({ role: "VIEWER" });
    const service = makeService(db.value);

    await expect(service.retry(user, jobId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.tx.monitoringJob.create).not.toHaveBeenCalled();
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it("accepts retries only for failed jobs", async () => {
    const db = makePrisma();
    db.monitoringJob.findFirst.mockResolvedValue({ ...jobRow(), status: MonitoringJobStatus.COMPLETED });
    const service = makeService(db.value);

    await expect(service.retry(user, jobId)).rejects.toBeInstanceOf(ConflictException);
    expect(db.tx.monitoringJob.create).not.toHaveBeenCalled();
  });
});

function makeService(prisma: PrismaService): MonitoringJobsService {
  const config = { getOrThrow: jest.fn().mockReturnValue("redis://127.0.0.1:6379/0") } as unknown as ConfigService;
  return new MonitoringJobsService(prisma, config);
}

function jobRow() {
  return { id: jobId, type: MonitoringJobType.UPTIME, status: MonitoringJobStatus.FAILED, scheduledFor: new Date("2026-01-01T00:00:00.000Z"), startedAt: new Date("2026-01-01T00:00:01.000Z"), finishedAt: new Date("2026-01-01T00:00:02.000Z"), durationMs: 1000, attemptCount: 3, maxAttempts: 3, errorCode: "HTTP_500", errorSummary: "Server error", workerId: "worker-1", retryOfJobId: null, createdAt: new Date("2026-01-01T00:00:00.000Z"), websiteId, workspaceId, websitePageId: "page-1", queueName: "uptime-check", captureConfig: { version: 1 }, website: { id: websiteId, name: "Example" }, websitePage: { id: "page-1", name: "Home", url: "https://example.test/" }, monitoringSchedule: null };
}

function makePrisma() {
  const retry = { id: "retry-1", status: MonitoringJobStatus.PENDING };
  const tx = { monitoringJob: { count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue(retry) } };
  const db: any = {
    monitoringJob: { findFirst: jest.fn().mockResolvedValue({ ...jobRow(), website: { workspaceId, status: "ACTIVE", authorizationRecord: "authorization", authorizationAcknowledgedAt: new Date(), domainMonitoringEnabled: false, certificateMonitoringEnabled: false }, websitePage: { id: "page-1", enabled: true, monitorConfig: { visualEnabled: true, uptimeEnabled: true, keywordEnabled: false } } }), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), update: jest.fn().mockResolvedValue({}) },
    workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
    $transaction: jest.fn().mockImplementation(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    tx,
  };
  return { ...db, value: db as PrismaService };
}

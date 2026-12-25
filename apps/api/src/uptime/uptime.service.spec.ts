import { ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { MonitoringJobStatus, PrismaService } from "@sitesentinel/database";
import { UptimeQueueService } from "./uptime-queue.service";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { UptimeService } from "./uptime.service";

const user = { id: "10000000-0000-4000-8000-000000000001", email: "owner@example.test", displayName: "Owner", role: "USER" as const, createdAt: "2026-01-01T00:00:00.000Z" };
const websiteId = "20000000-0000-4000-8000-000000000001";
const pageId = "30000000-0000-4000-8000-000000000001";
const workspaceId = "40000000-0000-4000-8000-000000000001";

describe("UptimeService", () => {
  let service: UptimeService;
  let prisma: ReturnType<typeof makePrisma>;
  let queue: { enqueue: jest.Mock };
  let security: { validate: jest.Mock; assertWithinWebsiteScope: jest.Mock };

  beforeEach(() => {
    prisma = makePrisma();
    queue = { enqueue: jest.fn().mockResolvedValue(undefined) };
    security = { validate: jest.fn(async (value: string) => ({ url: new URL(value) })), assertWithinWebsiteScope: jest.fn() };
    service = new UptimeService(prisma.value, queue as unknown as UptimeQueueService, security as unknown as OutboundUrlSecurityService, { assertAllowed: jest.fn() } as never);
  });

  it("rejects a viewer before creating or enqueuing a manual check", async () => {
    prisma.workspaceMembership.findUnique.mockResolvedValue({ role: "VIEWER" });

    await expect(service.run(user, websiteId, pageId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.monitoringJob.create).not.toHaveBeenCalled();
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it("scopes page history to a workspace membership", async () => {
    prisma.websitePage.findFirst.mockResolvedValue(null);

    await expect(service.pageStats(user, websiteId, pageId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("queues an authorized HTTP check with an immutable monitoring configuration snapshot", async () => {
    const queuedAt = new Date("2026-01-01T00:00:00.000Z");
    prisma.monitoringJob.create.mockResolvedValue({ id: "job-1", status: MonitoringJobStatus.PENDING, createdAt: queuedAt, maxAttempts: 3 });

    const result = await service.run(user, websiteId, pageId);

    expect(result).toMatchObject({ jobId: "job-1", status: MonitoringJobStatus.PENDING, queuedAt: queuedAt.toISOString(), maxAttempts: 3 });
    expect(security.assertWithinWebsiteScope).toHaveBeenCalledWith("https://example.test/", "https://example.test/health");
    expect(prisma.monitoringJob.create.mock.calls[0]?.[0].data.captureConfig).toMatchObject({ version: 1, pageUrl: "https://example.test/health", expectedStatusCodes: [200, 204], expectedKeywords: ["healthy"], keywordMatchMode: "ANY", timeoutMs: 2500, maxRedirects: 2, maxResponseBytes: 65536 });
    expect(queue.enqueue).toHaveBeenCalledWith("job-1");
  });

  it("rejects an already queued check for the same page", async () => {
    prisma.monitoringJob.findFirst.mockResolvedValue({ id: "already-active" });

    await expect(service.run(user, websiteId, pageId)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.monitoringJob.create).not.toHaveBeenCalled();
  });

  it("marks the job failed and returns a service-unavailable response when Redis enqueue fails", async () => {
    queue.enqueue.mockRejectedValue(new Error("Redis unavailable"));

    await expect(service.run(user, websiteId, pageId)).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(prisma.monitoringJob.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "job-1" },
      data: expect.objectContaining({ status: MonitoringJobStatus.FAILED, errorCode: "QUEUE_UNAVAILABLE" }),
    }));
  });
});

function makePrisma() {
  const page = {
    id: pageId,
    websiteId,
    workspaceId,
    name: "Health page",
    url: "https://example.test/health",
    enabled: true,
    website: { id: websiteId, name: "Example", workspaceId, rootUrl: "https://example.test", status: "ACTIVE", authorizationRecord: "Written authorization on file", authorizationAcknowledgedAt: new Date() },
    monitorConfig: {
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      uptimeEnabled: true,
      uptimeIntervalMinutes: 5,
      uptimeTimeoutMs: 2500,
      maxRedirects: 2,
      maxResponseBytes: 65536,
      expectedStatusCodes: [200, 204],
      keywordEnabled: true,
      requiredKeywords: ["healthy"],
      keywordCaseSensitive: true,
      keywordMatchMode: "ANY",
    },
  };
  const prisma = {
    websitePage: { findFirst: jest.fn().mockResolvedValue(page) },
    workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
    monitoringJob: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: "job-1", status: MonitoringJobStatus.PENDING, createdAt: new Date("2026-01-01T00:00:00.000Z"), maxAttempts: 3 }),
      update: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn().mockImplementation((callback: (client: unknown) => Promise<unknown>) => callback(prisma)),
  };
  return { ...prisma, value: prisma as unknown as PrismaService };
}

import { BackgroundJobStatus, BackgroundJobType, PrismaService } from "@sitesentinel/database";
import { ConfigService } from "@nestjs/config";
import type { Job } from "bullmq";
import { BackgroundJobProcessor, type RetentionPayload } from "../src/background-job-processor";

describe("BackgroundJobProcessor", () => {
  const originalFetch = global.fetch;
  beforeEach(() => { global.fetch = jest.fn(); });
  afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });

  it("records a completed storage cleanup, duration, object count, and reclaimed bytes", async () => {
    const harness = createHarness();
    global.fetch = jest.fn().mockResolvedValue(response(200, { expiredScreenshotObjects: 2, orphanedObjects: 1, storageReclaimedBytes: "4096" }));

    await harness.processor.run(BackgroundJobType.STORAGE_CLEANUP, job());

    expect(global.fetch).toHaveBeenCalledWith("http://127.0.0.1:4000/api/v1/internal/worker/retention/storage", expect.objectContaining({ method: "POST", headers: expect.objectContaining({ origin: "http://localhost:3000", "x-sitesentinel-signature": expect.any(String) }) }));
    expect(harness.prisma.backgroundJobRun.update).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: "background-run-1" }, data: expect.objectContaining({ status: BackgroundJobStatus.COMPLETED, recordsProcessed: 3, storageReclaimedBytes: 4096n }) }));
  });

  it("uses history cleanup data and clamps invalid reclaimed-byte values to zero", async () => {
    const harness = createHarness();
    global.fetch = jest.fn().mockResolvedValue(response(200, { monitoringJobsDeleted: 7, storageReclaimedBytes: "../../etc/passwd" }));

    await harness.processor.run(BackgroundJobType.MONITORING_HISTORY_CLEANUP, job());

    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/retention/history"), expect.anything());
    expect(harness.prisma.backgroundJobRun.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ recordsProcessed: 7, storageReclaimedBytes: 0n }) }));
  });

  it("skips a duplicate completed logical run", async () => {
    const harness = createHarness({ existing: { id: "background-run-1", status: BackgroundJobStatus.COMPLETED } });

    await harness.processor.run(BackgroundJobType.STORAGE_CLEANUP, job());

    expect(global.fetch).not.toHaveBeenCalled();
    expect(harness.prisma.backgroundJobRun.update).not.toHaveBeenCalled();
  });

  it("recovers a unique-key race by re-reading the created run", async () => {
    const harness = createHarness({ createError: Object.assign(new Error("duplicate"), { code: "P2002" }), duplicate: { id: "background-run-1", status: BackgroundJobStatus.COMPLETED } });

    await harness.processor.run(BackgroundJobType.STORAGE_CLEANUP, job());

    expect(harness.prisma.backgroundJobRun.findUnique).toHaveBeenCalledTimes(2);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["retryable provider response", 0, 3],
    ["terminal provider response", 2, 3],
  ])("persists a sanitized %s state and rethrows for BullMQ", async (_label, attemptsMade, attempts) => {
    const harness = createHarness();
    global.fetch = jest.fn().mockResolvedValue(response(503, { secret: "must not be stored" }));

    await expect(harness.processor.run(BackgroundJobType.MONITORING_HISTORY_CLEANUP, job({ attemptsMade, attempts }))).rejects.toThrow("HTTP 503");

    const expectedStatus = attemptsMade + 1 >= attempts ? BackgroundJobStatus.FAILED : BackgroundJobStatus.RETRYING;
    expect(harness.prisma.backgroundJobRun.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: expectedStatus, errorCode: "RETENTION_OPERATION_FAILED", errorSummary: "The scheduled retention operation could not complete." }) }));
    expect(JSON.stringify(harness.prisma.backgroundJobRun.update.mock.calls)).not.toContain("must not be stored");
  });

  it.each([
    ["non-success status", response(502, {})],
    ["array response", response(200, [])],
    ["null response", response(200, null)],
  ])("fails closed for an invalid internal %s", async (_label, fetchResponse) => {
    const harness = createHarness();
    global.fetch = jest.fn().mockResolvedValue(fetchResponse);

    await expect(harness.processor.run(BackgroundJobType.STORAGE_CLEANUP, job())).rejects.toThrow();
    expect(harness.prisma.backgroundJobRun.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: BackgroundJobStatus.RETRYING }) }));
  });

  it("rejects an invalid logical schedule timestamp before creating a run", async () => {
    const harness = createHarness();

    await expect(harness.processor.run(BackgroundJobType.STORAGE_CLEANUP, job({ scheduledFor: "bad-date" }))).rejects.toThrow("schedule timestamp is invalid");
    expect(harness.prisma.backgroundJobRun.create).not.toHaveBeenCalled();
  });
});

function createHarness(options: { existing?: { id: string; status: BackgroundJobStatus }; duplicate?: { id: string; status: BackgroundJobStatus }; createError?: Error } = {}) {
  let lookupCount = 0;
  const prisma = {
    backgroundJobRun: {
      findUnique: jest.fn(async () => {
        lookupCount += 1;
        if (lookupCount === 1 && options.existing) return options.existing;
        if (lookupCount === 1 && options.createError) return null;
        return options.duplicate ?? null;
      }),
      create: jest.fn(async () => {
        if (options.createError) throw options.createError;
        return { id: "background-run-1", status: BackgroundJobStatus.PENDING };
      }),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const values: Record<string, string> = { WORKER_API_URL: "http://127.0.0.1:4000/api/v1/", WORKER_INTERNAL_TOKEN: "phase20-worker-internal-token-only-0123456789", WEB_ORIGIN: "http://localhost:3000", WORKER_ID: "phase20-worker" };
  const config = { get: (key: string, fallback?: string) => values[key] ?? fallback, getOrThrow: (key: string) => values[key] };
  return { prisma, processor: new BackgroundJobProcessor(prisma as unknown as PrismaService, config as unknown as ConfigService) };
}

function job(options: { scheduledFor?: string; attemptsMade?: number; attempts?: number } = {}): Job<RetentionPayload> {
  return { data: { scheduledFor: options.scheduledFor ?? "2026-12-24T00:00:00.000Z" }, attemptsMade: options.attemptsMade ?? 0, opts: { attempts: options.attempts ?? 3 }, timestamp: Date.parse("2026-12-24T00:00:00.000Z") } as Job<RetentionPayload>;
}

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

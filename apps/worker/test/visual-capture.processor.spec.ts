import { ConfigService } from "@nestjs/config";
import { MonitoringJobStatus, MonitoringJobType, PrismaService } from "@sitesentinel/database";
import { PNG } from "pngjs";
import type { Job } from "bullmq";
import type { VisualCaptureQueuePayload } from "@sitesentinel/shared-types";
import { VisualCaptureProcessor } from "../src/visual-capture.processor";

const whitePng = solidPng([255, 255, 255, 255]);
const blackPng = solidPng([0, 0, 0, 255]);
const viewportId = "40000000-0000-4000-8000-000000000001";
const jobId = "50000000-0000-4000-8000-000000000001";
const pageId = "30000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000001";
const screenshotId = "60000000-0000-4000-8000-000000000001";

describe("VisualCaptureProcessor", () => {
  const originalFetch = global.fetch;
  let processor: VisualCaptureProcessor;
  let prisma: {
    monitoringJob: { findUnique: jest.Mock; update: jest.Mock };
    workspaceMembership: { findUnique: jest.Mock };
    screenshot: { findFirst: jest.Mock };
    baseline: { findFirst: jest.Mock };
    visualComparison: { findUnique: jest.Mock; create: jest.Mock };
  };
  let comparisonEvents: { publish: jest.Mock };

  beforeEach(() => {
    prisma = {
      monitoringJob: { findUnique: jest.fn().mockResolvedValue(queuedRecord()), update: jest.fn().mockResolvedValue({}) },
      workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
      screenshot: { findFirst: jest.fn().mockResolvedValue(null) },
      baseline: { findFirst: jest.fn().mockResolvedValue(null) },
      visualComparison: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve(data)),
      },
    };
    comparisonEvents = { publish: jest.fn().mockResolvedValue(undefined) };
    processor = new VisualCaptureProcessor(prisma as unknown as PrismaService, new ConfigService({
      BROWSER_SERVICE_URL: "http://127.0.0.1:4080",
      BROWSER_SERVICE_TOKEN: "worker-browser-test-token-with-more-than-32-chars",
      WORKER_INTERNAL_TOKEN: "worker-storage-test-token-with-more-than-32-chars",
      WORKER_API_URL: "http://127.0.0.1:4000/api/v1",
      WEB_ORIGIN: "http://localhost:3000",
      BROWSER_CAPTURE_TIMEOUT_MS: "90000",
      NODE_ENV: "test",
    }), comparisonEvents as never);
  });

  afterEach(() => { global.fetch = originalFetch; });

  it("stores a first capture and persists NO_BASELINE without fabricating a visual result", async () => {
    const metadata = captureMetadata();
    const encodedMetadata = Buffer.from(JSON.stringify(metadata), "utf8").toString("base64url");
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(new Response(new Uint8Array(whitePng), { status: 200, headers: { "content-type": "image/png", "x-sitesentinel-capture-metadata": encodedMetadata } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ screenshot: storedScreenshot(metadata.capturedAt), alreadyStored: false }), { status: 201, headers: { "content-type": "application/json" } }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const queueJob = makeQueueJob(0);
    await processor.process(queueJob);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://127.0.0.1:4080/v1/captures");
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`http://127.0.0.1:4000/api/v1/internal/worker/visual-captures/${jobId}/screenshots/${viewportId}`);
    expect(prisma.screenshot.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { monitoringJobId: jobId, websitePageId: pageId, viewportId, storageDeletedAt: null } }));
    expect(prisma.visualComparison.create.mock.calls[0]?.[0].data).toMatchObject({ result: "NO_BASELINE", baselineId: null, actualScreenshotId: screenshotId });
    expect(prisma.monitoringJob.update.mock.calls.at(-1)?.[0].data).toMatchObject({ status: MonitoringJobStatus.COMPLETED, durationMs: expect.any(Number) });
    expect(queueJob.updateProgress).toHaveBeenCalledWith({ completedViewports: 1, totalViewports: 1 });
  });

  it("compares an approved baseline, stores private diff artifacts and prepares a threshold event", async () => {
    prisma.baseline.findFirst.mockResolvedValue({ id: "80000000-0000-4000-8000-000000000001", screenshotId: "90000000-0000-4000-8000-000000000001", screenshot: { storageKey: "private" } });
    const metadata = captureMetadata();
    const encodedMetadata = Buffer.from(JSON.stringify(metadata), "utf8").toString("base64url");
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(new Response(new Uint8Array(blackPng), { status: 200, headers: { "content-type": "image/png", "x-sitesentinel-capture-metadata": encodedMetadata } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ screenshot: storedScreenshot(metadata.capturedAt), alreadyStored: false }), { status: 201 }))
      .mockResolvedValueOnce(new Response(new Uint8Array(whitePng), { status: 200, headers: { "content-type": "image/png" } }))
      .mockResolvedValueOnce(new Response(new Uint8Array(blackPng), { status: 200, headers: { "content-type": "image/png" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ screenshot: { id: "a0000000-0000-4000-8000-000000000001" } }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ screenshot: { id: "b0000000-0000-4000-8000-000000000001" } }), { status: 201 }));
    global.fetch = fetchMock as unknown as typeof fetch;

    await processor.process(makeQueueJob(0));

    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(prisma.visualComparison.create.mock.calls[0]?.[0].data).toMatchObject({
      baselineId: "80000000-0000-4000-8000-000000000001",
      result: "CHANGED",
      changedPixels: 1n,
      changePercentage: 100,
      diffScreenshotId: "a0000000-0000-4000-8000-000000000001",
      overlayScreenshotId: "b0000000-0000-4000-8000-000000000001",
    });
    expect(comparisonEvents.publish).toHaveBeenCalledWith(expect.objectContaining({ result: "CHANGED", baselineId: "80000000-0000-4000-8000-000000000001", changePercentage: 100 }));
  });

  it("persists a classified final capture failure and rejects it for BullMQ retry handling", async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ code: "NAVIGATION_TIMEOUT", message: "The page did not reach its readiness state." }), {
      status: 422,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
    const queueJob = makeQueueJob(2);

    await expect(processor.process(queueJob)).rejects.toMatchObject({ code: "NAVIGATION_TIMEOUT" });

    expect(prisma.monitoringJob.update.mock.calls[0]?.[0].data).toMatchObject({ status: MonitoringJobStatus.ACTIVE, attemptCount: 3 });
    expect(prisma.monitoringJob.update.mock.calls.at(-1)?.[0].data).toMatchObject({
      status: MonitoringJobStatus.FAILED,
      errorCode: "NAVIGATION_TIMEOUT",
      errorSummary: "The page did not reach its readiness state.",
      finishedAt: expect.any(Date),
      durationMs: expect.any(Number),
    });
  });
});

function captureMetadata() {
  return {
    width: 1,
    height: 1,
    durationMs: 120,
    capturedAt: new Date().toISOString(),
    finalUrl: "https://capture.integration.example.com/app",
    responseStatus: 200,
    maskedRegions: [],
  };
}

function storedScreenshot(capturedAt: string) {
  return { id: screenshotId, width: 1, height: 1, capturedAt, byteSize: String(whitePng.length) };
}

function queuedRecord() {
  return {
    id: jobId,
    type: MonitoringJobType.VISUAL,
    status: MonitoringJobStatus.QUEUED,
    workspaceId: "10000000-0000-4000-8000-000000000001",
    websiteId: "70000000-0000-4000-8000-000000000001",
    websitePageId: pageId,
    requestedBy: { id: userId },
    websitePage: {
      id: pageId,
      url: "https://capture.integration.example.com/app",
      enabled: true,
      website: {
        id: "70000000-0000-4000-8000-000000000001",
        rootUrl: "https://capture.integration.example.com/app",
        monitoringTimezone: "Asia/Karachi",
        authorizationRecord: "Written authorization on file",
        authorizationAcknowledgedAt: new Date(),
      },
    },
    captureConfig: {
      version: 1,
      pageUrl: "https://capture.integration.example.com/app",
      authorizedRootUrl: "https://capture.integration.example.com/app",
      timezoneId: "Asia/Karachi",
      fullPage: false,
      waitUntil: "domcontentloaded",
      navigationTimeoutMs: 30_000,
      readinessSelector: null,
      dynamicMaskSelectors: [],
      consentBannerSelectors: [],
      captureConfigHash: "a".repeat(64),
      pixelThreshold: 0.1,
      alertThresholdPercent: 0.5,
      viewports: [{ id: viewportId, key: "desktop-default", name: "Desktop", width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isBuiltIn: true }],
    },
    maxAttempts: 3,
  };
}

function makeQueueJob(attemptsMade: number): Job<VisualCaptureQueuePayload> {
  return {
    id: jobId,
    data: { monitoringJobId: jobId },
    attemptsMade,
    opts: { attempts: 3 },
    updateProgress: jest.fn().mockResolvedValue(undefined),
  } as unknown as Job<VisualCaptureQueuePayload>;
}

function solidPng(color: [number, number, number, number]): Buffer {
  const png = new PNG({ width: 1, height: 1 });
  png.data.set(color);
  return PNG.sync.write(png);
}

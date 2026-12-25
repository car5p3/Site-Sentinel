import type { ConfigService } from "@nestjs/config";
import type { VisualComparisonWorkPayload } from "@sitesentinel/shared-types";

const mockQueueWaitUntilReady = jest.fn();
const mockQueueGetJob = jest.fn();
const mockQueueAdd = jest.fn();
const mockQueueClose = jest.fn();
const mockEventsWaitUntilReady = jest.fn();
const mockEventsClose = jest.fn();
const mockJobGetState = jest.fn();
const mockJobRemove = jest.fn();
const mockJobWaitUntilFinished = jest.fn();

jest.mock("bullmq", () => ({
  Queue: jest.fn().mockImplementation(() => ({ waitUntilReady: mockQueueWaitUntilReady, getJob: mockQueueGetJob, add: mockQueueAdd, close: mockQueueClose })),
  QueueEvents: jest.fn().mockImplementation(() => ({ waitUntilReady: mockEventsWaitUntilReady, close: mockEventsClose })),
}));

import { VisualComparisonQueueClient } from "../src/visual-comparison-queue.client";

describe("VisualComparisonQueueClient", () => {
  const result = { id: "comparison-1", result: "UNCHANGED" };
  const input: VisualComparisonWorkPayload = {
    monitoringJobId: "job-1",
    workspaceId: "workspace-1",
    websiteId: "website-1",
    websitePageId: "page-1",
    viewportId: "viewport-1",
    requestedById: "user-1",
    screenshotId: "screenshot-1",
    captureConfigHash: "hash",
    captureConfig: { pageUrl: "https://example.test/" },
    pixelThreshold: 0.1,
    alertThresholdPercent: 0.5,
    maskedRegions: [[0, 0, 10, 10]],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockQueueWaitUntilReady.mockResolvedValue(undefined);
    mockEventsWaitUntilReady.mockResolvedValue(undefined);
    mockQueueGetJob.mockResolvedValue(null);
    mockJobGetState.mockResolvedValue("waiting");
    mockJobRemove.mockResolvedValue(undefined);
    mockJobWaitUntilFinished.mockResolvedValue(result);
    mockQueueAdd.mockResolvedValue({ getState: mockJobGetState, remove: mockJobRemove, waitUntilFinished: mockJobWaitUntilFinished, returnvalue: result });
  });

  it("enqueues the comparison with a deterministic id and returns the worker result", async () => {
    const client = new VisualComparisonQueueClient(config());

    await expect(client.compare(input)).resolves.toEqual(result);

    expect(mockQueueAdd).toHaveBeenCalledWith("compare-visual-capture", input, { jobId: "visual-comparison-job-1-screenshot-1" });
    expect(mockJobWaitUntilFinished).toHaveBeenCalledWith(expect.any(Object), 180_000);
  });

  it("reuses a completed logical comparison without enqueueing duplicate work", async () => {
    mockQueueGetJob.mockResolvedValue({ getState: jest.fn().mockResolvedValue("completed"), returnvalue: result });
    const client = new VisualComparisonQueueClient(config());

    await expect(client.compare(input)).resolves.toEqual(result);

    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it("removes a failed queue attempt so a retried parent job can retry comparison", async () => {
    mockQueueGetJob.mockResolvedValue({ getState: mockJobGetState, remove: mockJobRemove });
    mockJobGetState.mockResolvedValue("failed");
    const client = new VisualComparisonQueueClient(config());

    await expect(client.compare(input)).resolves.toEqual(result);

    expect(mockJobRemove).toHaveBeenCalledTimes(1);
    expect(mockQueueAdd).toHaveBeenCalledTimes(1);
  });

  it("closes both queue connections", async () => {
    const client = new VisualComparisonQueueClient(config());
    await client.close();

    expect(mockQueueClose).toHaveBeenCalledTimes(1);
    expect(mockEventsClose).toHaveBeenCalledTimes(1);
  });
});

function config(): ConfigService {
  return { getOrThrow: jest.fn().mockReturnValue("redis://127.0.0.1:6379/0") } as unknown as ConfigService;
}

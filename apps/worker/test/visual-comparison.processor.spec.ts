import type { VisualComparisonWorkPayload } from "@sitesentinel/shared-types";
import { VisualCaptureProcessor } from "../src/visual-capture.processor";
import { VisualComparisonProcessor } from "../src/visual-comparison.processor";

describe("VisualComparisonProcessor", () => {
  it("passes the durable comparison payload to the visual capture service and returns its result", async () => {
    const payload: VisualComparisonWorkPayload = { monitoringJobId: "job-1", workspaceId: "workspace-1", websiteId: "website-1", websitePageId: "page-1", viewportId: "viewport-1", requestedById: "user-1", screenshotId: "screenshot-1", captureConfigHash: "a".repeat(64), captureConfig: {}, pixelThreshold: 0.1, alertThresholdPercent: 0.5, maskedRegions: [] };
    const result = { comparisonId: "comparison-1", result: "CHANGED" };
    const capture = { processComparison: jest.fn().mockResolvedValue(result) };
    const processor = new VisualComparisonProcessor(capture as unknown as VisualCaptureProcessor);

    await expect(processor.process({ data: payload, attemptsMade: 0 } as never)).resolves.toBe(result);
    expect(capture.processComparison).toHaveBeenCalledWith(payload);
  });

  it("preserves comparison processing errors for the queue retry policy", async () => {
    const payload: VisualComparisonWorkPayload = { monitoringJobId: "job-1", workspaceId: "workspace-1", websiteId: "website-1", websitePageId: "page-1", viewportId: "viewport-1", requestedById: "user-1", screenshotId: "screenshot-1", captureConfigHash: "b".repeat(64), captureConfig: {}, pixelThreshold: 0.1, alertThresholdPercent: 0.5, maskedRegions: [] };
    const failure = new Error("comparison unavailable");
    const capture = { processComparison: jest.fn().mockRejectedValue(failure) };
    const processor = new VisualComparisonProcessor(capture as unknown as VisualCaptureProcessor);

    await expect(processor.process({ data: payload, attemptsMade: 0 } as never)).rejects.toBe(failure);
  });
});

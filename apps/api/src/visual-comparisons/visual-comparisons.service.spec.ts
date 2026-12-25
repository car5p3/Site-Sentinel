import { ComparisonResult, PrismaService, VisualComparisonReviewStatus } from "@sitesentinel/database";
import { NotFoundException } from "@nestjs/common";
import type { AuthenticatedUser } from "../auth/auth.types";
import { VisualComparisonListQueryDto } from "./dto/visual-comparison.dto";
import { VisualComparisonsService } from "./visual-comparisons.service";

const user: AuthenticatedUser = { id: "10000000-0000-4000-8000-000000000001", email: "member@example.test", displayName: "Workspace Member", role: "USER", createdAt: new Date().toISOString() };

describe("VisualComparisonsService", () => {
  it.each([
    [ComparisonResult.CHANGED, [ComparisonResult.CHANGED, ComparisonResult.CHANGES_DETECTED]],
    [ComparisonResult.UNCHANGED, [ComparisonResult.UNCHANGED, ComparisonResult.NO_CHANGE]],
    [ComparisonResult.COMPARISON_FAILED, [ComparisonResult.COMPARISON_FAILED, ComparisonResult.ERROR]],
  ])("filters %s across current and legacy stored result values", async (result, values) => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const service = new VisualComparisonsService({ visualComparison: { findMany, count } } as unknown as PrismaService, {} as never);
    const query = Object.assign(new VisualComparisonListQueryDto(), {
      result,
      reviewStatus: VisualComparisonReviewStatus.PENDING,
      page: 2,
      pageSize: 10,
      sortBy: "changePercentage",
      sortOrder: "asc",
    });

    await service.list(user, query);

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        website: { workspace: { memberships: { some: { userId: user.id } } } },
        result: { in: values },
        reviewStatus: VisualComparisonReviewStatus.PENDING,
      }),
      orderBy: [{ changePercentage: "asc" }, { id: "desc" }],
      skip: 10,
      take: 10,
    }));
    expect(count).toHaveBeenCalledWith({ where: findMany.mock.calls[0]?.[0].where });
  });

  it("keeps an approved first-capture candidate available as the comparison's history entry", async () => {
    const baselineFindFirst = jest.fn().mockResolvedValue({ id: "baseline-id", version: 1, status: "ACTIVE" });
    const service = new VisualComparisonsService({
      visualComparison: { findFirst: jest.fn().mockResolvedValue(comparisonRecord()) },
      baseline: { findFirst: baselineFindFirst },
    } as unknown as PrismaService, { downloadUrl: jest.fn() } as never);

    const response = await service.get(user, "comparison-id");

    expect(response.comparison.candidateBaseline).toEqual({ id: "baseline-id", version: 1, status: "ACTIVE" });
    expect(baselineFindFirst).toHaveBeenCalledWith({
      where: { screenshotId: "actual-screenshot-id" },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      select: { id: true, version: true, status: true },
    });
  });

  it("does not expose a comparison detail to a non-member", async () => {
    const baselineFindFirst = jest.fn();
    const service = new VisualComparisonsService({
      visualComparison: { findFirst: jest.fn().mockResolvedValue(null) },
      baseline: { findFirst: baselineFindFirst },
    } as unknown as PrismaService, { downloadUrl: jest.fn() } as never);

    await expect(service.get(user, "comparison-id")).rejects.toBeInstanceOf(NotFoundException);
    expect(baselineFindFirst).not.toHaveBeenCalled();
  });
});

function comparisonRecord() {
  const deletedAt = new Date("2026-12-01T00:00:00.000Z");
  return {
    id: "comparison-id",
    websiteId: "website-id",
    websitePageId: "page-id",
    viewportId: "viewport-id",
    monitoringJobId: "job-id",
    baselineId: null,
    actualScreenshotId: "actual-screenshot-id",
    diffScreenshotId: null,
    overlayScreenshotId: null,
    result: ComparisonResult.NO_BASELINE,
    reviewStatus: VisualComparisonReviewStatus.BASELINE_ACCEPTED,
    reviewedAt: deletedAt,
    changedPixels: null,
    totalPixels: null,
    comparedPixels: null,
    changePercentage: null,
    alertThresholdPercent: 0.5,
    pixelThreshold: 0.1,
    comparisonDurationMs: 0,
    boundingBoxes: [],
    boundingBoxesTruncated: false,
    errorCode: null,
    errorSummary: null,
    completedAt: deletedAt,
    website: { id: "website-id", name: "Example", rootUrl: "https://example.test" },
    websitePage: { id: "page-id", name: "Home", url: "https://example.test" },
    viewport: { id: "viewport-id", name: "Desktop", key: "desktop", width: 1440, height: 900, deviceScaleFactor: 1 },
    baseline: null,
    actualScreenshot: { id: "actual-screenshot-id", width: 1440, height: 900, capturedAt: deletedAt, storageDeletedAt: deletedAt },
    diffScreenshot: null,
    overlayScreenshot: null,
    monitoringJob: { captureConfig: {} },
  };
}

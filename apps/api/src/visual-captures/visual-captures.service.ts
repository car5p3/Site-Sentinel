import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  MonitoringJobStatus,
  MonitoringJobType,
  Prisma,
  PrismaService,
} from "@sitesentinel/database";
import { OutboundUrlValidationError } from "@sitesentinel/monitoring";
import type { AuthenticatedUser } from "../auth/auth.types";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { ManualCheckRateLimitService } from "../security/resource-limits.service";
import { VisualCaptureQueueService } from "./visual-capture-queue.service";
import type { RunVisualCheckDto } from "./dto/run-visual-check.dto";
import {
  VISUAL_CAPTURE_QUEUE,
  type VisualComparisonBoundingBox,
  type VisualComparisonResult,
} from "@sitesentinel/shared-types";

const queueName = VISUAL_CAPTURE_QUEUE;

@Injectable()
export class VisualCapturesService {
  private readonly logger = new Logger(VisualCapturesService.name);
  private readonly maximumNavigationTimeoutMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: VisualCaptureQueueService,
    private readonly urlSecurity: OutboundUrlSecurityService,
    private readonly manualRateLimit: ManualCheckRateLimitService,
    config: ConfigService,
  ) {
    this.maximumNavigationTimeoutMs = Number(
      config.get<string>("BROWSER_NAVIGATION_TIMEOUT_MS", "30000"),
    );
  }

  async run(
    user: AuthenticatedUser,
    websiteId: string,
    pageId: string,
    input: RunVisualCheckDto,
  ) {
    const page = await this.findAuthorizedPage(
      user.id,
      websiteId,
      pageId,
      true,
    );
    if (
      !page.website.authorizationAcknowledgedAt ||
      !page.website.authorizationRecord
    ) {
      throw new ForbiddenException(
        "Written website authorization must be acknowledged before capture.",
      );
    }
    if (!page.enabled)
      throw new ConflictException(
        "This website page is paused. Resume it before running a visual check.",
      );
    if (!page.monitorConfig)
      throw new ConflictException(
        "Configure at least one viewport for this page before running a visual check.",
      );

    await this.manualRateLimit.assertAllowed(user.id, "monitoring-check");

    try {
      const root = await this.urlSecurity.validate(page.website.rootUrl);
      const target = await this.urlSecurity.validate(page.url);
      this.urlSecurity.assertWithinWebsiteScope(root.url.href, target.url.href);
    } catch (error) {
      throw new BadRequestException(
        error instanceof OutboundUrlValidationError
          ? error.message
          : "The registered page no longer passes public URL and scope validation.",
      );
    }

    const configured = page.monitorConfig.viewports.map(
      ({ viewport }) => viewport,
    );
    const requestedIds = input.viewportIds ?? configured.map(({ id }) => id);
    if (
      !requestedIds.length ||
      requestedIds.some(
        (id) => !configured.some((viewport) => viewport.id === id),
      )
    ) {
      throw new BadRequestException(
        "Select one or more viewports already configured for this page.",
      );
    }
    const activeJob = await this.prisma.monitoringJob.findFirst({
      where: {
        websitePageId: pageId,
        type: MonitoringJobType.VISUAL,
        queueName,
        status: {
          in: [MonitoringJobStatus.PENDING, MonitoringJobStatus.RUNNING, MonitoringJobStatus.RETRYING, MonitoringJobStatus.QUEUED, MonitoringJobStatus.ACTIVE],
        },
      },
      select: { id: true },
    });
    if (activeJob)
      throw new ConflictException(
        "A visual check is already queued or running for this page.",
      );

    const captureConfig: Prisma.InputJsonObject = {
      version: 1,
      pageUrl: page.url,
      authorizedRootUrl: page.website.rootUrl,
      timezoneId: page.website.monitoringTimezone,
      fullPage: page.monitorConfig.fullPage,
      waitUntil: page.monitorConfig.waitUntil,
      navigationTimeoutMs: Math.min(
        page.monitorConfig.timeoutMs,
        this.maximumNavigationTimeoutMs,
      ),
      readinessSelector: page.monitorConfig.readinessSelector,
      pixelThreshold: page.monitorConfig.pixelThreshold,
      alertThresholdPercent: page.monitorConfig.diffThreshold * 100,
      dynamicMaskSelectors: page.ignoreRegions
        .filter(({ enabled }) => enabled)
        .flatMap(({ selector }) => (selector ? [selector] : [])),
      consentBannerSelectors: page.monitorConfig.consentBannerSelectors,
      captureConfigHash: page.monitorConfig.captureConfigHash,
      viewports: configured
        .filter(({ id }) => requestedIds.includes(id))
        .map((viewport) => ({
          id: viewport.id,
          key: viewport.key,
          name: viewport.name,
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          isMobile: viewport.isMobile,
          hasTouch: viewport.hasTouch,
        })),
      responseResults: [],
    };

    const job = await this.prisma.monitoringJob.create({
      data: {
        workspaceId: page.website.workspaceId,
        websiteId,
        websitePageId: pageId,
        type: MonitoringJobType.VISUAL,
        status: MonitoringJobStatus.PENDING,
        queueName,
        scheduledFor: new Date(),
        maxAttempts: 3,
        requestedById: user.id,
        captureConfig,
      },
      select: { id: true, status: true, createdAt: true, maxAttempts: true },
    });
    try {
      await this.queue.enqueue(job.id);
    } catch (error) {
      this.logger.warn(
        `Visual capture queue rejected job ${job.id}: ${error instanceof Error ? error.name : "unknown error"}`,
      );
      await this.prisma.monitoringJob.update({
        where: { id: job.id },
        data: {
          status: MonitoringJobStatus.FAILED,
          errorCode: "QUEUE_UNAVAILABLE",
          errorSummary:
            "The screenshot job could not be queued. Try again when the worker queue is available.",
          finishedAt: new Date(),
        },
      });
      throw new ServiceUnavailableException(
        "The visual capture queue is unavailable. Try again shortly.",
      );
    }
    return {
      jobId: job.id,
      status: job.status,
      queuedAt: job.createdAt.toISOString(),
      maxAttempts: job.maxAttempts,
    };
  }

  async history(user: AuthenticatedUser, websiteId: string, pageId: string) {
    await this.findAuthorizedPage(user.id, websiteId, pageId, false);
    const jobs = await this.prisma.monitoringJob.findMany({
      where: {
        websiteId,
        websitePageId: pageId,
        type: MonitoringJobType.VISUAL,
        queueName,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 20,
      select: {
        id: true,
        status: true,
        attemptCount: true,
        maxAttempts: true,
        errorCode: true,
        errorSummary: true,
        durationMs: true,
        createdAt: true,
        startedAt: true,
        finishedAt: true,
        captureConfig: true,
        screenshots: {
          where: { storageDeletedAt: null },
          orderBy: { capturedAt: "desc" },
          select: {
            id: true,
            viewportId: true,
            width: true,
            height: true,
            byteSize: true,
            capturedAt: true,
            purpose: true,
            storageDeletedAt: true,
          },
        },
        visualComparisons: {
          orderBy: { completedAt: "desc" },
          select: {
            id: true,
            baselineId: true,
            actualScreenshotId: true,
            diffScreenshotId: true,
            overlayScreenshotId: true,
            result: true,
            totalPixels: true,
            comparedPixels: true,
            ignoredPixels: true,
            changedPixels: true,
            changePercentage: true,
            pixelThreshold: true,
            alertThresholdPercent: true,
            comparisonDurationMs: true,
            boundingBoxes: true,
            boundingBoxesTruncated: true,
            errorCode: true,
            errorSummary: true,
            completedAt: true,
            diffScreenshot: { select: { storageDeletedAt: true } },
            overlayScreenshot: { select: { storageDeletedAt: true } },
          },
        },
      },
    });
    return {
      jobs: jobs.map((job) => {
        const { screenshots, visualComparisons, ...jobSummary } = job;
        return {
          ...jobSummary,
          createdAt: jobSummary.createdAt.toISOString(),
          startedAt: jobSummary.startedAt?.toISOString() ?? null,
          finishedAt: jobSummary.finishedAt?.toISOString() ?? null,
          screenshots: screenshots.map((screenshot) => ({
            ...screenshot,
            byteSize: screenshot.byteSize.toString(),
            capturedAt: screenshot.capturedAt.toISOString(),
            storageDeletedAt:
              screenshot.storageDeletedAt?.toISOString() ?? null,
          })),
          comparisons: visualComparisons.map((comparison) => ({
            id: comparison.id,
            baselineId: comparison.baselineId,
            actualScreenshotId: comparison.actualScreenshotId,
            diffScreenshotId: comparison.diffScreenshotId,
            overlayScreenshotId: comparison.overlayScreenshotId,
            diffScreenshotAvailable:
              comparison.diffScreenshot?.storageDeletedAt === null,
            overlayScreenshotAvailable:
              comparison.overlayScreenshot?.storageDeletedAt === null,
            result: normalizeComparisonResult(comparison.result),
            totalPixels: comparison.totalPixels?.toString() ?? null,
            comparedPixels: comparison.comparedPixels?.toString() ?? null,
            ignoredPixels: comparison.ignoredPixels?.toString() ?? null,
            changedPixels: comparison.changedPixels?.toString() ?? null,
            changePercentage: comparison.changePercentage,
            pixelThreshold: comparison.pixelThreshold,
            alertThresholdPercent: comparison.alertThresholdPercent,
            comparisonDurationMs: comparison.comparisonDurationMs,
            boundingBoxes: serializeBoundingBoxes(comparison.boundingBoxes),
            boundingBoxesTruncated: comparison.boundingBoxesTruncated,
            errorCode: comparison.errorCode,
            errorSummary: comparison.errorSummary,
            completedAt: comparison.completedAt.toISOString(),
          })),
        };
      }),
    };
  }

  private async findAuthorizedPage(
    userId: string,
    websiteId: string,
    pageId: string,
    write: boolean,
  ) {
    const page = await this.prisma.websitePage.findFirst({
      where: {
        id: pageId,
        websiteId,
        website: { workspace: { memberships: { some: { userId } } } },
      },
      include: {
        website: {
          select: {
            id: true,
            workspaceId: true,
            rootUrl: true,
            monitoringTimezone: true,
            status: true,
            authorizationRecord: true,
            authorizationAcknowledgedAt: true,
          },
        },
        monitorConfig: {
          include: { viewports: { include: { viewport: true } } },
        },
        ignoreRegions: {
          where: { enabled: true },
          select: { selector: true, enabled: true },
        },
      },
    });
    if (!page) throw new NotFoundException("Website page not found.");
    if (write) {
      const membership = await this.prisma.workspaceMembership.findUnique({
        where: {
          workspaceId_userId: { workspaceId: page.website.workspaceId, userId },
        },
        select: { role: true },
      });
      if (!membership || membership.role === "VIEWER")
        throw new ForbiddenException(
          "You have read-only access to this website.",
        );
    }
    return page;
  }
}

function normalizeComparisonResult(result: string): VisualComparisonResult {
  if (result === "NO_CHANGE") return "UNCHANGED";
  if (result === "CHANGES_DETECTED") return "CHANGED";
  if (result === "ERROR") return "COMPARISON_FAILED";
  return result as VisualComparisonResult;
}

function serializeBoundingBoxes(
  value: Prisma.JsonValue,
): VisualComparisonBoundingBox[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const box = entry as {
      x?: unknown;
      y?: unknown;
      width?: unknown;
      height?: unknown;
    };
    if (
      ![box.x, box.y, box.width, box.height].every(
        (coordinate) =>
          typeof coordinate === "number" && Number.isSafeInteger(coordinate),
      ) ||
      (box.width as number) <= 0 ||
      (box.height as number) <= 0
    )
      return [];
    return [
      {
        x: box.x as number,
        y: box.y as number,
        width: box.width as number,
        height: box.height as number,
      },
    ];
  });
}

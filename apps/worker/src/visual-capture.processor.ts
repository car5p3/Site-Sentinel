import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import { Job } from "bullmq";
import { ComparisonResult, IncidentSeverity, IncidentType, MonitoringJobStatus, MonitoringJobType, Prisma, PrismaService } from "@sitesentinel/database";
import { openOrRecordIncident, resolveIncident, signInternalRequest } from "@sitesentinel/monitoring";
import { comparePngImages, noBaselineComparison, type IgnoreRectangle, type VisualComparisonOutput } from "@sitesentinel/visual-comparison";
import type { BrowserCaptureErrorResponse, BrowserCaptureMetadata, BrowserCaptureRequest, VisualCaptureQueuePayload, VisualComparisonEventPayload, VisualComparisonWorkPayload } from "@sitesentinel/shared-types";
import { VisualComparisonEventsPublisher } from "./visual-comparison-events.publisher";
import { VisualComparisonQueueClient } from "./visual-comparison-queue.client";

interface CaptureSnapshot {
  version: number;
  pageUrl: string;
  authorizedRootUrl: string;
  timezoneId: string;
  fullPage: boolean;
  waitUntil: BrowserCaptureRequest["waitUntil"];
  navigationTimeoutMs: number;
  readinessSelector: string | null;
  pixelThreshold: number;
  alertThresholdPercent: number;
  dynamicMaskSelectors: string[];
  consentBannerSelectors: string[];
  captureConfigHash: string;
  viewports: BrowserCaptureRequest["viewport"][];
  responseResults?: Prisma.InputJsonObject[];
}

class VisualCaptureProcessingError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "VisualCaptureProcessingError"; }
}

@Injectable()
export class VisualCaptureProcessor {
  private readonly logger = new Logger(VisualCaptureProcessor.name);
  private readonly browserServiceUrl: string;
  private readonly browserServiceToken: string;
  private readonly workerToken: string;
  private readonly workerApiUrl: string;
  private readonly webOrigin: string;
  private readonly captureTimeoutMs: number;
  private readonly nodeEnvironment: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
    private readonly comparisonEvents: VisualComparisonEventsPublisher,
    private readonly comparisonQueue: VisualComparisonQueueClient,
  ) {
    this.browserServiceUrl = this.requiredUrl(config.get<string>("BROWSER_SERVICE_URL", "http://127.0.0.1:4080"), "BROWSER_SERVICE_URL");
    this.nodeEnvironment = config.get<string>("NODE_ENV", "development");
    this.browserServiceToken = this.requiredSecret(config.get<string>("BROWSER_SERVICE_TOKEN"), "BROWSER_SERVICE_TOKEN");
    this.workerToken = this.requiredSecret(config.get<string>("WORKER_INTERNAL_TOKEN"), "WORKER_INTERNAL_TOKEN");
    this.workerApiUrl = this.requiredUrl(config.get<string>("WORKER_API_URL", config.get<string>("API_INTERNAL_URL", "http://127.0.0.1:4000/api/v1")), "WORKER_API_URL");
    this.webOrigin = config.get<string>("WEB_ORIGIN", "http://localhost:3000");
    this.captureTimeoutMs = Number(config.get<string>("BROWSER_CAPTURE_TIMEOUT_MS", "90000"));
    if (!Number.isInteger(this.captureTimeoutMs) || this.captureTimeoutMs < 10_000 || this.captureTimeoutMs > 180_000) throw new Error("BROWSER_CAPTURE_TIMEOUT_MS is invalid.");
  }

  async process(queueJob: Job<VisualCaptureQueuePayload>): Promise<void> {
    const monitoringJobId = queueJob.data.monitoringJobId;
    const job = await this.prisma.monitoringJob.findUnique({
      where: { id: monitoringJobId },
      include: {
        requestedBy: true,
        websitePage: { include: { website: { select: { id: true, rootUrl: true, monitoringTimezone: true, authorizationRecord: true, authorizationAcknowledgedAt: true } } } },
      },
    });
    if (!job || job.type !== MonitoringJobType.VISUAL || job.status === MonitoringJobStatus.COMPLETED || job.status === MonitoringJobStatus.CANCELLED) return;

    const startedAt = Date.now();
    const attemptCount = queueJob.attemptsMade + 1;
    await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.RUNNING, startedAt: new Date(), attemptCount, workerId: currentWorkerId(), errorCode: null, errorSummary: null } });
    try {
      const snapshot = this.captureSnapshot(job.captureConfig);
      if (!job.requestedBy || !job.websitePage || !job.websitePage.website?.authorizationAcknowledgedAt || !job.websitePage.website.authorizationRecord) {
        throw new VisualCaptureProcessingError("AUTHORIZATION_REVOKED", "Website authorization is no longer active for this capture.");
      }
      if (!job.websitePage.enabled || job.websitePage.url !== snapshot.pageUrl || job.websitePage.website.rootUrl !== snapshot.authorizedRootUrl) {
        await this.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: MonitoringJobStatus.CANCELLED, errorCode: "CAPTURE_SCOPE_CHANGED", errorSummary: "The page was paused or its authorized URL changed after this capture was queued.", finishedAt: new Date(), durationMs: Date.now() - startedAt } });
        return;
      }
      const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: job.workspaceId, userId: job.requestedBy.id } }, select: { role: true } });
      if (!membership || membership.role === "VIEWER") throw new VisualCaptureProcessingError("AUTHORIZATION_REVOKED", "Workspace access changed before this capture could run.");
      if (!snapshot.viewports.length || snapshot.viewports.length > 8) throw new VisualCaptureProcessingError("INVALID_CAPTURE_CONFIG", "The stored viewport selection is invalid.");

      const responseResults: Prisma.InputJsonObject[] = [];
      for (const viewport of snapshot.viewports) {
        const existing = await this.prisma.screenshot.findFirst({
          where: { monitoringJobId: job.id, websitePageId: job.websitePageId!, viewportId: viewport.id, storageDeletedAt: null },
          select: { id: true, width: true, height: true, capturedAt: true, byteSize: true, maskedRegions: true },
        });
        let screenshotId: string;
        let width: number;
        let height: number;
        let capturedAt: string;
        let byteSize: string;
        let maskedRegions: IgnoreRectangle[];
        let alreadyStored: boolean;
        if (existing) {
          screenshotId = existing.id;
          width = existing.width;
          height = existing.height;
          capturedAt = existing.capturedAt.toISOString();
          byteSize = existing.byteSize.toString();
          maskedRegions = this.readMaskedRegions(existing.maskedRegions);
          alreadyStored = true;
        } else {
          const captureRequest: BrowserCaptureRequest = {
            url: snapshot.pageUrl,
            authorizedRootUrl: snapshot.authorizedRootUrl,
            viewport,
            fullPage: snapshot.fullPage,
            timezoneId: snapshot.timezoneId,
            waitUntil: snapshot.waitUntil,
            navigationTimeoutMs: snapshot.navigationTimeoutMs,
            readinessSelector: snapshot.readinessSelector,
            dynamicMaskSelectors: snapshot.dynamicMaskSelectors,
            consentBannerSelectors: snapshot.consentBannerSelectors,
          };
          const result = await this.capture(captureRequest);
          const stored = await this.storeScreenshot(job.id, viewport.id, result.metadata, result.png);
          screenshotId = stored.screenshot.id;
          width = stored.screenshot.width;
          height = stored.screenshot.height;
          capturedAt = result.metadata.capturedAt;
          byteSize = stored.screenshot.byteSize;
          maskedRegions = result.metadata.maskedRegions;
          alreadyStored = stored.alreadyStored;
        }
        const comparison = await this.comparisonQueue.compare({
          monitoringJobId: job.id,
          workspaceId: job.workspaceId,
          websiteId: job.websiteId,
          websitePageId: job.websitePageId!,
          viewportId: viewport.id,
          requestedById: job.requestedBy.id,
          screenshotId,
          captureConfigHash: snapshot.captureConfigHash,
          captureConfig: this.viewportCaptureConfig(snapshot, viewport),
          pixelThreshold: snapshot.pixelThreshold,
          alertThresholdPercent: snapshot.alertThresholdPercent,
          maskedRegions,
        });
        responseResults.push({ viewportId: viewport.id, screenshotId, width, height, capturedAt, byteSize, alreadyStored, comparison });
        await queueJob.updateProgress({ completedViewports: responseResults.length, totalViewports: snapshot.viewports.length });
      }

      const resultConfig: Prisma.InputJsonObject = {
        version: snapshot.version,
        pageUrl: snapshot.pageUrl,
        authorizedRootUrl: snapshot.authorizedRootUrl,
        timezoneId: snapshot.timezoneId,
        fullPage: snapshot.fullPage,
        waitUntil: snapshot.waitUntil,
        navigationTimeoutMs: snapshot.navigationTimeoutMs,
        readinessSelector: snapshot.readinessSelector,
        pixelThreshold: snapshot.pixelThreshold,
        alertThresholdPercent: snapshot.alertThresholdPercent,
        dynamicMaskSelectors: snapshot.dynamicMaskSelectors,
        consentBannerSelectors: snapshot.consentBannerSelectors,
        captureConfigHash: snapshot.captureConfigHash,
        viewports: snapshot.viewports.map((viewport) => ({ ...viewport })),
        responseResults,
      };
      await this.prisma.monitoringJob.update({
        where: { id: job.id },
        data: { status: MonitoringJobStatus.COMPLETED, finishedAt: new Date(), durationMs: Date.now() - startedAt, captureConfig: resultConfig, errorCode: null, errorSummary: null },
      });
    } catch (error) {
      const classified = this.classify(error);
      const maximumAttempts = queueJob.opts.attempts ?? job.maxAttempts;
      const isFinalAttempt = attemptCount >= maximumAttempts;
      await this.prisma.monitoringJob.update({
        where: { id: job.id },
        data: {
          status: isFinalAttempt ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING,
          workerId: currentWorkerId(),
          errorCode: classified.code,
          errorSummary: classified.message,
          ...(isFinalAttempt ? { finishedAt: new Date(), durationMs: Date.now() - startedAt } : {}),
        },
      });
      this.logger.warn(JSON.stringify({ event: "monitoring_job_failed", monitoringJobId: job.id, type: MonitoringJobType.VISUAL, attempt: attemptCount, maxAttempts: maximumAttempts, status: isFinalAttempt ? MonitoringJobStatus.FAILED : MonitoringJobStatus.RETRYING, errorCode: classified.code, workerId: currentWorkerId() }));
      throw classified;
    }
  }

  async processComparison(input: VisualComparisonWorkPayload): Promise<Prisma.InputJsonObject> {
    return this.compareAndPersist({
      jobId: input.monitoringJobId,
      workspaceId: input.workspaceId,
      websiteId: input.websiteId,
      websitePageId: input.websitePageId,
      viewportId: input.viewportId,
      requestedById: input.requestedById,
      screenshotId: input.screenshotId,
      captureConfigHash: input.captureConfigHash,
      captureConfig: input.captureConfig as Prisma.InputJsonObject,
      pixelThreshold: input.pixelThreshold,
      alertThresholdPercent: input.alertThresholdPercent,
      maskedRegions: input.maskedRegions as IgnoreRectangle[],
    });
  }

  private async compareAndPersist(input: {
    jobId: string;
    workspaceId: string;
    websiteId: string;
    websitePageId: string;
    viewportId: string;
    requestedById: string;
    screenshotId: string;
    captureConfigHash: string;
    captureConfig: Prisma.InputJsonObject;
    pixelThreshold: number;
    alertThresholdPercent: number;
    maskedRegions: IgnoreRectangle[];
  }): Promise<Prisma.InputJsonObject> {
    const existing = await this.prisma.visualComparison.findUnique({
      where: { monitoringJobId_actualScreenshotId: { monitoringJobId: input.jobId, actualScreenshotId: input.screenshotId } },
    });
    if (existing) {
      if (isBaselineCandidateResult(existing.result)) await this.ensurePendingBaseline(input);
      if (existing.result === ComparisonResult.CHANGED && existing.baselineId && existing.changedPixels !== null && existing.changePercentage !== null) {
        await this.publishChange(input, {
          id: existing.id,
          baselineId: existing.baselineId,
          changedPixels: existing.changedPixels,
          changePercentage: existing.changePercentage,
          alertThresholdPercent: existing.alertThresholdPercent,
          completedAt: existing.completedAt,
        });
      }
      return this.comparisonPayload(existing);
    }

    const baseline = await this.prisma.baseline.findFirst({
      where: {
        websitePageId: input.websitePageId,
        viewportId: input.viewportId,
        captureConfigHash: input.captureConfigHash,
        status: "ACTIVE",
        screenshot: { storageDeletedAt: null },
      },
      orderBy: [{ version: "desc" }, { approvedAt: "desc" }],
      select: { id: true, screenshotId: true, screenshot: { select: { storageKey: true } } },
    });

    let outcome: VisualComparisonOutput;
    if (!baseline) {
      outcome = noBaselineComparison(input.pixelThreshold, input.alertThresholdPercent);
    } else {
      try {
        const [baselinePng, currentPng] = await Promise.all([
          this.downloadComparisonInput(input, baseline.screenshotId, "baseline"),
          this.downloadComparisonInput(input, input.screenshotId, "current"),
        ]);
        outcome = comparePngImages(baselinePng, currentPng, {
          pixelThreshold: input.pixelThreshold,
          alertThresholdPercent: input.alertThresholdPercent,
          ignoredRegions: input.maskedRegions,
        });
      } catch {
        outcome = this.comparisonFailure(input, "COMPARISON_INPUT_UNAVAILABLE", "A private screenshot required for comparison could not be read.");
      }
    }

    const comparisonId = stableUuid(`sitesentinel-visual-comparison:${input.jobId}:${input.screenshotId}`);
    let differenceScreenshotId: string | null = null;
    let overlayScreenshotId: string | null = null;
    if (outcome.differencePng) {
      differenceScreenshotId = await this.uploadComparisonArtifact(input, comparisonId, "difference", outcome.differencePng);
      if (outcome.overlayPng) overlayScreenshotId = await this.uploadComparisonArtifact(input, comparisonId, "overlay", outcome.overlayPng);
    }

    const completedAt = new Date();
    const { record } = await this.prisma.$transaction(async (tx) => {
      const savedComparison = await tx.visualComparison.create({ data: {
        id: comparisonId,
        websiteId: input.websiteId,
        websitePageId: input.websitePageId,
        viewportId: input.viewportId,
        monitoringJobId: input.jobId,
        baselineId: baseline?.id ?? null,
        actualScreenshotId: input.screenshotId,
        diffScreenshotId: differenceScreenshotId,
        overlayScreenshotId,
        result: outcome.result as ComparisonResult,
        totalPixels: outcome.totalPixels === null ? null : BigInt(outcome.totalPixels),
        comparedPixels: outcome.comparedPixels === null ? null : BigInt(outcome.comparedPixels),
        ignoredPixels: outcome.ignoredPixels === null ? null : BigInt(outcome.ignoredPixels),
        changedPixels: outcome.changedPixels === null ? null : BigInt(outcome.changedPixels),
        changedRatio: outcome.changePercentage === null ? null : outcome.changePercentage / 100,
        changePercentage: outcome.changePercentage,
        pixelThreshold: input.pixelThreshold,
        alertThresholdPercent: input.alertThresholdPercent,
        comparisonDurationMs: outcome.comparisonDurationMs,
        boundingBoxes: outcome.boundingBoxes as unknown as Prisma.InputJsonValue,
        boundingBoxesTruncated: outcome.boundingBoxesTruncated,
        summary: this.summaryJson(outcome),
        errorCode: outcome.errorCode,
        errorSummary: outcome.errorSummary,
        completedAt,
      } });
      const visualKey = `visual-change:page:${input.websitePageId}:viewport:${input.viewportId}:config:${input.captureConfigHash}`;
      const sizeKey = `screenshot-size-mismatch:page:${input.websitePageId}:viewport:${input.viewportId}:config:${input.captureConfigHash}`;
      if (outcome.result === ComparisonResult.CHANGED && baseline && outcome.thresholdExceeded) {
        await openOrRecordIncident(tx, {
          workspaceId: input.workspaceId, websiteId: input.websiteId, websitePageId: input.websitePageId,
          type: IncidentType.VISUAL_CHANGE, severity: (outcome.changePercentage ?? 0) >= 10 ? IncidentSeverity.HIGH : IncidentSeverity.MEDIUM,
          dedupeKey: visualKey, eventKey: `visual-change:${savedComparison.id}`,
          title: "Visual change detected", summary: `A ${outcome.changePercentage?.toFixed(2) ?? "0.00"}% visual difference exceeded the configured alert threshold.`,
          detailsText: `${outcome.changedPixels ?? 0} pixels changed; alert threshold is ${input.alertThresholdPercent}%.`, detectedAt: completedAt,
          monitoringJobId: input.jobId, visualComparisonId: savedComparison.id, screenshotId: input.screenshotId,
          details: { changedPixels: outcome.changedPixels, changePercentage: outcome.changePercentage, alertThresholdPercent: input.alertThresholdPercent } as Prisma.InputJsonObject,
        });
      } else if (outcome.result === ComparisonResult.SIZE_MISMATCH) {
        await openOrRecordIncident(tx, {
          workspaceId: input.workspaceId, websiteId: input.websiteId, websitePageId: input.websitePageId,
          type: IncidentType.SCREENSHOT_SIZE_MISMATCH, severity: IncidentSeverity.MEDIUM,
          dedupeKey: sizeKey, eventKey: `screenshot-size-mismatch:${savedComparison.id}`,
          title: "Screenshot dimensions changed", summary: "The new screenshot dimensions do not match the active baseline.",
          detailsText: outcome.errorSummary ?? "The screenshot size is incompatible with the active baseline.", detectedAt: completedAt,
          monitoringJobId: input.jobId, visualComparisonId: savedComparison.id, screenshotId: input.screenshotId,
          details: { comparisonResult: outcome.result, baselineId: baseline?.id ?? null } as Prisma.InputJsonObject,
        });
        await resolveIncident(tx, { dedupeKey: visualKey, eventKey: `visual-cleared-by-size:${savedComparison.id}`, resolvedAt: completedAt, summary: "A screenshot dimension mismatch replaced the previous pixel difference condition.", monitoringJobId: input.jobId, visualComparisonId: savedComparison.id, screenshotId: input.screenshotId });
      } else if (outcome.result === ComparisonResult.UNCHANGED || outcome.result === ComparisonResult.WITHIN_TOLERANCE) {
        await resolveIncident(tx, { dedupeKey: visualKey, eventKey: `visual-recovered:${savedComparison.id}`, resolvedAt: completedAt, summary: "The visual comparison is now within the configured tolerance.", monitoringJobId: input.jobId, visualComparisonId: savedComparison.id, screenshotId: input.screenshotId });
        await resolveIncident(tx, { dedupeKey: sizeKey, eventKey: `size-recovered:${savedComparison.id}`, resolvedAt: completedAt, summary: "Screenshot dimensions match the active baseline again.", monitoringJobId: input.jobId, visualComparisonId: savedComparison.id, screenshotId: input.screenshotId });
      }
      if (isBaselineCandidateResult(outcome.result)) await this.ensurePendingBaseline(input, tx);
      return { record: savedComparison };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (outcome.result === "CHANGED" && baseline && outcome.thresholdExceeded && outcome.changedPixels !== null && outcome.changePercentage !== null) {
      await this.publishChange(input, {
        id: record.id,
        baselineId: baseline.id,
        changedPixels: BigInt(outcome.changedPixels),
        changePercentage: outcome.changePercentage,
        alertThresholdPercent: input.alertThresholdPercent,
        completedAt,
      });
    }
    return this.comparisonPayload(record);
  }

  private async ensurePendingBaseline(
    input: { websitePageId: string; viewportId: string; screenshotId: string; captureConfigHash: string; captureConfig: Prisma.InputJsonObject },
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    const create = async (tx: Prisma.TransactionClient) => {
      const lockKey = `sitesentinel-baseline:${input.websitePageId}:${input.viewportId}:${input.captureConfigHash}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      const existing = await tx.baseline.findFirst({ where: { screenshotId: input.screenshotId, captureConfigHash: input.captureConfigHash }, select: { id: true } });
      if (existing) return;
      const latest = await tx.baseline.aggregate({ where: { websitePageId: input.websitePageId, viewportId: input.viewportId, captureConfigHash: input.captureConfigHash }, _max: { version: true } });
      await tx.baseline.create({ data: {
        websitePageId: input.websitePageId,
        viewportId: input.viewportId,
        screenshotId: input.screenshotId,
        captureConfigHash: input.captureConfigHash,
        captureConfig: input.captureConfig,
        version: (latest._max.version ?? 0) + 1,
        status: "PENDING",
      } });
      await tx.screenshot.update({ where: { id: input.screenshotId }, data: { purpose: "BASELINE" } });
    };
    if (transaction) await create(transaction);
    else await this.prisma.$transaction(create, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private viewportCaptureConfig(snapshot: CaptureSnapshot, viewport: BrowserCaptureRequest["viewport"]): Prisma.InputJsonObject {
    return {
      version: snapshot.version,
      pageUrl: snapshot.pageUrl,
      authorizedRootUrl: snapshot.authorizedRootUrl,
      timezoneId: snapshot.timezoneId,
      fullPage: snapshot.fullPage,
      waitUntil: snapshot.waitUntil,
      navigationTimeoutMs: snapshot.navigationTimeoutMs,
      readinessSelector: snapshot.readinessSelector,
      pixelThreshold: snapshot.pixelThreshold,
      alertThresholdPercent: snapshot.alertThresholdPercent,
      dynamicMaskSelectors: [...snapshot.dynamicMaskSelectors],
      consentBannerSelectors: [...snapshot.consentBannerSelectors],
      captureConfigHash: snapshot.captureConfigHash,
      viewports: [{ ...viewport }],
    };
  }

  private async downloadComparisonInput(
    input: { jobId: string; viewportId: string },
    screenshotId: string,
    role: "baseline" | "current",
  ): Promise<Buffer> {
    const path = `/api/v1/internal/worker/visual-captures/${input.jobId}/screenshots/${input.viewportId}/${role}/${screenshotId}/input`;
    const timestamp = String(Date.now());
    const nonce = crypto.randomUUID();
    let response: Response;
    try {
      response = await fetch(`${this.workerApiUrl}/internal/worker/visual-captures/${input.jobId}/screenshots/${input.viewportId}/${role}/${screenshotId}/input`, {
        method: "GET",
        headers: {
          accept: "image/png",
          origin: this.webOrigin,
          "x-sitesentinel-timestamp": timestamp,
          "x-sitesentinel-nonce": nonce,
          "x-sitesentinel-signature": signInternalRequest(this.workerToken, { method: "GET", path, timestamp, nonce, body: Buffer.from("\n") }),
        },
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new VisualCaptureProcessingError("COMPARISON_INPUT_UNAVAILABLE", "The private comparison input could not be reached.");
    }
    if (!response.ok) throw new VisualCaptureProcessingError("COMPARISON_INPUT_UNAVAILABLE", "The private comparison input was not available.");
    if (response.headers.get("content-type")?.split(";")[0] !== "image/png") throw new VisualCaptureProcessingError("INVALID_COMPARISON_INPUT", "The private comparison input was not a PNG image.");
    return this.readBoundedBody(response, 20 * 1024 * 1024);
  }

  private async uploadComparisonArtifact(
    input: { jobId: string; viewportId: string; screenshotId: string },
    comparisonId: string,
    kind: "difference" | "overlay",
    png: Buffer,
  ): Promise<string> {
    const path = `/api/v1/internal/worker/visual-captures/${input.jobId}/screenshots/${input.screenshotId}/${input.viewportId}/artifacts/${comparisonId}/${kind}`;
    const timestamp = String(Date.now());
    const nonce = crypto.randomUUID();
    const signedBody = Buffer.concat([Buffer.from("\n"), png]);
    let response: Response;
    try {
      response = await fetch(`${this.workerApiUrl}/internal/worker/visual-captures/${input.jobId}/screenshots/${input.screenshotId}/${input.viewportId}/artifacts/${comparisonId}/${kind}`, {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          origin: this.webOrigin,
          "x-sitesentinel-timestamp": timestamp,
          "x-sitesentinel-nonce": nonce,
          "x-sitesentinel-signature": signInternalRequest(this.workerToken, { method: "POST", path, timestamp, nonce, body: signedBody }),
        },
        body: new Uint8Array(png),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new VisualCaptureProcessingError("COMPARISON_ARTIFACT_STORAGE_FAILED", "A private comparison image could not be stored.");
    }
    if (!response.ok) throw new VisualCaptureProcessingError("COMPARISON_ARTIFACT_STORAGE_FAILED", "A private comparison image could not be stored.");
    const payload = await response.json() as { screenshot?: { id?: unknown } };
    if (typeof payload.screenshot?.id !== "string") throw new VisualCaptureProcessingError("COMPARISON_ARTIFACT_STORAGE_FAILED", "The storage API returned an invalid comparison image record.");
    return payload.screenshot.id;
  }

  private comparisonFailure(
    input: { pixelThreshold: number; alertThresholdPercent: number },
    errorCode: string,
    errorSummary: string,
  ): VisualComparisonOutput {
    return {
      result: "COMPARISON_FAILED",
      totalPixels: null,
      comparedPixels: null,
      ignoredPixels: null,
      changedPixels: null,
      changePercentage: null,
      comparisonDurationMs: 0,
      thresholdExceeded: false,
      pixelThreshold: input.pixelThreshold,
      alertThresholdPercent: input.alertThresholdPercent,
      boundingBoxes: [],
      boundingBoxesTruncated: false,
      errorCode,
      errorSummary,
      baselineWidth: null,
      baselineHeight: null,
      currentWidth: null,
      currentHeight: null,
    };
  }

  private summaryJson(outcome: VisualComparisonOutput): Prisma.InputJsonObject {
    return {
      result: outcome.result,
      totalPixels: outcome.totalPixels,
      comparedPixels: outcome.comparedPixels,
      ignoredPixels: outcome.ignoredPixels,
      changedPixels: outcome.changedPixels,
      changePercentage: outcome.changePercentage,
      comparisonDurationMs: outcome.comparisonDurationMs,
      thresholdExceeded: outcome.thresholdExceeded,
      pixelThreshold: outcome.pixelThreshold,
      alertThresholdPercent: outcome.alertThresholdPercent,
      boundingBoxes: outcome.boundingBoxes as unknown as Prisma.InputJsonValue,
      boundingBoxesTruncated: outcome.boundingBoxesTruncated,
      errorCode: outcome.errorCode,
      errorSummary: outcome.errorSummary,
      baselineWidth: outcome.baselineWidth,
      baselineHeight: outcome.baselineHeight,
      currentWidth: outcome.currentWidth,
      currentHeight: outcome.currentHeight,
    };
  }

  private comparisonPayload(comparison: {
    id: string;
    result: ComparisonResult;
    baselineId: string | null;
    totalPixels: bigint | null;
    comparedPixels: bigint | null;
    ignoredPixels: bigint | null;
    changedPixels: bigint | null;
    changePercentage: number | null;
    comparisonDurationMs: number;
    errorCode: string | null;
    errorSummary: string | null;
    reviewStatus: string;
  }): Prisma.InputJsonObject {
    return {
      id: comparison.id,
      result: comparison.result,
      baselineId: comparison.baselineId,
      reviewStatus: comparison.reviewStatus,
      totalPixels: comparison.totalPixels?.toString() ?? null,
      comparedPixels: comparison.comparedPixels?.toString() ?? null,
      ignoredPixels: comparison.ignoredPixels?.toString() ?? null,
      changedPixels: comparison.changedPixels?.toString() ?? null,
      changePercentage: comparison.changePercentage,
      comparisonDurationMs: comparison.comparisonDurationMs,
      errorCode: comparison.errorCode,
      errorSummary: comparison.errorSummary,
    };
  }

  private async publishChange(
    input: { jobId: string; workspaceId: string; websiteId: string; websitePageId: string },
    comparison: { id: string; baselineId: string; changedPixels: bigint; changePercentage: number; alertThresholdPercent: number; completedAt: Date },
  ): Promise<void> {
    const event: VisualComparisonEventPayload = {
      eventId: comparison.id,
      comparisonId: comparison.id,
      monitoringJobId: input.jobId,
      workspaceId: input.workspaceId,
      websiteId: input.websiteId,
      websitePageId: input.websitePageId,
      baselineId: comparison.baselineId,
      result: "CHANGED",
      changedPixels: comparison.changedPixels.toString(),
      changePercentage: comparison.changePercentage,
      alertThresholdPercent: comparison.alertThresholdPercent,
      occurredAt: comparison.completedAt.toISOString(),
    };
    await this.comparisonEvents.publish(event);
  }

  private async capture(input: BrowserCaptureRequest): Promise<{ png: Buffer; metadata: BrowserCaptureMetadata }> {
    const path = "/v1/captures";
    const body = Buffer.from(JSON.stringify(input), "utf8");
    const timestamp = String(Date.now());
    const nonce = crypto.randomUUID();
    let response: Response;
    try {
      response = await fetch(`${this.browserServiceUrl}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-sitesentinel-timestamp": timestamp,
          "x-sitesentinel-nonce": nonce,
          "x-sitesentinel-signature": signInternalRequest(this.browserServiceToken, { method: "POST", path, timestamp, nonce, body }),
        },
        body,
        signal: AbortSignal.timeout(this.captureTimeoutMs + 5000),
      });
    } catch {
      throw new VisualCaptureProcessingError("BROWSER_UNAVAILABLE", "The isolated browser service could not be reached.");
    }
    if (!response.ok) {
      let failure: Partial<BrowserCaptureErrorResponse> = {};
      try { failure = await response.json() as Partial<BrowserCaptureErrorResponse>; } catch { /* Keep the classification generic. */ }
      throw new VisualCaptureProcessingError(typeof failure.code === "string" ? failure.code.slice(0, 120) : "BROWSER_CAPTURE_FAILED", typeof failure.message === "string" ? failure.message.slice(0, 500) : "The isolated browser rejected this capture.");
    }
    if (response.headers.get("content-type")?.split(";")[0] !== "image/png") throw new VisualCaptureProcessingError("INVALID_BROWSER_RESPONSE", "The browser service returned a non-PNG response.");
    const encodedMetadata = response.headers.get("x-sitesentinel-capture-metadata");
    if (!encodedMetadata || encodedMetadata.length > 8192) throw new VisualCaptureProcessingError("INVALID_BROWSER_RESPONSE", "The browser service omitted capture metadata.");
    let metadata: BrowserCaptureMetadata;
    try { metadata = JSON.parse(Buffer.from(encodedMetadata, "base64url").toString("utf8")) as BrowserCaptureMetadata; }
    catch { throw new VisualCaptureProcessingError("INVALID_BROWSER_RESPONSE", "The browser service returned malformed capture metadata."); }
    if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) || !Number.isInteger(metadata.durationMs) || metadata.durationMs < 0
      || typeof metadata.capturedAt !== "string" || typeof metadata.finalUrl !== "string"
      || (metadata.responseStatus !== null && !Number.isInteger(metadata.responseStatus))
      || !Array.isArray(metadata.maskedRegions) || metadata.maskedRegions.length > 128
      || metadata.maskedRegions.some((region) => !Array.isArray(region) || region.length !== 4 || region.some((value) => !Number.isFinite(value)) || region[2]! <= 0 || region[3]! <= 0)) {
      throw new VisualCaptureProcessingError("INVALID_BROWSER_RESPONSE", "The browser service returned invalid capture metadata fields.");
    }
    const png = await this.readBoundedBody(response, 20 * 1024 * 1024);
    return { png, metadata };
  }

  private async storeScreenshot(jobId: string, viewportId: string, metadata: BrowserCaptureMetadata, png: Buffer) {
    const path = `/api/v1/internal/worker/visual-captures/${jobId}/screenshots/${viewportId}`;
    const metadataText = Buffer.from(JSON.stringify(metadata), "utf8").toString("base64url");
    const signedBody = Buffer.concat([Buffer.from(metadataText, "utf8"), Buffer.from("\n"), png]);
    const timestamp = String(Date.now());
    const nonce = crypto.randomUUID();
    let response: Response;
    try {
      response = await fetch(`${this.workerApiUrl}/internal/worker/visual-captures/${jobId}/screenshots/${viewportId}`, {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          origin: this.webOrigin,
          "x-sitesentinel-capture-metadata": metadataText,
          "x-sitesentinel-timestamp": timestamp,
          "x-sitesentinel-nonce": nonce,
          "x-sitesentinel-signature": signInternalRequest(this.workerToken, { method: "POST", path, timestamp, nonce, body: signedBody }),
        },
        body: new Uint8Array(png),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new VisualCaptureProcessingError("STORAGE_API_UNAVAILABLE", "The screenshot storage API could not be reached.");
    }
    if (!response.ok) {
      let payload: { message?: string } = {};
      try { payload = await response.json() as { message?: string }; } catch { /* Use stable error text. */ }
      throw new VisualCaptureProcessingError(response.status >= 500 ? "STORAGE_API_UNAVAILABLE" : "SCREENSHOT_STORAGE_FAILED", typeof payload.message === "string" ? payload.message.slice(0, 500) : "The screenshot file could not be saved.");
    }
    return await response.json() as { screenshot: { id: string; width: number; height: number; capturedAt: string; byteSize: string }; alreadyStored: boolean };
  }

  private async readBoundedBody(response: Response, maximumBytes: number): Promise<Buffer> {
    const declaredLength = Number(response.headers.get("content-length") ?? 0);
    if (declaredLength > maximumBytes) throw new VisualCaptureProcessingError("RESOURCE_LIMIT", "The screenshot exceeds the maximum file size.");
    if (!response.body) throw new VisualCaptureProcessingError("INVALID_BROWSER_RESPONSE", "The browser service returned an empty screenshot.");
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const bytes = Buffer.from(value);
      length += bytes.length;
      if (length > maximumBytes) {
        await reader.cancel();
        throw new VisualCaptureProcessingError("RESOURCE_LIMIT", "The screenshot exceeds the maximum file size.");
      }
      chunks.push(bytes);
    }
    return Buffer.concat(chunks);
  }

  private captureSnapshot(value: Prisma.JsonValue): CaptureSnapshot {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new VisualCaptureProcessingError("INVALID_CAPTURE_CONFIG", "The capture job has no valid immutable configuration snapshot.");
    const config = value as Record<string, unknown>;
    if (config.version !== 1 || typeof config.pageUrl !== "string" || typeof config.authorizedRootUrl !== "string"
      || typeof config.timezoneId !== "string" || typeof config.fullPage !== "boolean"
      || typeof config.waitUntil !== "string" || !["load", "domcontentloaded", "networkidle", "commit"].includes(config.waitUntil)
      || !Number.isInteger(config.navigationTimeoutMs) || (config.readinessSelector !== null && typeof config.readinessSelector !== "string")
      || !Array.isArray(config.dynamicMaskSelectors) || !config.dynamicMaskSelectors.every((item) => typeof item === "string")
      || !Array.isArray(config.consentBannerSelectors) || !config.consentBannerSelectors.every((item) => typeof item === "string")
      || typeof config.captureConfigHash !== "string" || !Array.isArray(config.viewports)) {
      throw new VisualCaptureProcessingError("INVALID_CAPTURE_CONFIG", "The stored capture configuration is incomplete or invalid.");
    }
    const pixelThreshold = config.pixelThreshold ?? 0.1;
    const alertThresholdPercent = config.alertThresholdPercent ?? 0.5;
    if (typeof pixelThreshold !== "number" || !Number.isFinite(pixelThreshold) || pixelThreshold < 0 || pixelThreshold > 1
      || typeof alertThresholdPercent !== "number" || !Number.isFinite(alertThresholdPercent) || alertThresholdPercent < 0 || alertThresholdPercent > 100) {
      throw new VisualCaptureProcessingError("INVALID_CAPTURE_CONFIG", "The visual comparison thresholds are invalid.");
    }
    return { ...config, pixelThreshold, alertThresholdPercent } as unknown as CaptureSnapshot;
  }

  private readMaskedRegions(value: Prisma.JsonValue | null): IgnoreRectangle[] {
    if (value === null) return [];
    if (!Array.isArray(value) || value.length > 128 || value.some((region) => !Array.isArray(region) || region.length !== 4 || region.some((item) => typeof item !== "number" || !Number.isFinite(item)))) {
      throw new VisualCaptureProcessingError("INVALID_CAPTURE_METADATA", "The stored screenshot mask metadata is invalid.");
    }
    return value as unknown as IgnoreRectangle[];
  }

  private classify(error: unknown): VisualCaptureProcessingError {
    if (error instanceof VisualCaptureProcessingError) return error;
    if (error instanceof Error && error.name === "AbortError") return new VisualCaptureProcessingError("CAPTURE_TIMEOUT", "The capture exceeded its processing time limit.");
    return new VisualCaptureProcessingError("CAPTURE_FAILED", "The capture worker could not complete the visual check.");
  }

  private requiredSecret(value: string | undefined, name: string): string {
    if (!value || value.trim().length < 32 || /replace-with|test-only/i.test(value)) throw new Error(`${name} must be a unique secret containing at least 32 characters.`);
    if (this.nodeEnvironment === "production" && /development|dev_|test/i.test(value)) throw new Error(`${name} must not use a development or test secret in production.`);
    return value;
  }

  private requiredUrl(value: string, name: string): string {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error(`${name} must be a valid HTTP(S) URL.`); }
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`${name} must be a valid HTTP(S) URL.`);
    return value.replace(/\/$/, "");
  }
}

function currentWorkerId(): string { return `${process.env.WORKER_ID?.trim() || process.env.HOSTNAME || "worker"}:${process.pid}`.slice(0, 120); }

function isBaselineCandidateResult(result: ComparisonResult): boolean {
  return result === ComparisonResult.NO_BASELINE || result === ComparisonResult.CHANGED || result === ComparisonResult.SIZE_MISMATCH;
}

function stableUuid(input: string): string {
  const digest = createHash("sha256").update(input).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

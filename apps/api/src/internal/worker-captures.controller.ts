import { BadRequestException, Controller, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Req, StreamableFile, UseGuards } from "@nestjs/common";
import { ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import { createHash } from "node:crypto";
import { PrismaService, MonitoringJobStatus, MonitoringJobType } from "@sitesentinel/database";
import type { Request } from "express";
import type { BrowserCaptureMetadata } from "@sitesentinel/shared-types";
import { Public } from "../auth/decorators/public.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { ScreenshotStorageService } from "../storage/storage.service";
import { WorkerInternalGuard } from "./worker-internal.guard";

@ApiTags("internal worker captures")
@Controller("internal/worker/visual-captures")
@UseGuards(WorkerInternalGuard)
export class WorkerCapturesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly screenshots: ScreenshotStorageService,
    private readonly urlSecurity: OutboundUrlSecurityService,
  ) {}

  @Post(":jobId/screenshots/:viewportId")
  @HttpCode(201)
  @Public()
  @ApiConsumes("application/octet-stream")
  @ApiOperation({ summary: "Store a PNG produced by the trusted visual capture worker" })
  async storeScreenshot(
    @Param("jobId", new ParseUUIDPipe({ version: "4" })) jobId: string,
    @Param("viewportId", new ParseUUIDPipe({ version: "4" })) viewportId: string,
    @Headers("x-sitesentinel-capture-metadata") metadataHeader: string,
    @Req() request: Request,
  ) {
    if (!Buffer.isBuffer(request.body) || request.body.length < 33) throw new BadRequestException("A non-empty PNG screenshot body is required.");
    let metadata: BrowserCaptureMetadata;
    try {
      const decoded = Buffer.from(metadataHeader, "base64url").toString("utf8");
      metadata = JSON.parse(decoded) as BrowserCaptureMetadata;
    } catch {
      throw new BadRequestException("Capture metadata is malformed.");
    }
    if (!Number.isSafeInteger(metadata.width) || !Number.isSafeInteger(metadata.height) || !Number.isSafeInteger(metadata.durationMs) || metadata.durationMs < 0
      || typeof metadata.capturedAt !== "string" || Number.isNaN(Date.parse(metadata.capturedAt))
      || typeof metadata.finalUrl !== "string" || (metadata.responseStatus !== null && (!Number.isInteger(metadata.responseStatus) || metadata.responseStatus < 100 || metadata.responseStatus > 599))
      || !Array.isArray(metadata.maskedRegions) || metadata.maskedRegions.length > 128
      || metadata.maskedRegions.some((region) => !Array.isArray(region) || region.length !== 4 || region.some((value) => !Number.isFinite(value)) || region[2]! <= 0 || region[3]! <= 0 || Math.abs(region[0]!) > 12_000 || Math.abs(region[1]!) > 24_000 || region[2]! > 7_680 || region[3]! > 12_000)) {
      throw new BadRequestException("Capture metadata fields are invalid.");
    }

    const job = await this.prisma.monitoringJob.findFirst({
      where: { id: jobId, type: MonitoringJobType.VISUAL, queueName: "visual-capture", status: { in: [MonitoringJobStatus.RUNNING, MonitoringJobStatus.ACTIVE] }, requestedById: { not: null } },
      include: { requestedBy: true, websitePage: { include: { website: { select: { rootUrl: true, workspaceId: true } } } } },
    });
    if (!job || !job.requestedBy || !job.websitePage) throw new BadRequestException("The active visual capture job was not found.");
    const captureConfig = job.captureConfig && typeof job.captureConfig === "object" && !Array.isArray(job.captureConfig) ? job.captureConfig as Record<string, unknown> : {};
    const viewports = Array.isArray(captureConfig.viewports) ? captureConfig.viewports : [];
    if (!viewports.some((viewport) => Boolean(viewport && typeof viewport === "object" && (viewport as { id?: unknown }).id === viewportId))) {
      throw new BadRequestException("The viewport is not part of this queued capture configuration.");
    }
    try {
      const root = await this.urlSecurity.validate(job.websitePage.website.rootUrl);
      const final = await this.urlSecurity.validate(metadata.finalUrl);
      this.urlSecurity.assertWithinWebsiteScope(root.url.href, final.url.href);
    } catch {
      throw new BadRequestException("The final page URL failed public-network or authorized-scope validation.");
    }

    const existing = await this.prisma.screenshot.findFirst({
      where: { monitoringJobId: jobId, websitePageId: job.websitePageId!, viewportId, storageDeletedAt: null },
      select: { id: true, width: true, height: true, capturedAt: true, byteSize: true },
    });
    if (existing) return { screenshot: this.safeScreenshot(existing), alreadyStored: true };

    const user: AuthenticatedUser = {
      id: job.requestedBy.id,
      email: job.requestedBy.email,
      displayName: job.requestedBy.displayName,
      role: job.requestedBy.role,
      createdAt: job.requestedBy.createdAt.toISOString(),
    };
    const screenshot = await this.screenshots.storeScreenshot(user, {
      websiteId: job.websiteId,
      pageId: job.websitePageId!,
      viewportId,
      purpose: "ORDINARY",
      bytes: request.body,
      monitoringJobId: job.id,
      capturedAt: new Date(metadata.capturedAt),
      maskedRegions: metadata.maskedRegions,
    });
    return { screenshot: this.safeScreenshot(screenshot), alreadyStored: false };
  }

  @Get(":jobId/screenshots/:viewportId/:role/:screenshotId/input")
  @Header("Content-Type", "image/png")
  @Header("Cache-Control", "no-store")
  @Public()
  @ApiOperation({ summary: "Read an authorized comparison input PNG for the trusted visual worker" })
  async readComparisonInput(
    @Param("jobId", new ParseUUIDPipe({ version: "4" })) jobId: string,
    @Param("viewportId", new ParseUUIDPipe({ version: "4" })) viewportId: string,
    @Param("role") role: string,
    @Param("screenshotId", new ParseUUIDPipe({ version: "4" })) screenshotId: string,
  ): Promise<StreamableFile> {
    if (role !== "baseline" && role !== "current") throw new BadRequestException("The comparison input role is invalid.");
    const job = await this.prisma.monitoringJob.findFirst({
      where: { id: jobId, type: MonitoringJobType.VISUAL, queueName: "visual-capture", status: { in: [MonitoringJobStatus.RUNNING, MonitoringJobStatus.ACTIVE] } },
      select: { id: true, websiteId: true, websitePageId: true, captureConfig: true },
    });
    if (!job?.websitePageId) throw new BadRequestException("The active visual comparison job was not found.");
    const config = job.captureConfig && typeof job.captureConfig === "object" && !Array.isArray(job.captureConfig) ? job.captureConfig as Record<string, unknown> : {};
    const screenshot = role === "current"
      ? await this.prisma.screenshot.findFirst({ where: { id: screenshotId, monitoringJobId: job.id, websiteId: job.websiteId, websitePageId: job.websitePageId, viewportId, purpose: "ORDINARY", storageDeletedAt: null } })
      : await this.findApprovedBaselineScreenshot(job.websitePageId, viewportId, String(config.captureConfigHash ?? ""), screenshotId);
    if (!screenshot || screenshot.storageDeletedAt || screenshot.websiteId !== job.websiteId || screenshot.websitePageId !== job.websitePageId || screenshot.viewportId !== viewportId) {
      throw new BadRequestException("The requested comparison image is not available for this capture.");
    }
    const bytes = await this.screenshots.readStoredPng(screenshot.storageKey);
    return new StreamableFile(Buffer.from(bytes), { type: "image/png" });
  }

  @Post(":jobId/screenshots/:actualScreenshotId/:viewportId/artifacts/:comparisonId/:kind")
  @HttpCode(201)
  @Public()
  @ApiConsumes("application/octet-stream")
  @ApiOperation({ summary: "Store a private visual difference or overlay image from the trusted worker" })
  async storeComparisonArtifact(
    @Param("jobId", new ParseUUIDPipe({ version: "4" })) jobId: string,
    @Param("actualScreenshotId", new ParseUUIDPipe({ version: "4" })) actualScreenshotId: string,
    @Param("viewportId", new ParseUUIDPipe({ version: "4" })) viewportId: string,
    @Param("comparisonId", new ParseUUIDPipe({ version: "5" })) comparisonId: string,
    @Param("kind") kind: string,
    @Req() request: Request,
  ) {
    if (kind !== "difference" && kind !== "overlay") throw new BadRequestException("The comparison artifact kind is invalid.");
    if (!Buffer.isBuffer(request.body) || request.body.length < 33) throw new BadRequestException("A non-empty PNG comparison artifact is required.");
    const job = await this.prisma.monitoringJob.findFirst({
      where: { id: jobId, type: MonitoringJobType.VISUAL, queueName: "visual-capture", status: { in: [MonitoringJobStatus.RUNNING, MonitoringJobStatus.ACTIVE] }, requestedById: { not: null } },
      include: { requestedBy: true },
    });
    if (!job?.requestedBy || !job.websitePageId) throw new BadRequestException("The active visual comparison job was not found.");
    const actualScreenshot = await this.prisma.screenshot.findFirst({
      where: { id: actualScreenshotId, monitoringJobId: jobId, websiteId: job.websiteId, websitePageId: job.websitePageId, viewportId, purpose: "ORDINARY", storageDeletedAt: null },
      select: { id: true, capturedAt: true },
    });
    if (!actualScreenshot) throw new BadRequestException("The comparison artifact does not belong to this capture job and viewport.");

    const user: AuthenticatedUser = {
      id: job.requestedBy.id,
      email: job.requestedBy.email,
      displayName: job.requestedBy.displayName,
      role: job.requestedBy.role,
      createdAt: job.requestedBy.createdAt.toISOString(),
    };
    const screenshot = await this.screenshots.storeScreenshot(user, {
      websiteId: job.websiteId,
      pageId: job.websitePageId,
      viewportId,
      purpose: "DIFFERENCE",
      bytes: request.body,
      capturedAt: actualScreenshot.capturedAt,
      objectId: deterministicArtifactObjectId(comparisonId, kind),
    });
    return { screenshot: this.safeScreenshot(screenshot) };
  }

  private async findApprovedBaselineScreenshot(websitePageId: string, viewportId: string, captureConfigHash: string, screenshotId: string) {
    const baseline = await this.prisma.baseline.findFirst({
      where: { websitePageId, viewportId, captureConfigHash, screenshotId, status: "ACTIVE" },
      include: { screenshot: true },
      orderBy: { version: "desc" },
    });
    return baseline?.screenshot ?? null;
  }

  private safeScreenshot(screenshot: { id: string; width: number; height: number; capturedAt: Date; byteSize: bigint }) {
    return { id: screenshot.id, width: screenshot.width, height: screenshot.height, capturedAt: screenshot.capturedAt, byteSize: screenshot.byteSize.toString() };
  }
}

function deterministicArtifactObjectId(comparisonId: string, kind: string): string {
  const digest = createHash("sha256").update(`sitesentinel-visual-artifact:${comparisonId}:${kind}`).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

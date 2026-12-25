import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ComparisonResult, Prisma, PrismaService } from "@sitesentinel/database";
import type { AuthenticatedUser } from "../auth/auth.types";
import { ScreenshotStorageService } from "../storage/storage.service";
import type { VisualComparisonListQueryDto } from "./dto/visual-comparison.dto";

const comparisonInclude = {
  website: { select: { id: true, name: true, rootUrl: true } },
  websitePage: { select: { id: true, name: true, url: true } },
  viewport: { select: { id: true, name: true, key: true, width: true, height: true, deviceScaleFactor: true } },
  baseline: { select: { id: true, version: true, status: true, screenshot: { select: { id: true, width: true, height: true, storageDeletedAt: true } } } },
  actualScreenshot: { select: { id: true, width: true, height: true, capturedAt: true, storageDeletedAt: true } },
  diffScreenshot: { select: { id: true, width: true, height: true, storageDeletedAt: true } },
  overlayScreenshot: { select: { id: true, width: true, height: true, storageDeletedAt: true } },
  monitoringJob: { select: { captureConfig: true } },
} satisfies Prisma.VisualComparisonInclude;

@Injectable()
export class VisualComparisonsService {
  constructor(private readonly prisma: PrismaService, private readonly screenshots: ScreenshotStorageService) {}

  async list(user: AuthenticatedUser, query: VisualComparisonListQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const search = query.search?.trim();
    const where: Prisma.VisualComparisonWhereInput = {
      website: { workspace: { memberships: { some: { userId: user.id } } } },
      ...(query.result ? { result: resultFilter(query.result) } : {}),
      ...(query.reviewStatus ? { reviewStatus: query.reviewStatus } : {}),
      ...(search ? { OR: [
        { website: { name: { contains: search, mode: "insensitive" } } },
        { website: { rootUrl: { contains: search, mode: "insensitive" } } },
        { websitePage: { name: { contains: search, mode: "insensitive" } } },
        { websitePage: { url: { contains: search, mode: "insensitive" } } },
        { viewport: { name: { contains: search, mode: "insensitive" } } },
      ] } : {}),
    };
    const orderBy: Prisma.VisualComparisonOrderByWithRelationInput = query.sortBy === "changePercentage"
      ? { changePercentage: query.sortOrder ?? "desc" }
      : { completedAt: query.sortOrder ?? "desc" };
    const [rows, total] = await Promise.all([
      this.prisma.visualComparison.findMany({ where, include: comparisonInclude, orderBy: [orderBy, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.visualComparison.count({ where }),
    ]);
    return { comparisons: rows.map(serializeComparison), total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async get(user: AuthenticatedUser, comparisonId: string) {
    const comparison = await this.prisma.visualComparison.findFirst({
      where: { id: comparisonId, website: { workspace: { memberships: { some: { userId: user.id } } } } },
      include: comparisonInclude,
    });
    if (!comparison) throw new NotFoundException("Visual comparison not found.");
    const candidate = await this.prisma.baseline.findFirst({
      where: { screenshotId: comparison.actualScreenshotId },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      select: { id: true, version: true, status: true },
    });
    const [before, after, difference, overlay] = await Promise.all([
      comparison.baseline?.screenshot.storageDeletedAt === null ? this.screenshots.downloadUrl(user, comparison.websiteId, comparison.baseline.screenshot.id) : Promise.resolve(null),
      comparison.actualScreenshot.storageDeletedAt === null ? this.screenshots.downloadUrl(user, comparison.websiteId, comparison.actualScreenshot.id) : Promise.resolve(null),
      comparison.diffScreenshot?.storageDeletedAt === null ? this.screenshots.downloadUrl(user, comparison.websiteId, comparison.diffScreenshot.id) : Promise.resolve(null),
      comparison.overlayScreenshot?.storageDeletedAt === null ? this.screenshots.downloadUrl(user, comparison.websiteId, comparison.overlayScreenshot.id) : Promise.resolve(null),
    ]);
    return {
      comparison: { ...serializeComparison(comparison), candidateBaseline: candidate },
      images: { before: before?.url ?? null, after: after?.url ?? null, difference: difference?.url ?? null, overlay: overlay?.url ?? null },
    };
  }

  async acknowledge(user: AuthenticatedUser, comparisonId: string, rawNote?: string) {
    const comparison = await this.prisma.visualComparison.findFirst({ where: { id: comparisonId, website: { workspace: { memberships: { some: { userId: user.id } } } }, reviewStatus: "PENDING" }, select: { id: true, websiteId: true, website: { select: { workspaceId: true } } } });
    if (!comparison) {
      const exists = await this.prisma.visualComparison.findFirst({ where: { id: comparisonId, website: { workspace: { memberships: { some: { userId: user.id } } } } }, select: { id: true } });
      if (!exists) throw new NotFoundException("Visual comparison not found.");
      throw new ConflictException("This comparison was already reviewed.");
    }
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: comparison.website.workspaceId, userId: user.id } }, select: { role: true } });
    if (!membership) throw new NotFoundException("Visual comparison not found.");
    if (membership.role === "VIEWER") throw new ForbiddenException("You have read-only access to this comparison.");
    const note = rawNote?.trim().slice(0, 1000) || null;
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.visualComparison.updateMany({ where: { id: comparison.id, reviewStatus: "PENDING" }, data: { reviewStatus: "ACKNOWLEDGED", reviewedAt: now, reviewedById: user.id } });
      if (updated.count !== 1) throw new ConflictException("This comparison was already reviewed.");
      await tx.auditLog.create({ data: { workspaceId: comparison.website.workspaceId, actorId: user.id, action: "VISUAL_CHANGE_ACKNOWLEDGED", targetType: "VisualComparison", targetId: comparison.id, details: { comparisonId: comparison.id, note } } });
      return tx.visualComparison.findUniqueOrThrow({ where: { id: comparison.id }, include: comparisonInclude });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { comparison: serializeComparison(result) };
  }
}

function serializeComparison(row: Prisma.VisualComparisonGetPayload<{ include: typeof comparisonInclude }>) {
  return {
    id: row.id,
    websiteId: row.websiteId,
    pageId: row.websitePageId,
    viewportId: row.viewportId,
    baselineId: row.baselineId,
    actualScreenshotId: row.actualScreenshotId,
    diffScreenshotId: row.diffScreenshotId,
    overlayScreenshotId: row.overlayScreenshotId,
    result: normalizeResult(row.result),
    reviewStatus: row.reviewStatus,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    changedPixels: row.changedPixels?.toString() ?? null,
    totalPixels: row.totalPixels?.toString() ?? null,
    comparedPixels: row.comparedPixels?.toString() ?? null,
    changePercentage: row.changePercentage,
    alertThresholdPercent: row.alertThresholdPercent,
    pixelThreshold: row.pixelThreshold,
    comparisonDurationMs: row.comparisonDurationMs,
    boundingBoxes: serializeBoxes(row.boundingBoxes),
    boundingBoxesTruncated: row.boundingBoxesTruncated,
    errorCode: row.errorCode,
    errorSummary: row.errorSummary,
    detectedAt: row.completedAt.toISOString(),
    website: row.website,
    page: row.websitePage,
    viewport: row.viewport,
    dimensions: {
      before: row.baseline ? { width: row.baseline.screenshot.width, height: row.baseline.screenshot.height } : null,
      after: { width: row.actualScreenshot.width, height: row.actualScreenshot.height },
      difference: row.diffScreenshot ? { width: row.diffScreenshot.width, height: row.diffScreenshot.height } : null,
      overlay: row.overlayScreenshot ? { width: row.overlayScreenshot.width, height: row.overlayScreenshot.height } : null,
    },
    imageAvailability: {
      before: row.baseline?.screenshot.storageDeletedAt === null,
      after: row.actualScreenshot.storageDeletedAt === null,
      difference: row.diffScreenshot?.storageDeletedAt === null,
      overlay: row.overlayScreenshot?.storageDeletedAt === null,
    },
    baselineVersion: row.baseline?.version ?? null,
  };
}

function normalizeResult(result: ComparisonResult): string {
  if (result === ComparisonResult.NO_CHANGE) return "UNCHANGED";
  if (result === ComparisonResult.CHANGES_DETECTED) return "CHANGED";
  if (result === ComparisonResult.ERROR) return "COMPARISON_FAILED";
  return result;
}

function resultFilter(result: ComparisonResult): Prisma.VisualComparisonWhereInput["result"] {
  if (result === ComparisonResult.CHANGED) return { in: [ComparisonResult.CHANGED, ComparisonResult.CHANGES_DETECTED] };
  if (result === ComparisonResult.UNCHANGED) return { in: [ComparisonResult.UNCHANGED, ComparisonResult.NO_CHANGE] };
  if (result === ComparisonResult.COMPARISON_FAILED) return { in: [ComparisonResult.COMPARISON_FAILED, ComparisonResult.ERROR] };
  return result;
}

function serializeBoxes(value: Prisma.JsonValue): Array<{ x: number; y: number; width: number; height: number }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const box = entry as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
    if (![box.x, box.y, box.width, box.height].every((item) => typeof item === "number" && Number.isSafeInteger(item)) || (box.width as number) <= 0 || (box.height as number) <= 0) return [];
    return [{ x: box.x as number, y: box.y as number, width: box.width as number, height: box.height as number }];
  });
}

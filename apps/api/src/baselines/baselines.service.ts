import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { BaselineStatus, Prisma, PrismaService } from "@sitesentinel/database";
import { resolveIncidentsByPrefix } from "@sitesentinel/monitoring";
import type { AuthenticatedUser } from "../auth/auth.types";
import type { BaselineListQueryDto } from "./dto/baseline.dto";

const baselineInclude = {
  screenshot: { select: { id: true, width: true, height: true, byteSize: true, capturedAt: true, storageDeletedAt: true, purpose: true } },
  viewport: { select: { id: true, name: true, key: true, width: true, height: true, deviceScaleFactor: true } },
  websitePage: { select: { id: true, name: true, url: true, website: { select: { id: true, name: true, workspaceId: true } } } },
  approvedBy: { select: { id: true, displayName: true, email: true } },
  previousBaseline: { select: { id: true, version: true, screenshotId: true, status: true } },
} satisfies Prisma.BaselineInclude;

@Injectable()
export class BaselinesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthenticatedUser, query: BaselineListQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const search = query.search?.trim();
    const where: Prisma.BaselineWhereInput = {
      websitePage: { website: { workspace: { memberships: { some: { userId: user.id } } } } },
      ...(query.status ? { status: query.status } : {}),
      ...(query.websiteId ? { websitePage: { websiteId: query.websiteId, website: { workspace: { memberships: { some: { userId: user.id } } } } } } : {}),
      ...(query.pageId ? { websitePageId: query.pageId } : {}),
      ...(query.viewportId ? { viewportId: query.viewportId } : {}),
      ...(search ? { OR: [
        { websitePage: { name: { contains: search, mode: "insensitive" } } },
        { websitePage: { url: { contains: search, mode: "insensitive" } } },
        { websitePage: { website: { name: { contains: search, mode: "insensitive" } } } },
        { viewport: { name: { contains: search, mode: "insensitive" } } },
      ] } : {}),
    };
    const orderBy: Prisma.BaselineOrderByWithRelationInput = query.sortBy === "version"
      ? { version: query.sortOrder ?? "desc" }
      : query.sortBy === "status"
        ? { status: query.sortOrder ?? "desc" }
        : { createdAt: query.sortOrder ?? "desc" };
    const [rows, total] = await Promise.all([
      this.prisma.baseline.findMany({ where, include: baselineInclude, orderBy: [orderBy, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.baseline.count({ where }),
    ]);
    return { baselines: rows.map(serializeBaseline), total, page, pageSize, pageCount: Math.ceil(total / pageSize) };
  }

  async history(user: AuthenticatedUser, baselineId: string) {
    const baseline = await this.findAccessibleBaseline(user.id, baselineId);
    const rows = await this.prisma.baseline.findMany({
      where: { websitePageId: baseline.websitePageId, viewportId: baseline.viewportId, captureConfigHash: baseline.captureConfigHash,
        websitePage: { website: { workspace: { memberships: { some: { userId: user.id } } } } } },
      include: baselineInclude,
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    });
    return { baselines: rows.map(serializeBaseline), captureConfigHash: baseline.captureConfigHash };
  }

  async approve(user: AuthenticatedUser, baselineId: string, note?: string) {
    const candidate = await this.findAccessibleBaseline(user.id, baselineId);
    await this.assertCanWrite(user.id, candidate.websitePage.website.workspaceId);
    if (candidate.status !== BaselineStatus.PENDING) throw new ConflictException("Only a pending baseline candidate can be approved.");
    if (candidate.screenshot.storageDeletedAt) throw new ConflictException("The candidate screenshot is no longer available.");
    const approvalNote = cleanNote(note);
    const now = new Date();
    try {
      const approved = await this.prisma.$transaction(async (tx) => {
        await this.lockConfiguration(tx, candidate.websitePageId, candidate.viewportId, candidate.captureConfigHash);
        await this.assertCurrentConfiguration(tx, candidate.websitePageId, candidate.captureConfigHash);
        const currentCandidate = await tx.baseline.findUnique({ where: { id: candidate.id }, select: { id: true, status: true, screenshot: { select: { storageDeletedAt: true } } } });
        if (!currentCandidate || currentCandidate.status !== BaselineStatus.PENDING) throw new ConflictException("This candidate was already reviewed by another request.");
        if (currentCandidate.screenshot.storageDeletedAt) throw new ConflictException("The candidate screenshot is no longer available.");
        const active = await tx.baseline.findFirst({ where: { websitePageId: candidate.websitePageId, viewportId: candidate.viewportId, captureConfigHash: candidate.captureConfigHash, status: BaselineStatus.ACTIVE }, orderBy: { version: "desc" }, select: { id: true, version: true } });
        if (active) await tx.baseline.update({ where: { id: active.id }, data: { status: BaselineStatus.ARCHIVED } });
        const row = await tx.baseline.update({ where: { id: candidate.id }, data: {
          status: BaselineStatus.ACTIVE,
          approvedById: user.id,
          approvedAt: now,
          approvalNote,
          rejectionReason: null,
          rejectedAt: null,
          previousBaselineId: active?.id ?? null,
        }, include: baselineInclude });
        await tx.screenshot.update({ where: { id: candidate.screenshotId }, data: { purpose: "BASELINE" } });
        await tx.visualComparison.updateMany({ where: { actualScreenshotId: candidate.screenshotId }, data: { reviewStatus: "BASELINE_ACCEPTED", reviewedAt: now, reviewedById: user.id } });
        const compatibleKey = `page:${candidate.websitePageId}:viewport:${candidate.viewportId}:config:${candidate.captureConfigHash}`;
        await resolveIncidentsByPrefix(tx, `visual-change:${compatibleKey}`, `baseline-approved:${candidate.id}`, now, "A compatible screenshot was approved as the new baseline.", user.id);
        await resolveIncidentsByPrefix(tx, `screenshot-size-mismatch:${compatibleKey}`, `baseline-approved:${candidate.id}`, now, "A compatible screenshot was approved as the new baseline.", user.id);
        await tx.auditLog.create({ data: { workspaceId: candidate.websitePage.website.workspaceId, actorId: user.id, action: "BASELINE_APPROVED", targetType: "Baseline", targetId: candidate.id,
          details: { baselineId: candidate.id, screenshotId: candidate.screenshotId, version: candidate.version, previousBaselineId: active?.id ?? null, note: approvalNote } } });
        return row;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { baseline: serializeBaseline(approved) };
    } catch (error) { throw this.transitionConflict(error); }
  }

  async reject(user: AuthenticatedUser, baselineId: string, rawReason: string) {
    const reason = cleanNote(rawReason);
    if (!reason) throw new BadRequestException("Add a rejection note before rejecting this candidate.");
    const candidate = await this.findAccessibleBaseline(user.id, baselineId);
    await this.assertCanWrite(user.id, candidate.websitePage.website.workspaceId);
    if (candidate.status !== BaselineStatus.PENDING) throw new ConflictException("Only a pending baseline candidate can be rejected.");
    const now = new Date();
    try {
      const rejected = await this.prisma.$transaction(async (tx) => {
        await this.lockConfiguration(tx, candidate.websitePageId, candidate.viewportId, candidate.captureConfigHash);
        const update = await tx.baseline.updateMany({ where: { id: candidate.id, status: BaselineStatus.PENDING }, data: { status: BaselineStatus.REJECTED, rejectionReason: reason, rejectedAt: now } });
        if (update.count !== 1) throw new ConflictException("This candidate was already reviewed by another request.");
        await tx.visualComparison.updateMany({ where: { actualScreenshotId: candidate.screenshotId }, data: { reviewStatus: "BASELINE_REJECTED", reviewedAt: now, reviewedById: user.id } });
        await tx.auditLog.create({ data: { workspaceId: candidate.websitePage.website.workspaceId, actorId: user.id, action: "BASELINE_REJECTED", targetType: "Baseline", targetId: candidate.id,
          details: { baselineId: candidate.id, screenshotId: candidate.screenshotId, version: candidate.version, reason } } });
        return tx.baseline.findUniqueOrThrow({ where: { id: candidate.id }, include: baselineInclude });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { baseline: serializeBaseline(rejected) };
    } catch (error) { throw this.transitionConflict(error); }
  }

  async restore(user: AuthenticatedUser, baselineId: string, note?: string) {
    const previous = await this.findAccessibleBaseline(user.id, baselineId);
    await this.assertCanWrite(user.id, previous.websitePage.website.workspaceId);
    if (previous.status !== BaselineStatus.ARCHIVED) throw new ConflictException("Only an archived baseline version can be restored.");
    if (previous.screenshot.storageDeletedAt) throw new ConflictException("This historical screenshot is no longer available.");
    const now = new Date();
    const approvalNote = cleanNote(note);
    try {
      const restored = await this.prisma.$transaction(async (tx) => {
        await this.lockConfiguration(tx, previous.websitePageId, previous.viewportId, previous.captureConfigHash);
        await this.assertCurrentConfiguration(tx, previous.websitePageId, previous.captureConfigHash);
        const active = await tx.baseline.findFirst({ where: { websitePageId: previous.websitePageId, viewportId: previous.viewportId, captureConfigHash: previous.captureConfigHash, status: BaselineStatus.ACTIVE }, orderBy: { version: "desc" }, select: { id: true, screenshotId: true } });
        if (active?.screenshotId === previous.screenshotId) throw new ConflictException("That screenshot is already the active baseline.");
        if (active) await tx.baseline.update({ where: { id: active.id }, data: { status: BaselineStatus.ARCHIVED } });
        const latest = await tx.baseline.aggregate({ where: { websitePageId: previous.websitePageId, viewportId: previous.viewportId, captureConfigHash: previous.captureConfigHash }, _max: { version: true } });
        const row = await tx.baseline.create({ data: {
          websitePageId: previous.websitePageId,
          viewportId: previous.viewportId,
          screenshotId: previous.screenshotId,
          previousBaselineId: active?.id ?? null,
          captureConfigHash: previous.captureConfigHash,
          captureConfig: previous.captureConfig as Prisma.InputJsonValue,
          version: (latest._max.version ?? 0) + 1,
          status: BaselineStatus.ACTIVE,
          approvedById: user.id,
          approvedAt: now,
          approvalNote,
        }, include: baselineInclude });
        await tx.screenshot.update({ where: { id: previous.screenshotId }, data: { purpose: "BASELINE" } });
        await tx.auditLog.create({ data: { workspaceId: previous.websitePage.website.workspaceId, actorId: user.id, action: "BASELINE_RESTORED", targetType: "Baseline", targetId: row.id,
          details: { baselineId: row.id, restoredFromBaselineId: previous.id, screenshotId: previous.screenshotId, version: row.version, replacedBaselineId: active?.id ?? null, note: approvalNote } } });
        return row;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { baseline: serializeBaseline(restored) };
    } catch (error) { throw this.transitionConflict(error); }
  }

  private async findAccessibleBaseline(userId: string, baselineId: string) {
    const row = await this.prisma.baseline.findFirst({
      where: { id: baselineId, websitePage: { website: { workspace: { memberships: { some: { userId } } } } } },
      include: baselineInclude,
    });
    if (!row) throw new NotFoundException("Baseline not found.");
    return row;
  }

  private async assertCanWrite(userId: string, workspaceId: string): Promise<void> {
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { role: true } });
    if (!membership) throw new NotFoundException("Baseline not found.");
    if (membership.role === "VIEWER") throw new ForbiddenException("You have read-only access to this baseline.");
  }

  private async lockConfiguration(tx: Prisma.TransactionClient, pageId: string, viewportId: string, captureConfigHash: string): Promise<void> {
    const key = `sitesentinel-baseline:${pageId}:${viewportId}:${captureConfigHash}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  private async assertCurrentConfiguration(tx: Prisma.TransactionClient, pageId: string, expectedHash: string): Promise<void> {
    const config = await tx.monitorConfig.findUnique({ where: { websitePageId: pageId }, select: { captureConfigHash: true } });
    if (!config || config.captureConfigHash !== expectedHash) throw new ConflictException("Capture settings changed. Run another visual check to create a compatible baseline candidate.");
  }

  private transitionConflict(error: unknown): never {
    if (error instanceof ConflictException || error instanceof ForbiddenException || error instanceof NotFoundException) throw error;
    if (error && typeof error === "object" && "code" in error && ["P2002", "P2025", "P2034"].includes(String((error as { code?: unknown }).code))) {
      throw new ConflictException("The baseline changed while this review was being saved. Refresh the history and try again.");
    }
    throw error;
  }
}

function cleanNote(note?: string): string | null {
  const value = note?.trim();
  return value ? value.slice(0, 1000) : null;
}

function serializeBaseline(row: Prisma.BaselineGetPayload<{ include: typeof baselineInclude }>) {
  return {
    id: row.id,
    websitePageId: row.websitePageId,
    viewportId: row.viewportId,
    screenshotId: row.screenshotId,
    previousBaselineId: row.previousBaselineId,
    captureConfigHash: row.captureConfigHash,
    captureConfig: row.captureConfig,
    version: row.version,
    status: row.status,
    approvedById: row.approvedById,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    approvalNote: row.approvalNote,
    rejectionReason: row.rejectionReason,
    rejectedAt: row.rejectedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    screenshot: { ...row.screenshot, byteSize: row.screenshot.byteSize.toString(), capturedAt: row.screenshot.capturedAt.toISOString(), storageDeletedAt: row.screenshot.storageDeletedAt?.toISOString() ?? null },
    viewport: row.viewport,
    page: { id: row.websitePage.id, name: row.websitePage.name, url: row.websitePage.url },
    website: row.websitePage.website,
    approvedBy: row.approvedBy,
    previousBaseline: row.previousBaseline,
  };
}

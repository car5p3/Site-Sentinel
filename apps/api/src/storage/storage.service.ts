import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import { Prisma, PrismaService } from "@sitesentinel/database";
import { PrivateS3ObjectStorage, validatePng, type ManagedObjectPurpose } from "@sitesentinel/storage";
import type { AuthenticatedUser } from "../auth/auth.types";
import { PRIVATE_OBJECT_STORAGE } from "./storage.constants";

const MiB = 1024n * 1024n;
const minQuota = 100n * MiB;
const maxQuota = 1024n * 1024n * 1024n * 1024n;

@Injectable()
export class ScreenshotStorageService {
  private readonly signedUrlTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PRIVATE_OBJECT_STORAGE) private readonly storage: PrivateS3ObjectStorage,
    config: ConfigService,
  ) {
    this.signedUrlTtlSeconds = Math.min(300, Math.max(1, Number(config.get<string>("STORAGE_SIGNED_URL_TTL_SECONDS", "60"))));
  }

  async storeScreenshot(user: AuthenticatedUser, input: {
    websiteId: string; pageId: string; viewportId: string; purpose: ManagedObjectPurpose; bytes: Buffer;
    monitoringJobId?: string; objectId?: string; capturedAt?: Date; maskedRegions?: Array<readonly [number, number, number, number]>;
  }) {
    let dimensions: { width: number; height: number };
    try { dimensions = validatePng(input.bytes); } catch (error) { throw new BadRequestException(error instanceof Error ? error.message : "The PNG screenshot is invalid."); }
    const page = await this.prisma.websitePage.findFirst({
      where: { id: input.pageId, websiteId: input.websiteId, website: { workspace: { memberships: { some: { userId: user.id } } } } },
      select: { id: true, website: { select: { id: true, workspaceId: true } } },
    });
    if (!page) throw new NotFoundException("Website page not found.");
    const role = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: page.website.workspaceId, userId: user.id } }, select: { role: true } });
    if (!role || role.role === "VIEWER") throw new ForbiddenException("You do not have permission to store screenshots for this website.");

    if (input.monitoringJobId) {
      const existing = await this.prisma.screenshot.findFirst({ where: { monitoringJobId: input.monitoringJobId, websitePageId: input.pageId, viewportId: input.viewportId, storageDeletedAt: null } });
      if (existing) return safeScreenshot(existing, true);
    }

    const capturedAt = input.capturedAt ?? new Date();
    const key = this.storage.createKey({ userId: user.id, websiteId: input.websiteId, pageId: input.pageId, viewportId: input.viewportId, purpose: input.purpose, capturedAt, ...(input.objectId ? { objectId: input.objectId } : {}) });
    const byteSize = BigInt(input.bytes.byteLength);
    const reservation = await this.reserveQuota(input.websiteId, key, byteSize);
    try {
      await this.storage.uploadPng(key, input.bytes, input.purpose);
    } catch (error) {
      await this.releaseReservation(reservation.id);
      throw this.storageFailure(error, "The screenshot file could not be stored.");
    }

    try {
      const screenshot = await this.prisma.$transaction(async (tx) => {
        const created = await tx.screenshot.create({ data: {
          websiteId: input.websiteId,
          websitePageId: input.pageId,
          viewportId: input.viewportId,
          createdById: user.id,
          monitoringJobId: input.monitoringJobId,
          storageKey: key,
          purpose: input.purpose,
          contentType: "image/png",
          sha256: createHash("sha256").update(input.bytes).digest("hex"),
          byteSize,
          width: dimensions.width,
          height: dimensions.height,
          capturedAt,
          maskedRegions: input.maskedRegions ? input.maskedRegions as unknown as Prisma.InputJsonValue : Prisma.JsonNull,
        } });
        await tx.storageReservation.update({ where: { id: reservation.id }, data: { screenshotId: created.id, status: "COMMITTED", expiresAt: new Date("9999-12-31T00:00:00.000Z") } });
        return created;
      });
      return safeScreenshot(screenshot, false);
    } catch (error) {
      try {
        await this.storage.deleteObject(key);
        await this.releaseReservation(reservation.id);
      } catch (cleanupError) {
        await this.prisma.$transaction(async (tx) => {
          await tx.orphanedStorageObject.upsert({
            where: { storageKey: key },
            create: { websiteId: input.websiteId, storageKey: key, byteSize, reason: "screenshot-metadata-commit-failed", lastError: safeMessage(cleanupError) },
            update: { attemptCount: { increment: 1 }, lastError: safeMessage(cleanupError), nextAttemptAt: new Date(Date.now() + 60_000) },
          });
          await tx.storageReservation.update({ where: { id: reservation.id }, data: { status: "ORPHANED", expiresAt: new Date(Date.now() + 60_000) } });
        });
      }
      throw error;
    }
  }

  async readStoredPng(storageKey: string): Promise<Buffer> {
    try { return await this.storage.readPng(storageKey); }
    catch { throw new ServiceUnavailableException("The private screenshot file is unavailable."); }
  }

  async metadata(user: AuthenticatedUser, websiteId: string, screenshotId: string) {
    const screenshot = await this.findAccessibleScreenshot(user.id, websiteId, screenshotId);
    return { id: screenshot.id, purpose: screenshot.purpose, width: screenshot.width, height: screenshot.height, byteSize: screenshot.byteSize.toString(), capturedAt: screenshot.capturedAt.toISOString(), available: screenshot.storageDeletedAt === null, storageDeletedAt: screenshot.storageDeletedAt?.toISOString() ?? null };
  }

  async downloadUrl(user: AuthenticatedUser, websiteId: string, screenshotId: string) {
    const screenshot = await this.findAccessibleScreenshot(user.id, websiteId, screenshotId);
    if (screenshot.storageDeletedAt) throw new NotFoundException("Screenshot not found.");
    try { return { url: await this.storage.getSignedDownloadUrl(screenshot.storageKey, this.signedUrlTtlSeconds), expiresInSeconds: this.signedUrlTtlSeconds }; }
    catch { throw new ServiceUnavailableException("The private screenshot could not be opened."); }
  }

  async deleteScreenshot(user: AuthenticatedUser, websiteId: string, screenshotId: string) {
    const screenshot = await this.findAccessibleScreenshot(user.id, websiteId, screenshotId);
    await this.assertWriteMembership(user.id, screenshot.website.workspaceId);
    if (screenshot.purpose === "BASELINE" || screenshot.baselines.length) throw new ConflictException("Screenshots referenced by baseline history are retained.");
    if (screenshot.storageDeletedAt) return { status: "deleted", alreadyDeleted: true };
    try { await this.storage.deleteObject(screenshot.storageKey); }
    catch { throw new ServiceUnavailableException("Private storage is unavailable; the screenshot record was retained."); }
    await this.prisma.$transaction(async (tx) => {
      await tx.screenshot.update({ where: { id: screenshot.id }, data: { storageDeletedAt: new Date() } });
      await tx.storageReservation.updateMany({ where: { screenshotId: screenshot.id, status: "COMMITTED" }, data: { status: "RELEASED" } });
    });
    return { status: "deleted", alreadyDeleted: false };
  }

  async storageUsage(user: AuthenticatedUser, websiteId: string) {
    const website = await this.findAccessibleWebsite(user.id, websiteId);
    const [screenshots, reservations, orphans] = await Promise.all([
      this.prisma.screenshot.aggregate({ where: { websiteId, storageDeletedAt: null }, _sum: { byteSize: true }, _count: { _all: true } }),
      this.prisma.storageReservation.aggregate({ where: { websiteId, status: "RESERVED" }, _sum: { byteSize: true } }),
      this.prisma.orphanedStorageObject.aggregate({ where: { websiteId }, _sum: { byteSize: true } }),
    ]);
    const used = screenshots._sum.byteSize ?? 0n;
    const reserved = reservations._sum.byteSize ?? 0n;
    const orphaned = orphans._sum.byteSize ?? 0n;
    return { usedBytes: used.toString(), reservedBytes: reserved.toString(), orphanedBytes: orphaned.toString(), screenshotCount: screenshots._count._all, quotaBytes: website.storageQuotaBytes.toString(), availableBytes: (website.storageQuotaBytes - used - reserved - orphaned).toString() };
  }

  async updateQuota(user: AuthenticatedUser, websiteId: string, rawBytes: string) {
    let quota: bigint;
    try { quota = BigInt(rawBytes); } catch { throw new BadRequestException("Quota must be an integer number of bytes."); }
    if (quota < minQuota || quota > maxQuota) throw new BadRequestException("Quota must be between 100 MiB and 1 TiB.");
    const website = await this.findAccessibleWebsite(user.id, websiteId);
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: website.workspaceId, userId: user.id } }, select: { role: true } });
    if (!membership || !["OWNER", "ADMIN"].includes(membership.role)) throw new ForbiddenException("Only workspace owners and admins can change storage quotas.");
    const usage = await this.storageUsage(user, websiteId);
    if (quota < BigInt(usage.usedBytes) + BigInt(usage.reservedBytes) + BigInt(usage.orphanedBytes)) throw new ConflictException("The new quota cannot be lower than current storage use.");
    const updated = await this.prisma.website.update({ where: { id: websiteId }, data: { storageQuotaBytes: quota }, select: { storageQuotaBytes: true } });
    return { quotaBytes: updated.storageQuotaBytes.toString() };
  }

  async lockWebsite(tx: Prisma.TransactionClient, websiteId: string): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "websites" WHERE "id" = ${websiteId}::uuid FOR UPDATE`;
  }

  async deleteWebsiteObjects(tx: Prisma.TransactionClient, websiteId: string): Promise<void> {
    await this.assertNoActiveReservations(tx, websiteId);
    const rows = await tx.screenshot.findMany({ where: { websiteId, storageDeletedAt: null }, select: { id: true, storageKey: true } });
    await this.deleteObjects(rows);
    await tx.storageReservation.updateMany({ where: { websiteId, status: "COMMITTED" }, data: { status: "RELEASED", screenshotId: null } });
  }

  async deletePageObjects(tx: Prisma.TransactionClient, websiteId: string, pageId: string): Promise<void> {
    await this.assertNoActiveReservations(tx, websiteId);
    const rows = await tx.screenshot.findMany({ where: { websiteId, websitePageId: pageId, storageDeletedAt: null }, select: { id: true, storageKey: true } });
    await this.deleteObjects(rows);
    await tx.storageReservation.updateMany({ where: { websiteId, screenshotId: { in: rows.map(({ id }) => id) }, status: "COMMITTED" }, data: { status: "RELEASED", screenshotId: null } });
  }

  private async findAccessibleScreenshot(userId: string, websiteId: string, screenshotId: string) {
    const screenshot = await this.prisma.screenshot.findFirst({
      where: { id: screenshotId, websiteId, website: { workspace: { memberships: { some: { userId } } } } },
      include: { website: { select: { workspaceId: true } }, baselines: { select: { id: true }, take: 1 } },
    });
    if (!screenshot) throw new NotFoundException("Screenshot not found.");
    return screenshot;
  }

  private async findAccessibleWebsite(userId: string, websiteId: string) {
    const website = await this.prisma.website.findFirst({ where: { id: websiteId, workspace: { memberships: { some: { userId } } } }, select: { id: true, workspaceId: true, storageQuotaBytes: true } });
    if (!website) throw new NotFoundException("Website not found.");
    return website;
  }

  private async assertWriteMembership(userId: string, workspaceId: string): Promise<void> {
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { role: true } });
    if (!membership || membership.role === "VIEWER") throw new ForbiddenException("You have read-only access to this website.");
  }

  private async reserveQuota(websiteId: string, storageKey: string, byteSize: bigint) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockWebsite(tx, websiteId);
      const website = await tx.website.findUniqueOrThrow({ where: { id: websiteId }, select: { storageQuotaBytes: true } });
      const [stored, reserved, orphaned] = await Promise.all([
        tx.screenshot.aggregate({ where: { websiteId, storageDeletedAt: null }, _sum: { byteSize: true } }),
        tx.storageReservation.aggregate({ where: { websiteId, status: "RESERVED" }, _sum: { byteSize: true } }),
        tx.orphanedStorageObject.aggregate({ where: { websiteId }, _sum: { byteSize: true } }),
      ]);
      if ((stored._sum.byteSize ?? 0n) + (reserved._sum.byteSize ?? 0n) + (orphaned._sum.byteSize ?? 0n) + byteSize > website.storageQuotaBytes) throw new ConflictException("The website screenshot storage quota has been reached.");
      return tx.storageReservation.create({ data: { websiteId, storageKey, byteSize, status: "RESERVED", expiresAt: new Date(Date.now() + 10 * 60_000) } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private async releaseReservation(id: string): Promise<void> {
    await this.prisma.storageReservation.update({ where: { id }, data: { status: "RELEASED" } });
  }

  private async assertNoActiveReservations(tx: Prisma.TransactionClient, websiteId: string): Promise<void> {
    const count = await tx.storageReservation.count({ where: { websiteId, status: "RESERVED", expiresAt: { gt: new Date() } } });
    if (count) throw new ConflictException("An active screenshot upload must finish before this website or page is removed.");
  }

  private async deleteObjects(rows: Array<{ id: string; storageKey: string }>): Promise<void> {
    for (const row of rows) {
      try { await this.storage.deleteObject(row.storageKey); }
      catch (error) { throw this.storageFailure(error, "Private storage is unavailable; website history was retained."); }
    }
  }

  private storageFailure(error: unknown, message: string): ServiceUnavailableException {
    return new ServiceUnavailableException(error instanceof Error ? message : "Private storage is unavailable.");
  }
}

function safeScreenshot(screenshot: { id: string; width: number; height: number; byteSize: bigint; capturedAt: Date; sha256: string }, alreadyStored: boolean) {
  return { id: screenshot.id, width: screenshot.width, height: screenshot.height, byteSize: screenshot.byteSize, capturedAt: screenshot.capturedAt, sha256: screenshot.sha256, alreadyStored };
}

function safeMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "UnknownError";
  return `Private storage cleanup failed (${name.slice(0, 80)}).`;
}

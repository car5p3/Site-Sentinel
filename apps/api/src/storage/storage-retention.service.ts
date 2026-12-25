import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "@sitesentinel/database";
import { PrivateS3ObjectStorage } from "@sitesentinel/storage";
import { PRIVATE_OBJECT_STORAGE } from "./storage.constants";
import { Inject } from "@nestjs/common";

@Injectable()
export class StorageRetentionService {
  constructor(private readonly prisma: PrismaService, @Inject(PRIVATE_OBJECT_STORAGE) private readonly storage: PrivateS3ObjectStorage, private readonly config: ConfigService) {}

  async runCleanup(now = new Date()) {
    const storage = await this.runStorageCleanup(now);
    const history = await this.runHistoryCleanup(now);
    return { ...storage, monitoringJobsDeleted: history.monitoringJobsDeleted };
  }

  async runStorageCleanup(now = new Date()) {
    const screenshotDays = this.number("SCREENSHOT_RETENTION_DAYS", 30);
    const differenceDays = this.number("DIFFERENCE_IMAGE_RETENTION_DAYS", 30);
    const temporaryHours = this.number("TEMPORARY_OBJECT_RETENTION_HOURS", 24);
    const batchSize = Math.min(1000, this.number("STORAGE_CLEANUP_BATCH_SIZE", 100));
    const screenshots = await this.prisma.screenshot.findMany({
      where: { storageDeletedAt: null, baselines: { none: {} }, OR: [
        { purpose: "ORDINARY", capturedAt: { lt: new Date(now.getTime() - screenshotDays * 86_400_000) } },
        { purpose: "DIFFERENCE", capturedAt: { lt: new Date(now.getTime() - differenceDays * 86_400_000) } },
        { purpose: "TEMPORARY", capturedAt: { lt: new Date(now.getTime() - temporaryHours * 3_600_000) } },
      ] },
      orderBy: { capturedAt: "asc" }, take: batchSize,
    });
    let expiredScreenshotObjects = 0;
    let storageReclaimedBytes = 0n;
    for (const screenshot of screenshots) {
      await this.storage.deleteObject(screenshot.storageKey);
      await this.prisma.$transaction(async (tx) => {
        await tx.screenshot.update({ where: { id: screenshot.id }, data: { storageDeletedAt: now } });
        await tx.storageReservation.updateMany({ where: { screenshotId: screenshot.id, status: "COMMITTED" }, data: { status: "RELEASED" } });
      });
      expiredScreenshotObjects += 1;
      storageReclaimedBytes += screenshot.byteSize;
    }
    const orphans = await this.prisma.orphanedStorageObject.findMany({ where: { nextAttemptAt: { lte: now } }, orderBy: { nextAttemptAt: "asc" }, take: batchSize });
    let orphanedObjects = 0;
    let orphanedBytesReclaimed = 0n;
    for (const orphan of orphans) {
      try {
        await this.storage.deleteObject(orphan.storageKey);
        await this.prisma.$transaction(async (tx) => {
          await tx.orphanedStorageObject.delete({ where: { id: orphan.id } });
          await tx.storageReservation.updateMany({ where: { storageKey: orphan.storageKey, status: "ORPHANED" }, data: { status: "RELEASED" } });
        });
        orphanedObjects += 1;
        orphanedBytesReclaimed += orphan.byteSize;
      } catch (error) {
        await this.prisma.orphanedStorageObject.update({ where: { id: orphan.id }, data: { attemptCount: { increment: 1 }, lastError: error instanceof Error ? error.message.slice(0, 1000) : "Object cleanup failed.", nextAttemptAt: new Date(now.getTime() + 60_000) } });
      }
    }
    return { expiredScreenshotObjects, orphanedObjects, storageReclaimedBytes: (storageReclaimedBytes + orphanedBytesReclaimed).toString() };
  }

  async runHistoryCleanup(now = new Date()) {
    const jobDays = this.number("MONITORING_JOB_RETENTION_DAYS", 90);
    const cutoff = new Date(now.getTime() - jobDays * 86_400_000);
    const jobs = await this.prisma.monitoringJob.deleteMany({ where: { status: { in: ["COMPLETED", "FAILED", "CANCELLED", "SKIPPED", "MISSED"] }, finishedAt: { lt: cutoff } } });
    return { monitoringJobsDeleted: jobs.count };
  }

  private number(name: string, fallback: number): number {
    const parsed = Number(this.config.get<string>(name, String(fallback)));
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
  }
}

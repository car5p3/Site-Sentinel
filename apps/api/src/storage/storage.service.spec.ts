import { NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "@sitesentinel/database";
import type { AuthenticatedUser } from "../auth/auth.types";
import { ScreenshotStorageService } from "./storage.service";

const user: AuthenticatedUser = { id: "10000000-0000-4000-8000-000000000001", email: "member@example.test", displayName: "Member", role: "USER", createdAt: new Date().toISOString() };
const websiteId = "20000000-0000-4000-8000-000000000001";
const screenshotId = "30000000-0000-4000-8000-000000000001";

describe("ScreenshotStorageService private access", () => {
  it("issues a short-lived URL only after a membership-scoped screenshot lookup", async () => {
    const prisma = {
      screenshot: { findFirst: jest.fn().mockResolvedValue({ id: screenshotId, websiteId, storageKey: "private-managed-key", storageDeletedAt: null, website: { workspaceId: "workspace" }, baselines: [] }) },
    };
    const storage = { getSignedDownloadUrl: jest.fn().mockResolvedValue("https://private.example/screenshot.png?signature=temporary") };
    const service = new ScreenshotStorageService(prisma as unknown as PrismaService, storage as never, new ConfigService({ STORAGE_SIGNED_URL_TTL_SECONDS: "60" }));

    const result = await service.downloadUrl(user, websiteId, screenshotId);

    expect(prisma.screenshot.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: screenshotId, websiteId, website: { workspace: { memberships: { some: { userId: user.id } } } } }) }));
    expect(storage.getSignedDownloadUrl).toHaveBeenCalledWith("private-managed-key", 60);
    expect(result.url).toContain("signature=temporary");
  });

  it("returns not found for screenshots outside the user's workspace", async () => {
    const prisma = { screenshot: { findFirst: jest.fn().mockResolvedValue(null) } };
    const storage = { getSignedDownloadUrl: jest.fn() };
    const service = new ScreenshotStorageService(prisma as unknown as PrismaService, storage as never, new ConfigService({}));
    await expect(service.downloadUrl(user, websiteId, screenshotId)).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
  });
});

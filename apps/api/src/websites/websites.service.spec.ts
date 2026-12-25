import { captureConfigurationHash } from "./websites.service";
import { WebsitesService } from "./websites.service";
import { PrismaService } from "@sitesentinel/database";
import type { AuthenticatedUser } from "../auth/auth.types";
import type { CreateWebsiteDto } from "./dto/website.dto";

describe("captureConfigurationHash", () => {
  const base = {
    pageUrl: "https://example.test/",
    authorizedRootUrl: "https://example.test/",
    timezone: "UTC",
    fullPage: true,
    waitUntil: "networkidle",
    timeoutMs: 30_000,
    readinessSelector: null,
    ignoreSelectors: [".cookie-banner", ".dynamic-content"],
    consentBannerSelectors: ["#consent"],
  };

  it("creates a stable hash when selector order changes", () => {
    expect(captureConfigurationHash(base)).toBe(captureConfigurationHash({
      ...base,
      ignoreSelectors: [...base.ignoreSelectors].reverse(),
      consentBannerSelectors: [...base.consentBannerSelectors].reverse(),
    }));
  });

  it.each([
    ["page URL", { pageUrl: "https://example.test/pricing" }],
    ["authorized root URL", { authorizedRootUrl: "https://example.test/site" }],
    ["monitoring timezone", { timezone: "America/New_York" }],
  ])("invalidates the hash when the %s changes", (_label, update) => {
    expect(captureConfigurationHash({ ...base, ...update })).not.toBe(captureConfigurationHash(base));
  });
});

describe("website capture configuration updates", () => {
  it("rejects enabled checks below the configured minimum interval", async () => {
    const existing = {
      visualEnabled: true,
      visualIntervalMinutes: 60,
      uptimeEnabled: false,
      uptimeIntervalMinutes: 5,
      keywordEnabled: false,
      keywordIntervalMinutes: 5,
      fullPage: true,
      waitUntil: "networkidle",
      timeoutMs: 30_000,
      pixelThreshold: 0.1,
      diffThreshold: 0.005,
      readinessSelector: null,
      consentBannerSelectors: [],
      expectedStatusCodes: [200],
      requiredKeywords: [],
      notifyVisualChanges: true,
      notifyUptimeIncidents: true,
      notifyKeywordFailures: true,
      captureConfigHash: "a".repeat(64),
      viewports: [{ viewportId: "desktop-id" }],
    };
    const tx = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ maxActiveSchedules: 100 }) },
      website: { findMany: jest.fn().mockResolvedValue([]) },
      monitorConfig: { findUnique: jest.fn().mockResolvedValue(existing) },
      viewport: { count: jest.fn().mockResolvedValue(1) },
    };
    const prisma = {
      website: { findFirst: jest.fn().mockResolvedValue({ id: "website-id", workspaceId: "workspace-id", rootUrl: "https://example.test", monitoringTimezone: "UTC" }) },
      workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
      websitePage: { findFirst: jest.fn().mockResolvedValue({ id: "page-id" }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const service = new WebsitesService(prisma as unknown as PrismaService, {} as never, {} as never, { get: (_key: string, fallback: unknown) => fallback } as never);

    await expect(service.savePageConfiguration(user, "website-id", "page-id", { uptimeEnabled: true, uptimeIntervalMinutes: 1 })).rejects.toThrow("at least every 5 minutes");
    expect(tx.viewport.count).toHaveBeenCalledTimes(1);
  });

  it("keeps existing per-viewport baselines compatible when only selected viewports change", async () => {
    const legacyHash = "a".repeat(64);
    const existing = {
      websitePageId: "page-id",
      visualEnabled: true,
      visualIntervalMinutes: 60,
      uptimeEnabled: false,
      uptimeIntervalMinutes: 5,
      keywordEnabled: false,
      keywordIntervalMinutes: 5,
      fullPage: true,
      waitUntil: "networkidle",
      timeoutMs: 30_000,
      pixelThreshold: 0.1,
      diffThreshold: 0.005,
      readinessSelector: null,
      consentBannerSelectors: [],
      expectedStatusCodes: [200],
      requiredKeywords: [],
      notifyVisualChanges: true,
      notifyUptimeIncidents: true,
      notifyKeywordFailures: true,
      captureConfigHash: legacyHash,
      viewports: [{ viewportId: "desktop-id" }],
    };
    const tx = {
      monitorConfig: {
        findUnique: jest.fn().mockResolvedValue(existing),
        upsert: jest.fn().mockImplementation(async ({ update }: { update: { captureConfigHash: string } }) => ({ ...existing, captureConfigHash: update.captureConfigHash, viewports: [] })),
      },
      viewport: { count: jest.fn().mockResolvedValue(2) },
      ignoreRegion: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ maxActiveSchedules: 100 }) },
      website: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      website: { findFirst: jest.fn().mockResolvedValue({ id: "website-id", workspaceId: "workspace-id", rootUrl: "https://example.test", monitoringTimezone: "UTC" }) },
      workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
      websitePage: { findFirst: jest.fn().mockResolvedValue({ id: "page-id" }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const service = new WebsitesService(prisma as unknown as PrismaService, {} as never, {} as never, { get: (_key: string, fallback: unknown) => fallback } as never);

    const result = await service.savePageConfiguration(user, "website-id", "page-id", { viewportIds: ["desktop-id", "mobile-id"] });

    expect(tx.monitorConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ captureConfigHash: legacyHash }),
    }));
    expect(result.configuration.captureConfigHash).toBe(legacyHash);
  });
});

describe("administrator-configured account limits", () => {
  it("enforces the persisted maximum website count before creating another website", async () => {
    const tx = {
      userSettings: { findUnique: jest.fn().mockResolvedValue({ defaultViewportKeys: ["desktop-default"] }) },
      viewport: { findMany: jest.fn().mockResolvedValue([{ id: "desktop-id" }]) },
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ maxWebsites: 1, maxPagesPerWebsite: 50, maxActiveSchedules: 100 }) },
      website: { count: jest.fn().mockResolvedValue(1), create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new WebsitesService(prisma as unknown as PrismaService, {} as never, {} as never, { get: (_key: string, fallback: unknown) => fallback } as never);
    Object.defineProperty(service, "resolveWorkspaceForCreate", { value: async () => "workspace-id" });
    Object.defineProperty(service, "validateRootUrl", { value: async () => new URL("https://example.test/") });

    await expect(service.create(user, { name: "Over limit", rootUrl: "https://example.test/", authorizationAcknowledged: true, pages: [] } as CreateWebsiteDto)).rejects.toThrow("registered website limit");
    expect(tx.website.create).not.toHaveBeenCalled();
  });
});

describe("domain reminder setting updates", () => {
  it("cancels removed milestones and schedules newly configured thresholds against the current expiry", async () => {
    const current = {
      id: "website-id",
      workspaceId: "workspace-id",
      rootUrl: "https://www.example.com/",
      normalizedHost: "www.example.com",
      monitoringTimezone: "UTC",
      domainReminderDays: [60, 30, 14, 7, 1],
      manualDomainExpiresAt: null,
      manualDomainExpiryVerifiedAt: null,
    };
    const expiry = new Date("2027-04-05T23:59:59.999Z");
    const updated = { ...current, domainReminderDays: [30, 7], storageQuotaBytes: 0n };
    const tx = {
      website: { update: jest.fn().mockResolvedValue(updated) },
      domainCheck: { findFirst: jest.fn().mockResolvedValue({ expiresAt: expiry, checkedAt: new Date("2026-01-01T00:00:00.000Z") }) },
      domainReminderEvent: { updateMany: jest.fn().mockResolvedValue({ count: 4 }), upsert: jest.fn().mockResolvedValue({}) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      website: { findFirst: jest.fn().mockResolvedValue(current) },
      workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const service = new WebsitesService(prisma as unknown as PrismaService, {} as never, {} as never, { get: (_key: string, fallback: unknown) => fallback } as never);

    await service.updateMonitoring(user, "website-id", { domainReminderDays: [30, 7] });

    expect(tx.domainReminderEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ OR: expect.arrayContaining([expect.objectContaining({ milestone: { notIn: ["DAYS_30", "DAYS_7", "EXPIRED"] } })]) }),
    }));
    expect(tx.domainReminderEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ milestone: "DAYS_30", expiresAt: expiry }) }));
    expect(tx.domainReminderEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ milestone: "DAYS_7", expiresAt: expiry }) }));
    expect(tx.domainReminderEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ milestone: "EXPIRED", expiresAt: expiry }) }));
  });
});

const user: AuthenticatedUser = {
  id: "10000000-0000-4000-8000-000000000001",
  email: "owner@example.test",
  displayName: "Workspace Owner",
  role: "USER",
  createdAt: new Date().toISOString(),
};

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import {
  CheckStatus,
  Prisma,
  PrismaService,
  WebsiteStatus,
  type Website,
} from "@sitesentinel/database";
import type { AuthenticatedUser } from "../auth/auth.types";
import { OutboundUrlValidationError, registrableDomain } from "@sitesentinel/monitoring";
import { defaultWebsiteStorageQuotaFromEnvironment } from "@sitesentinel/storage";
import { ScreenshotStorageService } from "../storage/storage.service";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import {
  CreateMaintenanceWindowDto,
  CreateWebsiteDto,
  CreateWebsitePageDto,
  CustomViewportDto,
  DOMAIN_INTERVALS,
  MonitorConfigurationDto,
  UpdateMaintenanceWindowDto,
  UpdateWebsiteDto,
  UpdateWebsiteMonitoringDto,
  UpdateWebsitePageDto,
  WebsiteListQueryDto,
} from "./dto/website.dto";

const AUTHORIZATION_ACKNOWLEDGEMENT = "The user confirmed website ownership or written authorization to monitor this website.";
const builtInViewportKeys = ["desktop-default", "tablet-default", "mobile-default"] as const;
const websiteDetailInclude = {
  pages: {
    orderBy: [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }],
    include: {
      monitorConfig: { include: { viewports: { include: { viewport: true } } } },
      ignoreRegions: { orderBy: { createdAt: "asc" as const } },
      _count: { select: { visualComparisons: true, uptimeChecks: true, screenshots: true } },
    },
  },
  maintenanceWindows: { orderBy: { startsAt: "asc" as const } },
  _count: { select: { uptimeChecks: true, domainChecks: true, certificateChecks: true } },
} satisfies Prisma.WebsiteInclude;

type WebsiteDetail = Prisma.WebsiteGetPayload<{ include: typeof websiteDetailInclude }>;
type SerializedWebsiteDetail = Omit<WebsiteDetail, "storageQuotaBytes"> & {
  storageQuotaBytes: string;
  monitoringEnabled: boolean;
};
type DatabaseSession = Prisma.TransactionClient;

export interface CaptureConfigurationFingerprintInput {
  pageUrl: string;
  authorizedRootUrl: string;
  timezone: string;
  fullPage: boolean;
  waitUntil: string;
  timeoutMs: number;
  readinessSelector: string | null;
  ignoreSelectors: string[];
  consentBannerSelectors: string[];
}

export function captureConfigurationHash(input: CaptureConfigurationFingerprintInput): string {
  return createHash("sha256").update(JSON.stringify({
    pageUrl: input.pageUrl,
    authorizedRootUrl: input.authorizedRootUrl,
    timezone: input.timezone,
    fullPage: input.fullPage,
    waitUntil: input.waitUntil,
    timeoutMs: input.timeoutMs,
    readinessSelector: input.readinessSelector,
    ignoreSelectors: [...input.ignoreSelectors].sort(),
    consentBannerSelectors: [...input.consentBannerSelectors].sort(),
  })).digest("hex");
}

@Injectable()
export class WebsitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly urlSecurity: OutboundUrlSecurityService,
    private readonly screenshots: ScreenshotStorageService,
    private readonly config: ConfigService,
  ) {}

  async list(user: AuthenticatedUser, query: WebsiteListQueryDto) {
    const memberships = await this.prisma.workspaceMembership.findMany({
      where: { userId: user.id },
      select: { workspaceId: true },
    });
    const workspaceIds = memberships.map(({ workspaceId }) => workspaceId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.WebsiteWhereInput = {
      workspaceId: { in: workspaceIds },
      ...(query.status && query.status !== "ALL" ? { status: query.status } : {}),
      ...(query.search?.trim() ? {
        OR: [
          { name: { contains: query.search.trim(), mode: "insensitive" } },
          { rootUrl: { contains: query.search.trim(), mode: "insensitive" } },
          { description: { contains: query.search.trim(), mode: "insensitive" } },
        ],
      } : {}),
    };
    const [websites, total] = await Promise.all([
      this.prisma.website.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { _count: { select: { pages: true } } },
      }),
      this.prisma.website.count({ where }),
    ]);
    return {
      websites: websites.map((website) => this.serializeWebsite({ ...website, monitoringEnabled: website.status === WebsiteStatus.ACTIVE })),
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
    };
  }

  async get(user: AuthenticatedUser, websiteId: string): Promise<{ website: SerializedWebsiteDetail }> {
    const accessible = await this.findWebsite(user.id, websiteId, false);
    const website = await this.prisma.website.findUniqueOrThrow({ where: { id: accessible.id }, include: websiteDetailInclude });
    const pages = website.pages.map((page) => ({
      ...page,
      monitorConfig: page.monitorConfig ? {
        ...page.monitorConfig,
        visualAlertPercent: page.monitorConfig.diffThreshold * 100,
        ignoreSelectors: page.ignoreRegions.flatMap(({ selector }) => selector ? [selector] : []),
      } : null,
    }));
    return { website: this.serializeWebsite({ ...website, pages, monitoringEnabled: website.status === WebsiteStatus.ACTIVE }) };
  }

  async create(user: AuthenticatedUser, dto: CreateWebsiteDto) {
    const workspaceId = await this.resolveWorkspaceForCreate(user.id, dto.workspaceId);
    const root = await this.validateRootUrl(dto.rootUrl);
    const pages = await Promise.all((dto.pages ?? []).map((page) => this.validatePageInput(root.href, page)));
    try {
      const website = await this.prisma.$transaction(async (tx) => {
        const userPreferences = await tx.userSettings.findUnique({
          where: { userId: user.id },
          include: { defaultNotificationChannels: { include: { notificationChannel: { select: { id: true, workspaceId: true } } } } },
        });
        const timezone = this.validateTimezone(dto.monitoringTimezone ?? userPreferences?.monitoringTimezone ?? "UTC");
        const preferenceViewportKeys = userPreferences?.defaultViewportKeys.length ? userPreferences.defaultViewportKeys : ["desktop-default"];
        const preferredIds = (await tx.viewport.findMany({ where: { key: { in: preferenceViewportKeys }, isBuiltIn: true }, select: { id: true } })).map(({ id }) => id);
        const defaultViewportIds = preferredIds.length ? preferredIds : userPreferences ? [] : await this.defaultViewportIds(tx);
        if (!defaultViewportIds.length) throw new ConflictException("Your saved default viewports are no longer available. Update preferences before creating a monitored website.");
        const limits = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { maxWebsites: true, maxPagesPerWebsite: true, maxActiveSchedules: true } });
        const websiteCount = await tx.website.count({ where: { createdById: user.id } });
        if (websiteCount >= limits.maxWebsites) throw new ConflictException("Your account has reached its registered website limit. Contact an administrator to adjust it.");
        if (pages.length > limits.maxPagesPerWebsite) throw new ConflictException("This website would exceed your account's page limit. Contact an administrator to adjust it.");
        const requestedSchedules = (dto.domainMonitoringEnabled ? 1 : 0) + (dto.certificateMonitoringEnabled ? 1 : 0) + pages.reduce((total, page) => total + this.pageScheduleContribution({ viewportIds: defaultViewportIds, ...page.dto.configuration }, page.dto.enabled ?? true), 0);
        const existingSchedules = await this.activeScheduleCountForOwner(tx, user.id);
        if (existingSchedules + requestedSchedules > limits.maxActiveSchedules) throw new ConflictException("This configuration would exceed your account's active monitoring limit. Contact an administrator to adjust it.");
        const created = await tx.website.create({
          data: {
            workspaceId,
            createdById: user.id,
            name: dto.name,
            rootUrl: root.href,
            normalizedHost: root.hostname,
            description: dto.description || null,
            authorizationRecord: this.authorizationRecord(dto.authorizationReference),
            authorizationAcknowledgedAt: new Date(),
            monitoringTimezone: timezone,
            domainMonitoringEnabled: dto.domainMonitoringEnabled ?? false,
            domainIntervalMinutes: this.domainInterval(dto.domainIntervalMinutes ?? 1440),
            certificateMonitoringEnabled: dto.certificateMonitoringEnabled ?? false,
            certificateIntervalMinutes: this.domainInterval(dto.certificateIntervalMinutes ?? 1440),
            notifyDomainExpiry: dto.notifyDomainExpiry ?? true,
            notifyCertificateExpiry: dto.notifyCertificateExpiry ?? true,
            domainReminderDays: this.cleanReminderDays(dto.domainReminderDays ?? userPreferences?.domainExpiryReminderDays ?? [60, 30, 14, 7, 1]),
            certificateReminderDays: this.cleanReminderDays(userPreferences?.certificateExpiryReminderDays ?? [60, 30, 14, 7, 1]),
            storageQuotaBytes: defaultWebsiteStorageQuotaFromEnvironment(),
          },
        });
        for (let index = 0; index < pages.length; index += 1) {
          const pageInput = pages[index]!;
          const createdPage = await tx.websitePage.create({
            data: {
              websiteId: created.id,
              name: pageInput.dto.name,
              url: pageInput.url,
              normalizedUrl: pageInput.url,
              enabled: pageInput.dto.enabled ?? true,
              sortOrder: index,
            },
          });
          const pageDefaults: MonitorConfigurationDto = {
            visualEnabled: true,
            visualIntervalMinutes: userPreferences?.visualIntervalMinutes ?? 60,
            uptimeEnabled: false,
            uptimeIntervalMinutes: userPreferences?.uptimeIntervalMinutes ?? 5,
            viewportIds: defaultViewportIds,
            visualAlertPercent: userPreferences?.visualAlertPercent ?? 0.5,
            fullPage: userPreferences?.screenshotFullPage ?? true,
            waitUntil: userPreferences?.screenshotWaitUntil ?? "networkidle",
            timeoutMs: userPreferences?.screenshotTimeoutMs ?? 30000,
          };
          await this.saveConfiguration(tx, createdPage.id, { ...pageDefaults, ...pageInput.dto.configuration });
        }
        const defaultChannelIds = userPreferences?.defaultNotificationChannels.filter(({ notificationChannel }) => notificationChannel.workspaceId === workspaceId).map(({ notificationChannelId }) => notificationChannelId) ?? [];
        if (defaultChannelIds.length && userPreferences) await tx.notificationChannelWebsite.createMany({ data: defaultChannelIds.map((notificationChannelId) => ({
          notificationChannelId,
          websiteId: created.id,
          isUserDefault: true,
          eventPreferencesOverride: userPreferences.notificationEventPreferences,
          cooldownSecondsOverride: userPreferences.notificationCooldownSeconds,
          notifyRecoveryOverride: userPreferences.notifyRecovery,
        })), skipDuplicates: true });
        await tx.auditLog.create({ data: { workspaceId, actorId: user.id, action: "WEBSITE_CREATED", targetType: "Website", targetId: created.id, details: { name: created.name, pageCount: pages.length } } });
        return tx.website.findUniqueOrThrow({ where: { id: created.id }, include: websiteDetailInclude });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { website: this.serializeWebsite({ ...website, monitoringEnabled: website.status === WebsiteStatus.ACTIVE }) };
    } catch (error) {
      this.throwIfUniqueConflict(error, "A website with this URL already exists in the selected workspace.");
      throw error;
    }
  }

  async update(user: AuthenticatedUser, websiteId: string, dto: UpdateWebsiteDto) {
    const current = await this.findWebsite(user.id, websiteId, true);
    const data: Prisma.WebsiteUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description || null;
    if (dto.monitoringEnabled !== undefined) data.status = dto.monitoringEnabled ? WebsiteStatus.ACTIVE : WebsiteStatus.PAUSED;

    if (dto.rootUrl !== undefined) {
      const root = await this.validateRootUrl(dto.rootUrl);
      if (dto.authorizationAcknowledged !== true) {
        throw new BadRequestException("Confirm ownership or written authorization again before changing the authorized website URL.");
      }
      const pages = await this.prisma.websitePage.findMany({ where: { websiteId }, select: { url: true } });
      for (const page of pages) {
        try {
          this.urlSecurity.assertWithinWebsiteScope(root.href, page.url);
        } catch (error) {
          throw this.badUrl(error, "The new website scope would exclude a registered page. Update or remove that page first.");
        }
      }
      data.rootUrl = root.href;
      data.normalizedHost = root.hostname;
      data.authorizationRecord = this.authorizationRecord(dto.authorizationReference);
      data.authorizationAcknowledgedAt = new Date();
    }

    if (!Object.keys(data).length) throw new BadRequestException("Provide at least one website field to update.");
    const rootChanged = dto.rootUrl !== undefined && data.rootUrl !== current.rootUrl;
    try {
      const website = await this.prisma.$transaction(async (tx) => {
        if (dto.monitoringEnabled === true && current.status !== WebsiteStatus.ACTIVE && current.createdById) {
          const limits = await tx.user.findUniqueOrThrow({ where: { id: current.createdById }, select: { maxActiveSchedules: true } });
          const existingSchedules = await this.activeScheduleCountForOwner(tx, current.createdById);
          const websiteSchedules = await this.websiteScheduleContribution(tx, current.id);
          if (existingSchedules + websiteSchedules > limits.maxActiveSchedules) throw new ConflictException("Resuming this website would exceed its owner's active monitoring limit. Ask an administrator to adjust the limit.");
        }
        const updated = await tx.website.update({ where: { id: current.id }, data });
        if (rootChanged) await this.refreshWebsiteCaptureConfigHashes(tx, current.id);
        await tx.auditLog.create({ data: { workspaceId: current.workspaceId, actorId: user.id, action: "WEBSITE_UPDATED", targetType: "Website", targetId: current.id, details: { changedFields: Object.keys(dto).filter((key) => key !== "authorizationAcknowledged") } } });
        return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { website: this.serializeWebsite({ ...website, monitoringEnabled: website.status === WebsiteStatus.ACTIVE }) };
    } catch (error) {
      this.throwIfUniqueConflict(error, "A website with this URL already exists in the selected workspace.");
      throw error;
    }
  }

  async remove(user: AuthenticatedUser, websiteId: string) {
    const website = await this.findWebsite(user.id, websiteId, true);
    await this.prisma.$transaction(async (tx) => {
      await this.screenshots.lockWebsite(tx, website.id);
      await this.screenshots.deleteWebsiteObjects(tx, website.id);
      await tx.auditLog.create({ data: { workspaceId: website.workspaceId, actorId: user.id, action: "WEBSITE_REMOVED", targetType: "Website", targetId: website.id, details: { name: website.name } } });
      await tx.website.delete({ where: { id: website.id } });
    });
    return { status: "deleted" };
  }

  async updateMonitoring(user: AuthenticatedUser, websiteId: string, dto: UpdateWebsiteMonitoringDto) {
    const current = await this.findWebsite(user.id, websiteId, true);
    const data: Prisma.WebsiteUpdateInput = {};
    if (dto.domainMonitoringEnabled !== undefined) data.domainMonitoringEnabled = dto.domainMonitoringEnabled;
    if (dto.domainIntervalMinutes !== undefined) data.domainIntervalMinutes = this.domainInterval(dto.domainIntervalMinutes);
    if (dto.certificateMonitoringEnabled !== undefined) data.certificateMonitoringEnabled = dto.certificateMonitoringEnabled;
    if (dto.certificateIntervalMinutes !== undefined) data.certificateIntervalMinutes = this.domainInterval(dto.certificateIntervalMinutes);
    if (dto.monitoringTimezone !== undefined) data.monitoringTimezone = this.validateTimezone(dto.monitoringTimezone);
    if (dto.notifyDomainExpiry !== undefined) data.notifyDomainExpiry = dto.notifyDomainExpiry;
    if (dto.notifyCertificateExpiry !== undefined) data.notifyCertificateExpiry = dto.notifyCertificateExpiry;
    if (dto.domainReminderDays !== undefined) data.domainReminderDays = this.cleanReminderDays(dto.domainReminderDays);
    if (!Object.keys(data).length) throw new BadRequestException("Provide at least one monitoring setting to update.");
    const timezoneChanged = dto.monitoringTimezone !== undefined && data.monitoringTimezone !== current.monitoringTimezone;
    const website = await this.prisma.$transaction(async (tx) => {
      if (current.status === WebsiteStatus.ACTIVE && current.createdById) {
        const limits = await tx.user.findUniqueOrThrow({ where: { id: current.createdById }, select: { maxActiveSchedules: true } });
        const before = Number(current.domainMonitoringEnabled) + Number(current.certificateMonitoringEnabled);
        const after = Number(dto.domainMonitoringEnabled ?? current.domainMonitoringEnabled) + Number(dto.certificateMonitoringEnabled ?? current.certificateMonitoringEnabled);
        const existingSchedules = await this.activeScheduleCountForOwner(tx, current.createdById);
        if (existingSchedules - before + after > limits.maxActiveSchedules) throw new ConflictException("This configuration would exceed its owner's active monitoring limit. Ask an administrator to adjust the limit.");
      }
      const updated = await tx.website.update({ where: { id: websiteId }, data });
      await tx.auditLog.create({ data: { workspaceId: current.workspaceId, actorId: user.id, action: "MONITORING_CONFIGURATION_CHANGED", targetType: "Website", targetId: websiteId, details: { changedFields: Object.keys(dto) } } });
      if (timezoneChanged) await this.refreshWebsiteCaptureConfigHashes(tx, websiteId);
      if (dto.domainReminderDays !== undefined && JSON.stringify(dto.domainReminderDays) !== JSON.stringify(current.domainReminderDays)) {
        const domain = registrableDomain(updated.normalizedHost);
        if (domain) {
          const automatic = await tx.domainCheck.findFirst({
            where: { websiteId, domain, lookupSource: { in: ["RDAP", "WHOIS"] }, status: CheckStatus.SUCCESS, expiresAt: { not: null } },
            orderBy: [{ checkedAt: "desc" }, { id: "desc" }],
            select: { expiresAt: true, checkedAt: true },
          });
          const manualIsNewer = updated.manualDomainExpiresAt && updated.manualDomainExpiryVerifiedAt && (!automatic || updated.manualDomainExpiryVerifiedAt > automatic.checkedAt);
          const expiresAt = manualIsNewer ? updated.manualDomainExpiresAt : automatic?.expiresAt ?? updated.manualDomainExpiresAt;
          if (expiresAt) await this.prepareDomainReminderEvents(tx, websiteId, domain, expiresAt, updated.domainReminderDays, new Date());
          else await tx.domainReminderEvent.updateMany({ where: { websiteId, domain, cancelledAt: null }, data: { cancelledAt: new Date() } });
        }
      }
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { website: this.serializeWebsite(website) };
  }

  async addPage(user: AuthenticatedUser, websiteId: string, dto: CreateWebsitePageDto) {
    const website = await this.findWebsite(user.id, websiteId, true);
    const validated = await this.validatePageInput(website.rootUrl, dto);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const limits = await tx.user.findUniqueOrThrow({ where: { id: website.createdById ?? user.id }, select: { maxPagesPerWebsite: true, maxActiveSchedules: true } });
        const pageCount = await tx.websitePage.count({ where: { websiteId } });
        if (pageCount >= limits.maxPagesPerWebsite) throw new ConflictException("This website has reached its page limit. Contact an administrator to adjust it.");
        if (website.status === WebsiteStatus.ACTIVE) {
          const ownerId = website.createdById ?? user.id;
          const existingSchedules = await this.activeScheduleCountForOwner(tx, ownerId);
          const requestedSchedules = this.pageScheduleContribution(dto.configuration, dto.enabled ?? true);
          if (existingSchedules + requestedSchedules > limits.maxActiveSchedules) throw new ConflictException("This page would exceed its owner's active monitoring limit. Ask an administrator to adjust the limit.");
        }
        const page = await tx.websitePage.create({
          data: {
            websiteId,
            name: dto.name,
            url: validated.url,
            normalizedUrl: validated.url,
            enabled: dto.enabled ?? true,
          },
        });
        if (dto.configuration) await this.saveConfiguration(tx, page.id, dto.configuration);
        await tx.auditLog.create({ data: { workspaceId: website.workspaceId, actorId: user.id, action: "WEBSITE_PAGE_CREATED", targetType: "WebsitePage", targetId: page.id, details: { websiteId, name: page.name, monitoringConfigured: Boolean(dto.configuration) } } });
        return { page: await tx.websitePage.findUniqueOrThrow({ where: { id: page.id }, include: { monitorConfig: { include: { viewports: { include: { viewport: true } } } }, ignoreRegions: true } }) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      this.throwIfUniqueConflict(error, "This page URL is already registered for the website.");
      throw error;
    }
  }

  async updatePage(user: AuthenticatedUser, websiteId: string, pageId: string, dto: UpdateWebsitePageDto) {
    const website = await this.findWebsite(user.id, websiteId, true);
    const currentPage = await this.findPage(websiteId, pageId);
    const data: Prisma.WebsitePageUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.enabled !== undefined) data.enabled = dto.enabled;
    let pageUrlChanged = false;
    if (dto.url !== undefined) {
      const validated = await this.validatePageUrl(website.rootUrl, dto.url);
      data.url = validated;
      data.normalizedUrl = validated;
      pageUrlChanged = validated !== currentPage.url;
    }
    if (!Object.keys(data).length) throw new BadRequestException("Provide at least one page field to update.");
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.enabled === true && !currentPage.enabled && website.status === WebsiteStatus.ACTIVE) {
          const ownerId = website.createdById ?? user.id;
          const limits = await tx.user.findUniqueOrThrow({ where: { id: ownerId }, select: { maxActiveSchedules: true } });
          const currentConfig = await tx.monitorConfig.findUnique({ where: { websitePageId: currentPage.id }, include: { viewports: true } });
          const nextCount = this.activeScheduleCountForOwner(tx, ownerId);
          const pageSchedules = currentConfig ? this.monitorConfigurationContribution(currentConfig) : 0;
          if (await nextCount + pageSchedules > limits.maxActiveSchedules) throw new ConflictException("Resuming this page would exceed its owner's active monitoring limit. Ask an administrator to adjust the limit.");
        }
        const page = await tx.websitePage.update({ where: { id: currentPage.id }, data });
        if (pageUrlChanged) await this.refreshCaptureConfigHash(tx, currentPage.id);
        await tx.auditLog.create({ data: { workspaceId: website.workspaceId, actorId: user.id, action: "WEBSITE_PAGE_UPDATED", targetType: "WebsitePage", targetId: page.id, details: { websiteId, changedFields: Object.keys(dto) } } });
        return { page };
      });
    } catch (error) {
      this.throwIfUniqueConflict(error, "This page URL is already registered for the website.");
      throw error;
    }
  }

  async removePage(user: AuthenticatedUser, websiteId: string, pageId: string) {
    const website = await this.findWebsite(user.id, websiteId, true);
    await this.prisma.$transaction(async (tx) => {
      await this.screenshots.lockWebsite(tx, websiteId);
      const page = await tx.websitePage.findFirst({ where: { id: pageId, websiteId }, select: { id: true } });
      if (!page) throw new NotFoundException("Website page not found.");
      await this.screenshots.deletePageObjects(tx, websiteId, page.id);
      await tx.auditLog.create({ data: { workspaceId: website.workspaceId, actorId: user.id, action: "WEBSITE_PAGE_REMOVED", targetType: "WebsitePage", targetId: page.id, details: { websiteId } } });
      await tx.websitePage.delete({ where: { id: page.id } });
    });
    return { status: "deleted" };
  }

  async savePageConfiguration(user: AuthenticatedUser, websiteId: string, pageId: string, dto: MonitorConfigurationDto) {
    const website = await this.findWebsite(user.id, websiteId, true);
    await this.findPage(websiteId, pageId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const ownerId = website.createdById ?? user.id;
        const limits = await tx.user.findUniqueOrThrow({ where: { id: ownerId }, select: { maxActiveSchedules: true } });
        const previous = await tx.monitorConfig.findUnique({ where: { websitePageId: pageId }, include: { viewports: true } });
        const configuration = await this.saveConfiguration(tx, pageId, dto);
        if (website.status === WebsiteStatus.ACTIVE) {
          const activeSchedules = await this.activeScheduleCountForOwner(tx, ownerId);
          const priorCount = previous ? this.monitorConfigurationContribution(previous) : 0;
          const nextCount = this.monitorConfigurationContribution(configuration);
          if (activeSchedules - priorCount + nextCount > limits.maxActiveSchedules) throw new ConflictException("This configuration would exceed its owner's active monitoring limit. Ask an administrator to adjust the limit.");
        }
        await tx.auditLog.create({ data: { workspaceId: website.workspaceId, actorId: user.id, action: "MONITORING_CONFIGURATION_CHANGED", targetType: "WebsitePage", targetId: pageId, details: { websiteId, changedFields: Object.keys(dto) } } });
        return { configuration };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      this.throwIfUniqueConflict(error, "One or more selected viewports are already unavailable.");
      throw error;
    }
  }

  async listViewports() {
    const viewports = await this.prisma.viewport.findMany({
      where: { isBuiltIn: true },
      orderBy: [{ width: "desc" }, { height: "asc" }],
    });
    return { viewports };
  }

  async createCustomViewport(dto: CustomViewportDto) {
    const deviceScaleFactor = dto.deviceScaleFactor ?? 1;
    if (dto.width * dto.height * deviceScaleFactor * deviceScaleFactor > 6_000_000) {
      throw new BadRequestException("The scaled viewport pixel area cannot exceed 6,000,000 pixels.");
    }
    const isMobile = dto.isMobile ?? false;
    const hasTouch = dto.hasTouch ?? false;
    const key = `custom-${dto.width}x${dto.height}-s${deviceScaleFactor}-m${Number(isMobile)}-t${Number(hasTouch)}`;
    const viewport = await this.prisma.viewport.upsert({
      where: { key },
      update: { name: dto.name, width: dto.width, height: dto.height, deviceScaleFactor, isMobile, hasTouch },
      create: { key, name: dto.name, width: dto.width, height: dto.height, deviceScaleFactor, isMobile, hasTouch, isBuiltIn: false },
    });
    return { viewport };
  }

  async createMaintenanceWindow(user: AuthenticatedUser, websiteId: string, dto: CreateMaintenanceWindowDto) {
    const website = await this.findWebsite(user.id, websiteId, true);
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || startsAt >= endsAt) {
      throw new BadRequestException("The maintenance window must have valid timestamps and end after its start.");
    }
    const timezone = this.validateTimezone(dto.timezone);
    const window = await this.prisma.$transaction(async (tx) => {
      const created = await tx.maintenanceWindow.create({ data: { workspaceId: website.workspaceId, websiteId: website.id, name: dto.name, startsAt, endsAt, timezone } });
      await tx.auditLog.create({ data: { workspaceId: website.workspaceId, actorId: user.id, action: "MAINTENANCE_WINDOW_CREATED", targetType: "MaintenanceWindow", targetId: created.id, details: { websiteId: website.id, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() } } });
      return created;
    });
    return { maintenanceWindow: window };
  }

  async updateMaintenanceWindow(user: AuthenticatedUser, websiteId: string, windowId: string, dto: UpdateMaintenanceWindowDto) {
    await this.findWebsite(user.id, websiteId, true);
    const current = await this.prisma.maintenanceWindow.findFirst({ where: { id: windowId, websiteId } });
    if (!current) throw new NotFoundException("Maintenance window not found.");
    const startsAt = dto.startsAt === undefined ? current.startsAt : new Date(dto.startsAt);
    const endsAt = dto.endsAt === undefined ? current.endsAt : new Date(dto.endsAt);
    if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || startsAt >= endsAt) {
      throw new BadRequestException("The maintenance window must have valid timestamps and end after its start.");
    }
    const timezone = dto.timezone === undefined ? current.timezone : this.validateTimezone(dto.timezone);
    const window = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.maintenanceWindow.update({ where: { id: current.id }, data: { ...(dto.name === undefined ? {} : { name: dto.name }), ...(dto.startsAt === undefined ? {} : { startsAt }), ...(dto.endsAt === undefined ? {} : { endsAt }), ...(dto.timezone === undefined ? {} : { timezone }), ...(dto.enabled === undefined ? {} : { enabled: dto.enabled }) } });
      await tx.auditLog.create({ data: { workspaceId: current.workspaceId, actorId: user.id, action: "MAINTENANCE_WINDOW_UPDATED", targetType: "MaintenanceWindow", targetId: current.id, details: { changedFields: Object.keys(dto) } } });
      return updated;
    });
    return { maintenanceWindow: window };
  }

  async removeMaintenanceWindow(user: AuthenticatedUser, websiteId: string, windowId: string) {
    await this.findWebsite(user.id, websiteId, true);
    const current = await this.prisma.maintenanceWindow.findFirst({ where: { id: windowId, websiteId }, select: { id: true, workspaceId: true } });
    if (!current) throw new NotFoundException("Maintenance window not found.");
    await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({ data: { workspaceId: current.workspaceId, actorId: user.id, action: "MAINTENANCE_WINDOW_REMOVED", targetType: "MaintenanceWindow", targetId: current.id, details: { websiteId } } });
      await tx.maintenanceWindow.delete({ where: { id: current.id } });
    });
    return { status: "deleted" };
  }

  private async saveConfiguration(tx: DatabaseSession, websitePageId: string, dto: MonitorConfigurationDto) {
    const existing = await tx.monitorConfig.findUnique({
      where: { websitePageId },
      include: { viewports: true },
    });
    const viewportIds = dto.viewportIds ?? existing?.viewports.map(({ viewportId }) => viewportId) ?? await this.defaultViewportIds(tx);
    if (viewportIds.length < 1) throw new BadRequestException("Select at least one viewport for visual monitoring.");
    const foundCount = await tx.viewport.count({ where: { id: { in: viewportIds } } });
    if (foundCount !== new Set(viewportIds).size) throw new BadRequestException("One or more selected viewport IDs are invalid.");

    const values = {
      visualEnabled: dto.visualEnabled ?? existing?.visualEnabled ?? true,
      visualIntervalMinutes: dto.visualIntervalMinutes ?? existing?.visualIntervalMinutes ?? 60,
      uptimeEnabled: dto.uptimeEnabled ?? existing?.uptimeEnabled ?? false,
      uptimeIntervalMinutes: dto.uptimeIntervalMinutes ?? existing?.uptimeIntervalMinutes ?? 5,
      uptimeTimeoutMs: dto.uptimeTimeoutMs ?? existing?.uptimeTimeoutMs ?? 10000,
      maxRedirects: dto.maxRedirects ?? existing?.maxRedirects ?? 5,
      maxResponseBytes: dto.maxResponseBytes ?? existing?.maxResponseBytes ?? 1048576,
      keywordEnabled: dto.keywordEnabled ?? existing?.keywordEnabled ?? false,
      keywordIntervalMinutes: dto.keywordIntervalMinutes ?? existing?.keywordIntervalMinutes ?? 5,
      keywordCaseSensitive: dto.keywordCaseSensitive ?? existing?.keywordCaseSensitive ?? false,
      keywordMatchMode: dto.keywordMatchMode ?? existing?.keywordMatchMode ?? "ALL",
      fullPage: dto.fullPage ?? existing?.fullPage ?? true,
      waitUntil: dto.waitUntil ?? existing?.waitUntil ?? "networkidle",
      timeoutMs: dto.timeoutMs ?? existing?.timeoutMs ?? 30000,
      pixelThreshold: dto.pixelThreshold ?? existing?.pixelThreshold ?? 0.1,
      diffThreshold: dto.visualAlertPercent === undefined ? existing?.diffThreshold ?? 0.005 : dto.visualAlertPercent / 100,
      readinessSelector: dto.readinessSelector === undefined ? existing?.readinessSelector ?? null : dto.readinessSelector?.trim() || null,
      consentBannerSelectors: this.cleanUniqueStrings(dto.consentBannerSelectors ?? existing?.consentBannerSelectors ?? []),
      expectedStatusCodes: dto.expectedStatusCodes ?? existing?.expectedStatusCodes ?? [200],
      requiredKeywords: this.cleanUniqueStrings(dto.expectedKeywords ?? existing?.requiredKeywords ?? []),
      notifyVisualChanges: dto.notifyVisualChanges ?? existing?.notifyVisualChanges ?? true,
      notifyUptimeIncidents: dto.notifyUptimeIncidents ?? existing?.notifyUptimeIncidents ?? true,
      notifyKeywordFailures: dto.notifyKeywordFailures ?? existing?.notifyKeywordFailures ?? true,
    };
    const minimumInterval = this.minimumMonitoringIntervalMinutes();
    if (values.visualEnabled && values.visualIntervalMinutes < minimumInterval) throw new BadRequestException(`Visual monitoring must run at least every ${minimumInterval} minutes.`);
    if (values.uptimeEnabled && values.uptimeIntervalMinutes < minimumInterval) throw new BadRequestException(`Uptime monitoring must run at least every ${minimumInterval} minutes.`);
    if (values.keywordEnabled && values.keywordIntervalMinutes < minimumInterval) throw new BadRequestException(`Keyword monitoring must run at least every ${minimumInterval} minutes.`);
    if (values.keywordEnabled && values.requiredKeywords.length === 0) {
      throw new BadRequestException("Add at least one expected keyword before enabling keyword monitoring.");
    }
    const previousIgnoreSelectors = existing ? await this.readIgnoreSelectors(tx, websitePageId) : [];
    const ignoreSelectors = this.cleanUniqueStrings(dto.ignoreSelectors ?? previousIgnoreSelectors);
    const captureSettingsChanged = !existing
      || !existing.captureConfigHash
      || existing.fullPage !== values.fullPage
      || existing.waitUntil !== values.waitUntil
      || existing.timeoutMs !== values.timeoutMs
      || existing.readinessSelector !== values.readinessSelector
      || !this.sameStringSet(previousIgnoreSelectors, ignoreSelectors)
      || !this.sameStringSet(existing.consentBannerSelectors, values.consentBannerSelectors);
    const captureConfigHash = captureSettingsChanged
      ? await this.captureConfigurationHashFor(tx, websitePageId, values, ignoreSelectors)
      : existing.captureConfigHash;
    const create: Prisma.MonitorConfigCreateInput = {
      websitePage: { connect: { id: websitePageId } },
      ...values,
      captureConfigHash,
      viewports: { create: viewportIds.map((viewportId) => ({ viewport: { connect: { id: viewportId } } })) },
    };
    const update: Prisma.MonitorConfigUpdateInput = {
      ...values,
      captureConfigHash,
      viewports: {
        deleteMany: {},
        create: viewportIds.map((viewportId) => ({ viewport: { connect: { id: viewportId } } })),
      },
    };
    const configuration = await tx.monitorConfig.upsert({ where: { websitePageId }, create, update, include: { viewports: { include: { viewport: true } } } });
    await tx.ignoreRegion.deleteMany({ where: { websitePageId } });
    if (ignoreSelectors.length) {
      await tx.ignoreRegion.createMany({
        data: ignoreSelectors.map((selector, index) => ({ websitePageId, name: `Ignore region ${index + 1}`, selector, enabled: true })),
      });
    }
    return { ...configuration, visualAlertPercent: configuration.diffThreshold * 100, ignoreSelectors };
  }

  private pageScheduleContribution(configuration: MonitorConfigurationDto | undefined, pageEnabled = true): number {
    if (!configuration || !pageEnabled) return 0;
    return ((configuration.visualEnabled ?? true) ? (configuration.viewportIds?.length ?? builtInViewportKeys.length) : 0)
      + Number(configuration.uptimeEnabled ?? false)
      + Number(configuration.keywordEnabled ?? false);
  }

  private monitorConfigurationContribution(configuration: { visualEnabled: boolean; uptimeEnabled: boolean; keywordEnabled: boolean; viewports: unknown[] }): number {
    return (configuration.visualEnabled ? configuration.viewports.length : 0) + Number(configuration.uptimeEnabled) + Number(configuration.keywordEnabled);
  }

  private async activeScheduleCountForOwner(tx: DatabaseSession, ownerId: string): Promise<number> {
    const websites = await tx.website.findMany({
      where: { createdById: ownerId, status: WebsiteStatus.ACTIVE, authorizationRecord: { not: null }, authorizationAcknowledgedAt: { not: null } },
      select: {
        domainMonitoringEnabled: true,
        certificateMonitoringEnabled: true,
        pages: { where: { enabled: true }, select: { monitorConfig: { select: { visualEnabled: true, uptimeEnabled: true, keywordEnabled: true, viewports: { select: { viewportId: true } } } } } },
      },
    });
    let total = 0;
    for (const website of websites) {
      total += Number(website.domainMonitoringEnabled) + Number(website.certificateMonitoringEnabled);
      for (const page of website.pages) if (page.monitorConfig) total += this.monitorConfigurationContribution(page.monitorConfig);
    }
    return total;
  }

  private async websiteScheduleContribution(tx: DatabaseSession, websiteId: string): Promise<number> {
    const website = await tx.website.findUniqueOrThrow({
      where: { id: websiteId },
      select: {
        domainMonitoringEnabled: true,
        certificateMonitoringEnabled: true,
        pages: { where: { enabled: true }, select: { monitorConfig: { select: { visualEnabled: true, uptimeEnabled: true, keywordEnabled: true, viewports: { select: { viewportId: true } } } } } },
      },
    });
    let total = Number(website.domainMonitoringEnabled) + Number(website.certificateMonitoringEnabled);
    for (const page of website.pages) if (page.monitorConfig) total += this.monitorConfigurationContribution(page.monitorConfig);
    return total;
  }

  private async defaultViewportIds(tx: DatabaseSession): Promise<string[]> {
    const viewports = await tx.viewport.findMany({ where: { key: { in: [...builtInViewportKeys] }, isBuiltIn: true }, select: { id: true } });
    if (viewports.length !== builtInViewportKeys.length) {
      throw new ConflictException("Built-in viewport presets are missing. Run the database seed command before configuring a page.");
    }
    return viewports.map(({ id }) => id);
  }

  private async readIgnoreSelectors(tx: DatabaseSession, websitePageId: string): Promise<string[]> {
    const regions = await tx.ignoreRegion.findMany({ where: { websitePageId, selector: { not: null } }, select: { selector: true }, orderBy: { createdAt: "asc" } });
    return regions.flatMap(({ selector }) => selector ? [selector] : []);
  }

  private async captureConfigurationHashFor(
    tx: DatabaseSession,
    websitePageId: string,
    configuration: Pick<CaptureConfigurationFingerprintInput, "fullPage" | "waitUntil" | "timeoutMs" | "readinessSelector" | "consentBannerSelectors">,
    ignoreSelectors: string[],
  ): Promise<string> {
    const page = await tx.websitePage.findUnique({
      where: { id: websitePageId },
      select: { url: true, website: { select: { rootUrl: true, monitoringTimezone: true } } },
    });
    if (!page) throw new NotFoundException("Website page not found.");
    return captureConfigurationHash({
      pageUrl: page.url,
      authorizedRootUrl: page.website.rootUrl,
      timezone: page.website.monitoringTimezone,
      fullPage: configuration.fullPage,
      waitUntil: configuration.waitUntil,
      timeoutMs: configuration.timeoutMs,
      readinessSelector: configuration.readinessSelector,
      ignoreSelectors,
      consentBannerSelectors: configuration.consentBannerSelectors,
    });
  }

  private async refreshCaptureConfigHash(tx: DatabaseSession, websitePageId: string): Promise<void> {
    const configuration = await tx.monitorConfig.findUnique({ where: { websitePageId } });
    if (!configuration) return;
    const ignoreSelectors = await this.readIgnoreSelectors(tx, websitePageId);
    const captureConfigHash = await this.captureConfigurationHashFor(tx, websitePageId, configuration, ignoreSelectors);
    if (captureConfigHash !== configuration.captureConfigHash) {
      await tx.monitorConfig.update({ where: { websitePageId }, data: { captureConfigHash } });
    }
  }

  private async refreshWebsiteCaptureConfigHashes(tx: DatabaseSession, websiteId: string): Promise<void> {
    const configurations = await tx.monitorConfig.findMany({
      where: { websitePage: { websiteId } },
      select: { websitePageId: true },
    });
    for (const { websitePageId } of configurations) await this.refreshCaptureConfigHash(tx, websitePageId);
  }

  private sameStringSet(left: string[], right: string[]): boolean {
    const normalize = (values: string[]) => [...new Set(values)].sort();
    return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
  }

  private async validatePageInput(rootUrl: string, dto: CreateWebsitePageDto) {
    return { dto, url: await this.validatePageUrl(rootUrl, dto.url) };
  }

  private async validateRootUrl(input: string): Promise<URL> {
    try {
      const target = await this.urlSecurity.validate(input);
      if (target.url.search) throw new BadRequestException("A website root URL cannot include a query string.");
      target.url.pathname = target.url.pathname.replace(/\/+$/, "") || "/";
      return target.url;
    } catch (error) {
      throw this.badUrl(error);
    }
  }

  private async validatePageUrl(rootUrl: string, input: string): Promise<string> {
    try {
      const target = await this.urlSecurity.validate(input);
      this.urlSecurity.assertWithinWebsiteScope(rootUrl, target.url.href);
      return this.normalizePageUrl(target.url);
    } catch (error) {
      throw this.badUrl(error);
    }
  }

  private normalizePageUrl(url: URL): string {
    url.hash = "";
    if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.href;
  }

  private badUrl(error: unknown, fallback = "The URL is not allowed. Use a public HTTP or HTTPS URL within the authorized website scope."): BadRequestException {
    if (error instanceof BadRequestException) return error;
    if (error instanceof OutboundUrlValidationError) return new BadRequestException(error.message);
    return new BadRequestException(fallback);
  }

  private async findWebsite(userId: string, websiteId: string, write: boolean): Promise<Website> {
    const website = await this.prisma.website.findFirst({
      where: { id: websiteId, workspace: { memberships: { some: { userId } } } },
    });
    if (!website) throw new NotFoundException("Website not found.");
    if (write) {
      const membership = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId: website.workspaceId, userId } },
        select: { role: true },
      });
      if (!membership || membership.role === "VIEWER") throw new ForbiddenException("You have read-only access to this website.");
    }
    return website;
  }

  private async findPage(websiteId: string, pageId: string) {
    const page = await this.prisma.websitePage.findFirst({ where: { id: pageId, websiteId } });
    if (!page) throw new NotFoundException("Website page not found.");
    return page;
  }

  private async resolveWorkspaceForCreate(userId: string, workspaceId?: string): Promise<string> {
    const membership = workspaceId
      ? await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { workspaceId: true, role: true } })
      : await this.prisma.workspaceMembership.findFirst({ where: { userId }, orderBy: { createdAt: "asc" }, select: { workspaceId: true, role: true } });
    if (!membership) throw new ForbiddenException("You must belong to a workspace before adding a website.");
    if (membership.role === "VIEWER") throw new ForbiddenException("Read-only workspace members cannot add websites.");
    return membership.workspaceId;
  }

  private validateTimezone(timezone: string): string {
    const value = timezone.trim();
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date(0));
    } catch {
      throw new BadRequestException("Select a valid IANA timezone.");
    }
    return value;
  }

  private domainInterval(value: number): number {
    if (!DOMAIN_INTERVALS.some((interval) => interval === value)) throw new BadRequestException("Choose a supported domain or certificate monitoring interval.");
    const minimum = this.minimumMonitoringIntervalMinutes();
    if (value < minimum) throw new BadRequestException(`Domain and certificate monitoring must run at least every ${minimum} minutes.`);
    return value;
  }

  private minimumMonitoringIntervalMinutes(): number {
    return this.config.get<number>("MIN_MONITORING_INTERVAL_MINUTES", 5);
  }

  private cleanUniqueStrings(values: string[]): string[] {
    return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  }

  private cleanReminderDays(values: number[]): number[] {
    const days = [...new Set(values.filter((value) => Number.isInteger(value) && value >= 1 && value <= 365))].sort((a, b) => b - a);
    if (!days.length || days.length > 12) throw new BadRequestException("Choose between one and twelve reminder milestones from 1 to 365 days.");
    return days;
  }

  private async prepareDomainReminderEvents(tx: DatabaseSession, websiteId: string, domain: string, expiresAt: Date, reminderDays: number[], now: Date): Promise<void> {
    const allowedMilestones = [...reminderDays.map((days) => `DAYS_${days}`), "EXPIRED"];
    await tx.domainReminderEvent.updateMany({
      where: { websiteId, domain, cancelledAt: null, OR: [{ expiresAt: { not: expiresAt } }, { milestone: { notIn: allowedMilestones } }] },
      data: { cancelledAt: now },
    });
    const candidates = reminderDays.map((days) => ({ milestone: `DAYS_${days}`, remindAt: new Date(expiresAt.getTime() - days * 24 * 60 * 60 * 1000) }));
    const future = candidates.filter(({ remindAt }) => remindAt > now);
    const due = candidates.filter(({ remindAt }) => remindAt <= now).sort((left, right) => Number(left.milestone.slice(5)) - Number(right.milestone.slice(5)))[0];
    const events = expiresAt <= now
      ? [{ websiteId, domain, expiresAt, milestone: "EXPIRED", remindAt: now }]
      : [...future, ...(due ? [{ ...due, remindAt: now }] : [])].map(({ milestone, remindAt }) => ({ websiteId, domain, expiresAt, milestone, remindAt }));
    if (expiresAt > now) events.push({ websiteId, domain, expiresAt, milestone: "EXPIRED", remindAt: expiresAt });
    for (const event of events) {
      await tx.domainReminderEvent.upsert({
        where: { websiteId_domain_expiresAt_milestone: { websiteId, domain, expiresAt, milestone: event.milestone } },
        create: event,
        update: { remindAt: event.remindAt, cancelledAt: null },
      });
    }
  }

  private serializeWebsite<T extends { storageQuotaBytes: bigint }>(website: T): Omit<T, "storageQuotaBytes"> & { storageQuotaBytes: string } {
    return { ...website, storageQuotaBytes: website.storageQuotaBytes.toString() };
  }

  private authorizationRecord(reference?: string): string {
    return reference?.trim() ? `${AUTHORIZATION_ACKNOWLEDGEMENT} Reference: ${reference.trim()}`.slice(0, 512) : AUTHORIZATION_ACKNOWLEDGEMENT;
  }

  private throwIfUniqueConflict(error: unknown, message: string): void {
    if (error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "P2002") {
      throw new ConflictException(message);
    }
  }
}

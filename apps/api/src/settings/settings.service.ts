import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AppearanceTheme, NotificationEventType, Prisma, PrismaService, UserRole } from "@sitesentinel/database";
import { SESSION_IDLE_LIFETIME_MS } from "../auth/auth.constants";
import { createOpaqueToken, hashOpaqueToken, hashPassword, isStrongPassword, normalizeEmail, passwordRequirementsMessage, verifyPassword } from "../auth/auth.security";
import { AuthRateLimitService } from "../auth/auth-rate-limit.service";
import type { AuthenticatedUser } from "../auth/auth.types";
import { MailService } from "../mail/mail.service";
import { ScreenshotStorageService } from "../storage/storage.service";
import type { ChangePasswordDto, DeleteAccountDto, UpdatePreferencesDto, UpdateProfileDto } from "./settings.dto";

const emailChangeLifetimeMs = 30 * 60 * 1000;
const allowedEvents = new Set<NotificationEventType>([
  NotificationEventType.WEBSITE_OFFLINE, NotificationEventType.WEBSITE_RECOVERED, NotificationEventType.VISUAL_CHANGE,
  NotificationEventType.KEYWORD_MISSING, NotificationEventType.DOMAIN_EXPIRING, NotificationEventType.DOMAIN_EXPIRED,
  NotificationEventType.SSL_EXPIRING, NotificationEventType.SSL_EXPIRED, NotificationEventType.SSL_INVALID,
  NotificationEventType.INCIDENT_RECOVERED,
]);

const defaultPreferences = {
  visualIntervalMinutes: 60,
  uptimeIntervalMinutes: 5,
  defaultViewportKeys: ["desktop-default"],
  visualAlertPercent: 0.5,
  monitoringTimezone: "UTC",
  screenshotFullPage: true,
  screenshotWaitUntil: "networkidle",
  screenshotTimeoutMs: 30000,
  defaultNotificationChannelIds: [] as string[],
  notificationEventPreferences: [...allowedEvents],
  notificationCooldownSeconds: 300,
  notifyRecovery: true,
  domainExpiryReminderDays: [60, 30, 14, 7, 1],
  certificateExpiryReminderDays: [60, 30, 14, 7, 1],
  theme: AppearanceTheme.SYSTEM,
  sidebarCollapsed: false,
};

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);
  private readonly sessionSecret: string;
  private readonly minimumMonitoringIntervalMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly screenshots: ScreenshotStorageService,
    private readonly rateLimit: AuthRateLimitService,
    config: ConfigService,
  ) {
    this.sessionSecret = config.getOrThrow<string>("SESSION_SECRET");
    this.minimumMonitoringIntervalMinutes = config.get<number>("MIN_MONITORING_INTERVAL_MINUTES", 5);
  }

  async get(user: AuthenticatedUser, sessionId: string) {
    const [account, settings, sessions, channels, websites] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { id: true, email: true, pendingEmail: true, displayName: true, role: true, createdAt: true, emailVerifiedAt: true, maxWebsites: true, maxPagesPerWebsite: true, maxActiveSchedules: true } }),
      this.prisma.userSettings.findUnique({ where: { userId: user.id }, include: { defaultNotificationChannels: { include: { notificationChannel: { select: { id: true } } } } } }),
      this.activeSessions(user.id, sessionId),
      this.prisma.notificationChannel.findMany({
        where: { workspace: { memberships: { some: { userId: user.id } } } },
        orderBy: [{ workspace: { name: "asc" } }, { name: "asc" }],
        select: { id: true, name: true, provider: true, enabled: true, workspace: { select: { id: true, name: true } } },
      }),
      this.prisma.website.findMany({ where: { createdById: user.id }, select: { id: true, storageQuotaBytes: true } }),
    ]);
    const websiteIds = websites.map(({ id }) => id);
    const usage = websiteIds.length ? await this.prisma.screenshot.aggregate({ where: { websiteId: { in: websiteIds }, storageDeletedAt: null }, _sum: { byteSize: true }, _count: { _all: true } }) : null;
    return {
      profile: {
        id: account.id,
        displayName: account.displayName,
        email: account.email,
        pendingEmail: account.pendingEmail,
        emailVerifiedAt: account.emailVerifiedAt?.toISOString() ?? null,
        createdAt: account.createdAt.toISOString(),
        role: account.role,
      },
      preferences: settings ? serializePreferences(settings) : defaultPreferences,
      sessions,
      notificationChannels: channels,
      account: {
        websiteCount: websites.length,
        limits: { maxWebsites: account.maxWebsites, maxPagesPerWebsite: account.maxPagesPerWebsite, maxActiveSchedules: account.maxActiveSchedules },
        storageUsedBytes: (usage?._sum.byteSize ?? 0n).toString(),
        storageQuotaBytes: websites.reduce((sum, website) => sum + website.storageQuotaBytes, 0n).toString(),
        screenshotCount: usage?._count._all ?? 0,
      },
    };
  }

  async preferences(user: AuthenticatedUser) {
    const row = await this.prisma.userSettings.findUnique({ where: { userId: user.id }, include: { defaultNotificationChannels: { select: { notificationChannelId: true } } } });
    return { preferences: row ? serializePreferences(row) : defaultPreferences };
  }

  async updateProfile(user: AuthenticatedUser, dto: UpdateProfileDto, requestIp: string) {
    if (dto.displayName === undefined && dto.email === undefined) throw new BadRequestException("Provide a profile field to update.");
    const existing = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { email: true, displayName: true, passwordHash: true } });
    if (dto.email !== undefined && dto.email !== existing.email) {
      await this.rateLimit.assertEmailChangeRequestAllowed(requestIp, dto.email);
      await this.assertCurrentPassword(existing.passwordHash, dto.currentPassword);
      const email = normalizeEmail(dto.email);
      const collision = await this.prisma.user.findFirst({ where: { OR: [{ email }, { pendingEmail: email }], id: { not: user.id } }, select: { id: true } });
      if (collision) throw new ConflictException("That email address is already in use or awaiting verification.");
      const token = createOpaqueToken();
      const tokenHash = hashOpaqueToken(token, this.sessionSecret);
      const expiresAt = new Date(Date.now() + emailChangeLifetimeMs);
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.user.update({ where: { id: user.id }, data: { pendingEmail: email, emailChangeTokenHash: tokenHash, emailChangeExpiresAt: expiresAt, ...(dto.displayName !== undefined ? { displayName: dto.displayName } : {}) } });
          await tx.auditLog.create({ data: { actorId: user.id, action: "AUTH_EMAIL_CHANGE_REQUESTED", targetType: "User", targetId: user.id } });
          if (dto.displayName !== undefined && dto.displayName !== existing.displayName) await tx.auditLog.create({ data: { actorId: user.id, action: "USER_PROFILE_UPDATED", targetType: "User", targetId: user.id, details: { changedFields: ["displayName"] } } });
        });
      } catch (error) {
        if (isUniqueError(error)) throw new ConflictException("That email address is already in use or awaiting verification.");
        throw error;
      }
      try {
        await this.mail.sendEmailChangeVerification(email, dto.displayName ?? existing.displayName, token);
      } catch (error) {
        await this.prisma.user.updateMany({ where: { id: user.id, emailChangeTokenHash: tokenHash }, data: { pendingEmail: null, emailChangeTokenHash: null, emailChangeExpiresAt: null } });
        this.logger.warn(JSON.stringify({ event: "email_change_delivery_failed", userId: user.id, error: error instanceof Error ? error.name : "unknown" }));
        throw new ServiceUnavailableException("The verification message could not be sent. Your current email address is unchanged; try again shortly.");
      }
      return { profile: { displayName: dto.displayName ?? existing.displayName, email: existing.email, pendingEmail: email }, verificationExpiresAt: expiresAt.toISOString(), message: "Check the new address to confirm the change." };
    }

    if (dto.displayName === undefined) return { profile: { displayName: existing.displayName, email: existing.email, pendingEmail: null }, message: "The email address is already current." };
    const changed = dto.displayName !== existing.displayName;
    if (changed) await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { displayName: dto.displayName } });
      await tx.auditLog.create({ data: { actorId: user.id, action: "USER_PROFILE_UPDATED", targetType: "User", targetId: user.id, details: { changedFields: ["displayName"] } } });
    });
    return { profile: { displayName: dto.displayName, email: existing.email, pendingEmail: null } };
  }

  async verifyEmailChange(token: string, requestIp: string) {
    const tokenHash = hashOpaqueToken(token, this.sessionSecret);
    await this.rateLimit.assertEmailChangeVerificationAllowed(requestIp, tokenHash);
    const now = new Date();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const account = await tx.user.findFirst({ where: { emailChangeTokenHash: tokenHash, emailChangeExpiresAt: { gt: now }, pendingEmail: { not: null }, disabledAt: null }, select: { id: true, pendingEmail: true } });
        if (!account?.pendingEmail) throw new BadRequestException("This email verification link is invalid or expired.");
        const updated = await tx.user.updateMany({ where: { id: account.id, emailChangeTokenHash: tokenHash, emailChangeExpiresAt: { gt: now }, disabledAt: null }, data: { email: account.pendingEmail, emailVerifiedAt: now, pendingEmail: null, emailChangeTokenHash: null, emailChangeExpiresAt: null } });
        if (updated.count !== 1) throw new BadRequestException("This email verification link is invalid or expired.");
        const revoked = await tx.session.updateMany({ where: { userId: account.id, revokedAt: null }, data: { revokedAt: now } });
        await tx.auditLog.create({ data: { actorId: account.id, action: "AUTH_EMAIL_CHANGED", targetType: "User", targetId: account.id, details: { revokedSessions: revoked.count } } });
        return { email: account.pendingEmail, verifiedAt: now.toISOString(), sessionsRevoked: revoked.count };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isUniqueError(error)) throw new ConflictException("That email address is already in use.");
      throw error;
    }
  }

  async changePassword(user: AuthenticatedUser, sessionId: string, dto: ChangePasswordDto) {
    if (dto.newPassword !== dto.confirmNewPassword) throw new BadRequestException("Passwords do not match.");
    if (!isStrongPassword(dto.newPassword)) throw new BadRequestException(passwordRequirementsMessage());
    const account = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    await this.assertCurrentPassword(account.passwordHash, dto.currentPassword);
    if (account.passwordHash && await verifyPassword(account.passwordHash, dto.newPassword)) throw new BadRequestException("Choose a password you have not used for this account.");
    const passwordHash = await hashPassword(dto.newPassword);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, passwordResetTokenHash: null, passwordResetExpiresAt: null } });
      await tx.session.updateMany({ where: { userId: user.id, id: { not: sessionId }, revokedAt: null }, data: { revokedAt: now } });
      await tx.auditLog.create({ data: { actorId: user.id, action: "AUTH_PASSWORD_CHANGED", targetType: "User", targetId: user.id } });
    });
    return { changedAt: now.toISOString(), otherSessionsRevoked: true };
  }

  async activeSessions(userId: string, currentSessionId: string) {
    const now = new Date();
    const rows = await this.prisma.session.findMany({ where: { userId, revokedAt: null, expiresAt: { gt: now }, lastSeenAt: { gte: new Date(now.getTime() - SESSION_IDLE_LIFETIME_MS) } }, orderBy: [{ lastSeenAt: "desc" }, { createdAt: "desc" }], select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, ipAddress: true, userAgent: true } });
    return rows.map((row) => ({ id: row.id, createdAt: row.createdAt.toISOString(), lastActivityAt: row.lastSeenAt?.toISOString() ?? null, expiresAt: row.expiresAt.toISOString(), ipAddress: row.ipAddress, userAgent: row.userAgent, current: row.id === currentSessionId }));
  }

  async revokeSession(user: AuthenticatedUser, sessionId: string, targetSessionId: string) {
    const now = new Date();
    const result = await this.prisma.session.updateMany({ where: { id: targetSessionId, userId: user.id, revokedAt: null }, data: { revokedAt: now } });
    if (result.count !== 1) throw new NotFoundException("Active session not found.");
    await this.prisma.auditLog.create({ data: { actorId: user.id, action: "AUTH_SESSION_REVOKED", targetType: "Session", targetId: targetSessionId, details: { currentSession: sessionId === targetSessionId } } });
    return { revoked: true, currentSession: sessionId === targetSessionId };
  }

  async updatePreferences(user: AuthenticatedUser, dto: UpdatePreferencesDto) {
    if (!Object.keys(dto).length) throw new BadRequestException("Provide at least one preference to update.");
    if (dto.visualIntervalMinutes !== undefined && dto.visualIntervalMinutes < this.minimumMonitoringIntervalMinutes) throw new BadRequestException(`The default visual interval must be at least ${this.minimumMonitoringIntervalMinutes} minutes.`);
    if (dto.uptimeIntervalMinutes !== undefined && dto.uptimeIntervalMinutes < this.minimumMonitoringIntervalMinutes) throw new BadRequestException(`The default uptime interval must be at least ${this.minimumMonitoringIntervalMinutes} minutes.`);
    if (dto.monitoringTimezone !== undefined) validateTimezone(dto.monitoringTimezone);
    if (dto.defaultViewportKeys !== undefined) {
      const viewports = await this.prisma.viewport.findMany({ where: { key: { in: dto.defaultViewportKeys }, isBuiltIn: true }, select: { key: true } });
      if (viewports.length !== new Set(dto.defaultViewportKeys).size) throw new BadRequestException("One or more default viewports are unavailable.");
    }
    if (dto.notificationEventPreferences !== undefined && dto.notificationEventPreferences.some((event) => !allowedEvents.has(event))) throw new BadRequestException("Test and unknown events cannot be selected as automatic notification preferences.");
    const channelIds = dto.defaultNotificationChannelIds;
    if (channelIds !== undefined && channelIds.length) {
      const rows = await this.prisma.notificationChannel.findMany({ where: { id: { in: channelIds }, workspace: { memberships: { some: { userId: user.id, role: { in: ["OWNER", "ADMIN", "MEMBER"] } } } } }, select: { id: true } });
      if (rows.length !== new Set(channelIds).size) throw new BadRequestException("Every default channel must be in a writable workspace you belong to.");
    }
    const scalarData = Object.fromEntries(Object.entries(dto).filter(([key, value]) => key !== "defaultNotificationChannelIds" && value !== undefined)) as Omit<UpdatePreferencesDto, "defaultNotificationChannelIds">;
    const data = scalarData as Prisma.UserSettingsUpdateInput;
    const channelRelation = channelIds === undefined ? {} : { defaultNotificationChannels: { deleteMany: {}, create: channelIds.map((notificationChannelId) => ({ notificationChannel: { connect: { id: notificationChannelId } } })) } };
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.userSettings.upsert({
        where: { userId: user.id },
        create: { userId: user.id, ...scalarData, ...(channelIds === undefined ? {} : { defaultNotificationChannels: { create: channelIds.map((notificationChannelId) => ({ notificationChannel: { connect: { id: notificationChannelId } } })) } }) },
        update: { ...data, ...channelRelation },
        include: { defaultNotificationChannels: { select: { notificationChannelId: true } } },
      });
      await tx.auditLog.create({ data: { actorId: user.id, action: "USER_PREFERENCES_UPDATED", targetType: "UserSettings", targetId: user.id, details: { changedFields: Object.keys(dto).filter((key) => key !== "defaultNotificationChannelIds"), defaultChannelCount: channelIds?.length } } });
      return updated;
    });
    return { preferences: serializePreferences(row) };
  }

  async deleteAccount(user: AuthenticatedUser, dto: DeleteAccountDto) {
    const account = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true, role: true, disabledAt: true } });
    await this.assertCurrentPassword(account.passwordHash, dto.currentPassword);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sitesentinel-final-admin-protection'))`;
        const current = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { role: true, disabledAt: true } });
        if (current.role === UserRole.ADMIN && current.disabledAt === null) {
          const otherActiveAdmins = await tx.user.count({ where: { role: UserRole.ADMIN, disabledAt: null, id: { not: user.id } } });
          if (otherActiveAdmins === 0) throw new ConflictException("The final active administrator account cannot be deleted.");
        }
        const owned = await tx.workspaceMembership.findMany({ where: { userId: user.id, role: "OWNER" }, include: { workspace: { include: { memberships: { select: { userId: true, role: true } }, websites: { select: { id: true } } } } } });
        for (const membership of owned) {
          const otherMembers = membership.workspace.memberships.filter((row) => row.userId !== user.id);
          if (otherMembers.length && !otherMembers.some((row) => row.role === "OWNER")) throw new ConflictException(`Transfer ownership of workspace “${membership.workspace.name}” before deleting this account.`);
        }
        const personalWebsiteIds = owned.filter((membership) => membership.workspace.memberships.length === 1).flatMap((membership) => membership.workspace.websites.map(({ id }) => id));
        if (personalWebsiteIds.length) {
          const activeReservation = await tx.storageReservation.findFirst({ where: { websiteId: { in: personalWebsiteIds }, status: "RESERVED", expiresAt: { gt: new Date() } }, select: { websiteId: true } });
          if (activeReservation) throw new ConflictException("An active screenshot upload must finish before this account can be deleted.");
        }
        for (const membership of owned) {
          const otherMembers = membership.workspace.memberships.filter((row) => row.userId !== user.id);
          if (!otherMembers.length) {
            for (const website of membership.workspace.websites) {
              await this.screenshots.lockWebsite(tx, website.id);
              await this.screenshots.deleteWebsiteObjects(tx, website.id);
            }
            await tx.workspace.delete({ where: { id: membership.workspaceId } });
          }
        }
        await tx.auditLog.create({ data: { action: "ACCOUNT_DELETED", targetType: "User", targetId: user.id, details: { deletedOwnedWorkspaceCount: owned.filter((row) => row.workspace.memberships.length === 1).length } } });
        await tx.user.delete({ where: { id: user.id } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5000, timeout: 120000 });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (isSerializationError(error)) throw new ConflictException("Account data changed while deletion was being processed. Review workspace ownership and try again.");
      throw error;
    }
    return { deleted: true };
  }

  private async assertCurrentPassword(passwordHash: string | null, currentPassword?: string): Promise<void> {
    if (!passwordHash) throw new ForbiddenException("This account has no password credential. Set a password through password recovery before making this change.");
    if (!currentPassword || !(await verifyPassword(passwordHash, currentPassword).catch(() => false))) throw new ForbiddenException("The current password is incorrect.");
  }
}

function serializePreferences(row: {
  visualIntervalMinutes: number; uptimeIntervalMinutes: number; defaultViewportKeys: string[]; visualAlertPercent: number; monitoringTimezone: string;
  screenshotFullPage: boolean; screenshotWaitUntil: string; screenshotTimeoutMs: number; notificationEventPreferences: NotificationEventType[];
  notificationCooldownSeconds: number; notifyRecovery: boolean; domainExpiryReminderDays: number[]; certificateExpiryReminderDays: number[];
  theme: AppearanceTheme; sidebarCollapsed: boolean; defaultNotificationChannels?: Array<{ notificationChannelId: string }>;
}) {
  return {
    visualIntervalMinutes: row.visualIntervalMinutes,
    uptimeIntervalMinutes: row.uptimeIntervalMinutes,
    defaultViewportKeys: row.defaultViewportKeys,
    visualAlertPercent: row.visualAlertPercent,
    monitoringTimezone: row.monitoringTimezone,
    screenshotFullPage: row.screenshotFullPage,
    screenshotWaitUntil: row.screenshotWaitUntil,
    screenshotTimeoutMs: row.screenshotTimeoutMs,
    defaultNotificationChannelIds: row.defaultNotificationChannels?.map(({ notificationChannelId }) => notificationChannelId) ?? [],
    notificationEventPreferences: row.notificationEventPreferences.filter((event) => allowedEvents.has(event)),
    notificationCooldownSeconds: row.notificationCooldownSeconds,
    notifyRecovery: row.notifyRecovery,
    domainExpiryReminderDays: row.domainExpiryReminderDays,
    certificateExpiryReminderDays: row.certificateExpiryReminderDays,
    theme: row.theme,
    sidebarCollapsed: row.sidebarCollapsed,
  };
}

function validateTimezone(timezone: string): void {
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(); }
  catch { throw new BadRequestException("Enter a valid IANA timezone."); }
}

function isUniqueError(error: unknown): boolean { return typeof error === "object" && error !== null && "code" in error && error.code === "P2002"; }
function isSerializationError(error: unknown): boolean { return typeof error === "object" && error !== null && "code" in error && error.code === "P2034"; }

import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DeliveryStatus, NotificationEventType, NotificationProvider, Prisma, PrismaService, UserRole } from "@sitesentinel/database";
import { decryptNotificationConfig, encryptNotificationConfig, isPublicIpAddress, parseNotificationEncryptionKey } from "@sitesentinel/monitoring";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { AuthenticatedUser } from "../auth/auth.types";
import { CreateNotificationChannelDto, NotificationDeliveryQueryDto, UpdateNotificationChannelDto } from "./notifications.dto";
import { NotificationsQueueService } from "./notifications-queue.service";
import { ManualCheckRateLimitService } from "../security/resource-limits.service";

const channelInclude = {
  workspace: { select: { id: true, name: true } },
  websites: { include: { website: { select: { id: true, name: true, rootUrl: true } } }, orderBy: { website: { name: "asc" as const } } },
} satisfies Prisma.NotificationChannelInclude;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly webOrigin: string;

  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly queue: NotificationsQueueService, private readonly manualRateLimit: ManualCheckRateLimitService) {
    this.webOrigin = new URL(config.getOrThrow<string>("WEB_ORIGIN")).origin;
  }

  async settings(user: AuthenticatedUser) {
    const [workspaceRows, channelRows] = await Promise.all([
      this.prisma.workspaceMembership.findMany({
        where: { userId: user.id },
        orderBy: { workspace: { name: "asc" } },
        include: { workspace: { select: { id: true, name: true, websites: { select: { id: true, name: true, rootUrl: true }, orderBy: { name: "asc" } } } } },
      }),
      this.prisma.notificationChannel.findMany({
        where: { workspace: { memberships: { some: { userId: user.id } } } },
        orderBy: [{ workspace: { name: "asc" } }, { name: "asc" }],
        include: channelInclude,
      }),
    ]);
    return {
      workspaces: workspaceRows.map(({ workspace, role }) => ({ ...workspace, role })),
      channels: channelRows.map((channel) => this.serializeChannel(channel)),
    };
  }

  async create(user: AuthenticatedUser, dto: CreateNotificationChannelDto) {
    await this.assertCanWrite(user.id, dto.workspaceId);
    const name = cleanRequired(dto.name, 160, "Channel name");
    await this.assertUniqueName(dto.workspaceId, name);
    await this.assertWebsites(dto.workspaceId, dto.websiteIds);
    const config = normalizeProviderConfig(dto.provider, dto.config, true, this.config.get<string>("NODE_ENV") !== "production");
    const key = this.encryptionKey();
    const id = randomUUID();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.notificationChannel.create({
        data: {
          id,
          workspaceId: dto.workspaceId,
          createdById: user.id,
          name,
          provider: dto.provider,
          enabled: true,
          configCiphertext: encryptNotificationConfig(config, key, channelContext(dto.workspaceId, id)),
          eventPreferences: validateEventTypes(dto.eventTypes),
          cooldownSeconds: dto.cooldownSeconds ?? 300,
          websites: { create: dto.websiteIds.map((websiteId) => ({ website: { connect: { id: websiteId } } })) },
        },
        include: channelInclude,
      });
      await tx.auditLog.create({ data: { workspaceId: dto.workspaceId, actorId: user.id, action: "NOTIFICATION_CHANNEL_CREATED", targetType: "NotificationChannel", targetId: id, details: { provider: dto.provider, websiteCount: dto.websiteIds.length, eventTypes: validateEventTypes(dto.eventTypes) } } });
      return created;
    });
    return { channel: this.serializeChannel(row) };
  }

  async update(user: AuthenticatedUser, channelId: string, dto: UpdateNotificationChannelDto) {
    const current = await this.findChannel(user.id, channelId);
    await this.assertCanWrite(user.id, current.workspaceId);
    if (dto.name !== undefined) await this.assertUniqueName(current.workspaceId, cleanRequired(dto.name, 160, "Channel name"), channelId);
    if (dto.websiteIds !== undefined) await this.assertWebsites(current.workspaceId, dto.websiteIds);

    let configCiphertext: string | undefined;
    if (dto.config !== undefined) {
      const currentConfig = decryptNotificationConfig(current.configCiphertext, this.encryptionKey(), channelContext(current.workspaceId, current.id));
      const merged = mergeConfig(currentConfig, dto.config);
      const normalized = normalizeProviderConfig(current.provider, merged, true, this.config.get<string>("NODE_ENV") !== "production");
      configCiphertext = encryptNotificationConfig(normalized, this.encryptionKey(), channelContext(current.workspaceId, current.id));
    }

    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.websiteIds !== undefined) {
        await tx.notificationChannelWebsite.deleteMany({ where: { notificationChannelId: current.id, ...(dto.websiteIds.length ? { websiteId: { notIn: dto.websiteIds } } : {}) } });
        if (dto.websiteIds.length) await tx.notificationChannelWebsite.createMany({ data: dto.websiteIds.map((websiteId) => ({ notificationChannelId: current.id, websiteId })), skipDuplicates: true });
      }
      const updated = await tx.notificationChannel.update({
        where: { id: current.id },
        data: {
          ...(dto.name !== undefined ? { name: cleanRequired(dto.name, 160, "Channel name") } : {}),
          ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
          ...(dto.eventTypes !== undefined ? { eventPreferences: validateEventTypes(dto.eventTypes) } : {}),
          ...(dto.cooldownSeconds !== undefined ? { cooldownSeconds: dto.cooldownSeconds } : {}),
          ...(configCiphertext ? { configCiphertext } : {}),
        },
        include: channelInclude,
      });
      await tx.auditLog.create({ data: { workspaceId: current.workspaceId, actorId: user.id, action: "NOTIFICATION_CHANNEL_UPDATED", targetType: "NotificationChannel", targetId: current.id, details: { changedFields: Object.keys(dto).filter((key) => key !== "config"), credentialsChanged: dto.config !== undefined } } });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { channel: this.serializeChannel(row) };
  }

  async remove(user: AuthenticatedUser, channelId: string): Promise<{ deleted: true }> {
    const channel = await this.findChannel(user.id, channelId);
    await this.assertCanWrite(user.id, channel.workspaceId);
    await this.prisma.$transaction(async (tx) => {
      await tx.notificationDelivery.updateMany({
        where: { notificationChannelId: channel.id, status: { in: [DeliveryStatus.PENDING, DeliveryStatus.RETRYING] } },
        data: { status: DeliveryStatus.SKIPPED, errorCode: "CHANNEL_REMOVED", nextAttemptAt: null },
      });
      await tx.auditLog.create({ data: { workspaceId: channel.workspaceId, actorId: user.id, action: "NOTIFICATION_CHANNEL_REMOVED", targetType: "NotificationChannel", targetId: channel.id, details: { provider: channel.provider, name: channel.name } } });
      await tx.notificationChannel.delete({ where: { id: channel.id } });
    });
    return { deleted: true };
  }

  async test(user: AuthenticatedUser, channelId: string) {
    const channel = await this.findChannel(user.id, channelId);
    await this.assertCanWrite(user.id, channel.workspaceId);
    await this.manualRateLimit.assertAllowed(user.id, "notification-test");
    const now = new Date();
    const message = {
      eventType: NotificationEventType.TEST,
      title: "SiteSentinel test notification",
      summary: `This is a test notification for the “${channel.name}” channel.`,
      websiteName: "SiteSentinel",
      websiteId: null,
      affectedUrl: null,
      incidentType: null,
      severity: "INFO",
      detectedAt: now.toISOString(),
      dashboardUrl: `${this.webOrigin}/notifications`,
      values: { requestedBy: user.displayName },
    } satisfies Prisma.InputJsonObject;
    const delivery = await this.prisma.notificationDelivery.create({ data: {
      workspaceId: channel.workspaceId,
      notificationChannelId: channel.id,
      eventType: NotificationEventType.TEST,
      dedupeKey: `test:${channel.id}:${randomUUID()}`,
      payload: message,
      status: DeliveryStatus.PENDING,
    }, select: { id: true, manualRetryCount: true } });
    await this.enqueue(delivery.id, delivery.manualRetryCount);
    await this.prisma.auditLog.create({ data: { workspaceId: channel.workspaceId, actorId: user.id, action: "NOTIFICATION_TEST_REQUESTED", targetType: "NotificationChannel", targetId: channel.id, details: { deliveryId: delivery.id, provider: channel.provider } } });
    return { deliveryId: delivery.id, status: DeliveryStatus.PENDING };
  }

  async deliveries(user: AuthenticatedUser, query: NotificationDeliveryQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.NotificationDeliveryWhereInput = {
      workspace: { memberships: { some: { userId: user.id } } },
      ...(query.status ? { status: query.status } : {}),
      ...(query.websiteId ? { websiteId: query.websiteId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.notificationDelivery.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          notificationChannel: { select: { id: true, name: true, provider: true } },
          website: { select: { id: true, name: true } },
          incident: { select: { type: true, title: true } },
          attempts: { orderBy: [{ startedAt: "desc" }, { id: "desc" }], take: 1 },
        },
      }),
      this.prisma.notificationDelivery.count({ where }),
    ]);
    return {
      deliveries: rows.map((row) => ({
        id: row.id,
        status: row.status,
        eventType: row.eventType,
        attemptCount: row.attemptCount,
        errorCode: row.errorCode,
        responseCode: row.responseCode,
        createdAt: row.createdAt.toISOString(),
        sentAt: row.sentAt?.toISOString() ?? null,
        nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
        channel: row.notificationChannel,
        website: row.website,
        incident: row.incident,
        lastAttempt: row.attempts[0] ? {
          status: row.attempts[0].status,
          errorClass: row.attempts[0].errorClass,
          errorCode: row.attempts[0].errorCode,
          responseCode: row.attempts[0].responseCode,
          startedAt: row.attempts[0].startedAt.toISOString(),
          finishedAt: row.attempts[0].finishedAt?.toISOString() ?? null,
          durationMs: row.attempts[0].durationMs,
        } : null,
      })),
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
    };
  }

  async retry(user: AuthenticatedUser, deliveryId: string) {
    const delivery = await this.prisma.notificationDelivery.findFirst({
      where: { id: deliveryId, workspace: { memberships: { some: { userId: user.id } } } },
      include: { notificationChannel: { select: { id: true, workspaceId: true, enabled: true, provider: true, configCiphertext: true } } },
    });
    if (!delivery) throw new NotFoundException("Notification delivery not found.");
    await this.assertCanWrite(user.id, delivery.workspaceId);
    return this.retryFailedDelivery(user, delivery);
  }

  async retryAsAdmin(user: AuthenticatedUser, deliveryId: string) {
    if (user.role !== UserRole.ADMIN) throw new ForbiddenException("Administrator access is required to retry notification deliveries across workspaces.");
    const delivery = await this.prisma.notificationDelivery.findUnique({
      where: { id: deliveryId },
      include: { notificationChannel: { select: { id: true, workspaceId: true, enabled: true, provider: true, configCiphertext: true } } },
    });
    if (!delivery) throw new NotFoundException("Notification delivery not found.");
    return this.retryFailedDelivery(user, delivery);
  }

  private async retryFailedDelivery(user: AuthenticatedUser, delivery: Prisma.NotificationDeliveryGetPayload<{ include: { notificationChannel: { select: { id: true; workspaceId: true; enabled: true; provider: true; configCiphertext: true } } } }>) {
    if (delivery.status !== DeliveryStatus.FAILED) throw new ConflictException("Only a failed notification can be retried.");
    if (!delivery.notificationChannel || !delivery.notificationChannel.enabled) throw new ConflictException("Enable the notification channel before retrying this delivery.");
    try {
      normalizeProviderConfig(delivery.notificationChannel.provider, decryptNotificationConfig(delivery.notificationChannel.configCiphertext, this.encryptionKey(), channelContext(delivery.notificationChannel.workspaceId, delivery.notificationChannel.id)), true, this.config.get<string>("NODE_ENV") !== "production");
    } catch {
      throw new ConflictException("Update the channel configuration before retrying this delivery.");
    }
    const updated = await this.prisma.notificationDelivery.updateMany({
      where: { id: delivery.id, status: DeliveryStatus.FAILED },
      data: { status: DeliveryStatus.PENDING, errorCode: null, responseCode: null, nextAttemptAt: null, manualRetryCount: { increment: 1 } },
    });
    if (updated.count !== 1) throw new ConflictException("This delivery was already retried by another request.");
    const latest = await this.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: delivery.id }, select: { manualRetryCount: true } });
    await this.enqueue(delivery.id, latest.manualRetryCount);
    await this.prisma.auditLog.create({ data: { workspaceId: delivery.workspaceId, actorId: user.id, action: "NOTIFICATION_DELIVERY_RETRIED", targetType: "NotificationDelivery", targetId: delivery.id, details: { channelId: delivery.notificationChannel.id, retryGeneration: latest.manualRetryCount } } });
    return { deliveryId: delivery.id, status: DeliveryStatus.PENDING, retryGeneration: latest.manualRetryCount };
  }

  private async findChannel(userId: string, channelId: string) {
    const channel = await this.prisma.notificationChannel.findFirst({
      where: { id: channelId, workspace: { memberships: { some: { userId } } } },
      select: { id: true, workspaceId: true, provider: true, name: true, enabled: true, configCiphertext: true },
    });
    if (!channel) throw new NotFoundException("Notification channel not found.");
    return channel;
  }

  private async assertCanWrite(userId: string, workspaceId: string): Promise<void> {
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { role: true } });
    if (!membership) throw new NotFoundException("Workspace not found.");
    if (membership.role === "VIEWER") throw new ForbiddenException("Read-only workspace members cannot manage notification channels.");
  }

  private async assertUniqueName(workspaceId: string, name: string, excludedChannelId?: string): Promise<void> {
    const existing = await this.prisma.notificationChannel.findFirst({ where: { workspaceId, name, ...(excludedChannelId ? { id: { not: excludedChannelId } } : {}) }, select: { id: true } });
    if (existing) throw new ConflictException("A channel with this name already exists in the workspace.");
  }

  private async assertWebsites(workspaceId: string, websiteIds: string[]): Promise<void> {
    if (new Set(websiteIds).size !== websiteIds.length) throw new BadRequestException("Website assignments must be unique.");
    if (!websiteIds.length) return;
    const rows = await this.prisma.website.findMany({ where: { workspaceId, id: { in: websiteIds } }, select: { id: true } });
    if (rows.length !== websiteIds.length) throw new BadRequestException("Every selected website must belong to this workspace.");
  }

  private encryptionKey(): Buffer {
    try { return parseNotificationEncryptionKey(this.config.get<string>("NOTIFICATION_ENCRYPTION_KEY")); }
    catch { throw new ServiceUnavailableException("Notification encryption is not configured. Set a 32-byte NOTIFICATION_ENCRYPTION_KEY for the API and worker."); }
  }

  private async enqueue(deliveryId: string, retryGeneration: number): Promise<void> {
    try { await this.queue.enqueueDelivery(deliveryId, retryGeneration); }
    catch (error) {
      this.logger.warn(JSON.stringify({ event: "notification_delivery_enqueue_failed", deliveryId, error: error instanceof Error ? error.name : "unknown" }));
      throw new ServiceUnavailableException("The notification queue is unavailable. The request is stored and will be picked up by the delivery sweep.");
    }
  }

  private serializeChannel(channel: Prisma.NotificationChannelGetPayload<{ include: typeof channelInclude }>) {
    let configSummary: Record<string, unknown> = { configured: true };
    let configurationUnavailable = false;
    try {
      const config = decryptNotificationConfig(channel.configCiphertext, this.encryptionKey(), channelContext(channel.workspaceId, channel.id));
      configSummary = channelConfigSummary(channel.provider, config);
    } catch { configurationUnavailable = true; }
    return {
      id: channel.id,
      workspaceId: channel.workspaceId,
      workspaceName: channel.workspace.name,
      name: channel.name,
      provider: channel.provider,
      enabled: channel.enabled,
      eventTypes: channel.eventPreferences.filter((event): event is Exclude<NotificationEventType, "TEST" | "UNKNOWN"> => event !== NotificationEventType.TEST && event !== NotificationEventType.UNKNOWN),
      cooldownSeconds: channel.cooldownSeconds,
      websites: channel.websites.map(({ website }) => website),
      configSummary,
      configurationUnavailable,
      createdAt: channel.createdAt.toISOString(),
      updatedAt: channel.updatedAt.toISOString(),
    };
  }
}

function channelContext(workspaceId: string, channelId: string): string { return `sitesentinel-notification-channel:${workspaceId}:${channelId}`; }

function cleanRequired(value: string, maxLength: number, label: string): string {
  const clean = value.trim();
  if (!clean || clean.length > maxLength) throw new BadRequestException(`${label} is required and must be at most ${maxLength} characters.`);
  return clean;
}

function validateEventTypes(values: NotificationEventType[]): Exclude<NotificationEventType, "TEST" | "UNKNOWN">[] {
  const allowed = new Set<Exclude<NotificationEventType, "TEST" | "UNKNOWN">>([
    NotificationEventType.WEBSITE_OFFLINE, NotificationEventType.WEBSITE_RECOVERED, NotificationEventType.VISUAL_CHANGE,
    NotificationEventType.KEYWORD_MISSING, NotificationEventType.DOMAIN_EXPIRING, NotificationEventType.DOMAIN_EXPIRED,
    NotificationEventType.SSL_EXPIRING, NotificationEventType.SSL_EXPIRED, NotificationEventType.SSL_INVALID,
    NotificationEventType.INCIDENT_RECOVERED,
  ]);
  const unique = [...new Set(values)];
  if (!unique.length || unique.some((value) => !allowed.has(value as Exclude<NotificationEventType, "TEST" | "UNKNOWN">))) throw new BadRequestException("Select at least one supported automatic notification event.");
  return unique as Exclude<NotificationEventType, "TEST" | "UNKNOWN">[];
}

function mergeConfig(current: Record<string, unknown>, update: Record<string, unknown>): Record<string, unknown> {
  const result = { ...current };
  for (const [key, value] of Object.entries(update)) {
    if (typeof value === "string" && !value.trim()) continue;
    result[key] = value;
  }
  return result;
}

function normalizeProviderConfig(provider: NotificationProvider, input: Record<string, unknown>, requireComplete: boolean, allowLocalSmtp: boolean): Record<string, unknown> {
  if (provider === NotificationProvider.EMAIL) {
    const host = optionalText(input.host, "SMTP host", 253);
    const portValue = input.port;
    const port = typeof portValue === "number" ? portValue : Number(portValue);
    const secure = typeof input.secure === "boolean" ? input.secure : port === 465;
    const username = optionalText(input.username, "SMTP username", 320);
    const password = optionalText(input.password, "SMTP password", 2048);
    const fromEmail = optionalText(input.fromEmail, "From email", 320);
    const toEmail = optionalText(input.toEmail, "Recipient email", 1000);
    if (requireComplete && (!host || !Number.isInteger(port) || ![25, 465, 587, ...(allowLocalSmtp ? [1025] : [])].includes(port) || !fromEmail || !toEmail)) throw new BadRequestException(allowLocalSmtp ? "Email channels require host, an SMTP port (25, 465 or 587; 1025 is allowed for local Mailpit), fromEmail and toEmail." : "Email channels require host, an SMTP port (25, 465 or 587), fromEmail and toEmail.");
    if (username && !password || password && !username) throw new BadRequestException("SMTP username and password must be configured together.");
    if (fromEmail && !isEmail(fromEmail)) throw new BadRequestException("From email must be a valid email address.");
    if (toEmail && toEmail.split(",").some((email) => !isEmail(email.trim()))) throw new BadRequestException("Every recipient must be a valid email address.");
    if (host && /[\s/@]/.test(host)) throw new BadRequestException("SMTP host must be a hostname without credentials or a URL.");
    return { host: host ?? "", port: Number.isInteger(port) ? port : 587, secure, username: username ?? "", password: password ?? "", fromEmail: fromEmail ?? "", toEmail: toEmail ?? "" };
  }

  if (provider === NotificationProvider.SLACK || provider === NotificationProvider.DISCORD || provider === NotificationProvider.WEBHOOK) {
    const webhookUrl = optionalText(input.webhookUrl, "Webhook URL", 4096);
    if (requireComplete && !webhookUrl) throw new BadRequestException("A webhook URL is required.");
    if (webhookUrl) validateWebhookUrl(provider, webhookUrl);
    const headers = provider === NotificationProvider.WEBHOOK ? validateHeaders(input.headers) : {};
    return { webhookUrl: webhookUrl ?? "", headers };
  }
  throw new BadRequestException("This notification provider is not supported.");
}

function validateWebhookUrl(provider: NotificationProvider, value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new BadRequestException("Webhook URL must be valid."); }
  if ((url.protocol !== "https:" && !(provider === NotificationProvider.WEBHOOK && url.protocol === "http:")) || url.username || url.password || url.hash) {
    throw new BadRequestException("Webhook URL must use HTTPS (HTTP is accepted only for generic webhooks) and must not include credentials or fragments.");
  }
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if ((provider !== NotificationProvider.WEBHOOK && port !== 443) || (provider === NotificationProvider.WEBHOOK && port !== 80 && port !== 443)) {
    throw new BadRequestException("Notification webhook URLs must use the standard HTTPS port; generic HTTP webhooks may use port 80.");
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal") || isIP(hostname) && !isPublicLiteral(hostname)) {
    throw new BadRequestException("Webhook URLs must point to a public network destination.");
  }
  if (provider === NotificationProvider.SLACK && (hostname !== "hooks.slack.com" || !url.pathname.startsWith("/services/"))) throw new BadRequestException("Slack channels require a Slack incoming webhook URL.");
  if (provider === NotificationProvider.DISCORD && (!new Set(["discord.com", "discordapp.com"]).has(hostname) || !/^\/api\/webhooks\/[^/]+\/[^/]+/.test(url.pathname))) throw new BadRequestException("Discord channels require a Discord webhook URL.");
  return url;
}

function validateHeaders(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("Webhook headers must be an object.");
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 10) throw new BadRequestException("A webhook can have at most ten custom headers.");
  const headers: Record<string, string> = {};
  for (const [name, raw] of entries) {
    if (!/^[!#$%&'*+.^_`|~\da-z-]{1,64}$/i.test(name) || ["host", "content-length", "connection", "transfer-encoding"].includes(name.toLowerCase()) || typeof raw !== "string" || raw.length > 2048 || /[\r\n]/.test(raw)) {
      throw new BadRequestException("Webhook header names or values are invalid.");
    }
    headers[name] = raw;
  }
  return headers;
}

function channelConfigSummary(provider: NotificationProvider, config: Record<string, unknown>): Record<string, unknown> {
  if (provider === NotificationProvider.EMAIL) return {
    host: config.host,
    port: config.port,
    secure: config.secure,
    fromEmail: config.fromEmail,
    toEmail: config.toEmail,
    usernameConfigured: Boolean(config.username),
    passwordConfigured: Boolean(config.password),
  };
  return { endpointConfigured: Boolean(config.webhookUrl), customHeaderCount: Object.keys((config.headers as Record<string, unknown> | undefined) ?? {}).length };
}

function optionalText(value: unknown, label: string, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new BadRequestException(`${label} must be a string.`);
  const clean = value.trim();
  if (clean.length > maxLength) throw new BadRequestException(`${label} is too long.`);
  return clean || undefined;
}

function isEmail(value: string): boolean { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }

function isPublicLiteral(hostname: string): boolean {
  return isPublicIpAddress(hostname);
}

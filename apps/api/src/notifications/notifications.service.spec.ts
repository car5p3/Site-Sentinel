import type { ConfigService } from "@nestjs/config";
import { DeliveryStatus, NotificationEventType, NotificationProvider } from "@sitesentinel/database";
import type { PrismaService } from "@sitesentinel/database";
import { encryptNotificationConfig } from "@sitesentinel/monitoring";
import type { AuthenticatedUser } from "../auth/auth.types";
import { NotificationsService } from "./notifications.service";

const user: AuthenticatedUser = { id: "user-1", email: "owner@example.com", displayName: "Workspace Owner", role: "USER", createdAt: new Date().toISOString() };
const key = Buffer.alloc(32, 9);

describe("NotificationsService", () => {
  it("returns only masked provider configuration for workspace-owned channels", async () => {
    const channel = channelRow();
    const prisma: any = {
      workspaceMembership: { findMany: jest.fn().mockResolvedValue([{ role: "OWNER", workspace: { id: "workspace-1", name: "Production", websites: [{ id: "website-1", name: "Store", rootUrl: "https://store.example.com" }] } }]) },
      notificationChannel: { findMany: jest.fn().mockResolvedValue([channel]) },
    };
    const service = new NotificationsService(prisma as PrismaService, config(), { enqueueDelivery: jest.fn() } as any, { assertAllowed: jest.fn() } as any);
    const result = await service.settings(user);
    expect(result.channels[0]).toMatchObject({ provider: "WEBHOOK", websites: [{ id: "website-1" }], configSummary: { endpointConfigured: true, customHeaderCount: 1 } });
    expect(JSON.stringify(result)).not.toContain("secret-token");
    expect(JSON.stringify(result)).not.toContain("hooks.example.com/secret-token");
  });

  it("queues a test only after the user explicitly requests it and records an audit event", async () => {
    const queue = { enqueueDelivery: jest.fn().mockResolvedValue(undefined) };
    const created: any[] = [];
    const audit: any[] = [];
    const prisma: any = {
      notificationChannel: { findFirst: jest.fn().mockResolvedValue({ id: "channel-1", workspaceId: "workspace-1", provider: NotificationProvider.WEBHOOK, name: "Ops", enabled: false, configCiphertext: channelCiphertext() }) },
      workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
      notificationDelivery: { create: jest.fn(async ({ data }: any) => { created.push(data); return { id: "delivery-1", manualRetryCount: 0 }; }) },
      auditLog: { create: jest.fn(async ({ data }: any) => { audit.push(data); return {}; }) },
    };
    const service = new NotificationsService(prisma as PrismaService, config(), queue as any, { assertAllowed: jest.fn() } as any);
    const result = await service.test(user, "channel-1");
    expect(result).toEqual({ deliveryId: "delivery-1", status: DeliveryStatus.PENDING });
    expect(created[0].eventType).toBe(NotificationEventType.TEST);
    expect(queue.enqueueDelivery).toHaveBeenCalledWith("delivery-1", 0);
    expect(audit[0].action).toBe("NOTIFICATION_TEST_REQUESTED");
  });

  it("does not find a channel outside the signed-in user's workspaces", async () => {
    const prisma: any = { notificationChannel: { findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new NotificationsService(prisma as PrismaService, config(), { enqueueDelivery: jest.fn() } as any, { assertAllowed: jest.fn() } as any);
    await expect(service.remove(user, "other-workspace-channel")).rejects.toMatchObject({ status: 404 });
    expect(prisma.notificationChannel.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "other-workspace-channel", workspace: { memberships: { some: { userId: user.id } } } } }));
  });

  it("marks queued channel deliveries skipped before preserving history on channel removal", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    const deleteChannel = jest.fn().mockResolvedValue({});
    const tx = { notificationDelivery: { updateMany }, notificationChannel: { delete: deleteChannel }, auditLog: { create: jest.fn().mockResolvedValue({}) } };
    const prisma: any = {
      notificationChannel: { findFirst: jest.fn().mockResolvedValue({ id: "channel-1", workspaceId: "workspace-1" }) },
      workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
      $transaction: jest.fn(async (callback: (transaction: any) => Promise<unknown>) => callback(tx)),
    };
    const service = new NotificationsService(prisma as PrismaService, config(), { enqueueDelivery: jest.fn() } as any, { assertAllowed: jest.fn() } as any);
    await expect(service.remove(user, "channel-1")).resolves.toEqual({ deleted: true });
    expect(updateMany).toHaveBeenCalledWith({ where: { notificationChannelId: "channel-1", status: { in: [DeliveryStatus.PENDING, DeliveryStatus.RETRYING] } }, data: { status: DeliveryStatus.SKIPPED, errorCode: "CHANNEL_REMOVED", nextAttemptAt: null } });
    expect(deleteChannel).toHaveBeenCalledWith({ where: { id: "channel-1" } });
  });

  it("queues a manual retry only for an authorized failed delivery and advances its retry generation", async () => {
    const queue = { enqueueDelivery: jest.fn().mockResolvedValue(undefined) };
    const prisma: any = {
      notificationDelivery: {
        findFirst: jest.fn().mockResolvedValue({ id: "delivery-failed", workspaceId: "workspace-1", status: DeliveryStatus.FAILED, notificationChannel: { id: "channel-1", workspaceId: "workspace-1", enabled: true, provider: NotificationProvider.WEBHOOK, configCiphertext: channelCiphertext() } }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ manualRetryCount: 1 }),
      },
      workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const service = new NotificationsService(prisma as PrismaService, config(), queue as any, { assertAllowed: jest.fn() } as any);
    await expect(service.retry(user, "delivery-failed")).resolves.toMatchObject({ deliveryId: "delivery-failed", status: DeliveryStatus.PENDING, retryGeneration: 1 });
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "delivery-failed", status: DeliveryStatus.FAILED }, data: expect.objectContaining({ manualRetryCount: { increment: 1 } }) }));
    expect(queue.enqueueDelivery).toHaveBeenCalledWith("delivery-failed", 1);
  });

  it("rejects provider ports that the worker will not deliver to", async () => {
    const create = jest.fn();
    const prisma: any = {
      workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ role: "OWNER" }) },
      notificationChannel: { findFirst: jest.fn().mockResolvedValue(null), create },
      website: { findMany: jest.fn().mockResolvedValue([{ id: "website-1" }]) },
    };
    const service = new NotificationsService(prisma as PrismaService, config(), { enqueueDelivery: jest.fn() } as any, { assertAllowed: jest.fn() } as any);
    const common = { workspaceId: "workspace-1", name: "Ops", eventTypes: [NotificationEventType.WEBSITE_OFFLINE], websiteIds: ["website-1"] };
    await expect(service.create(user, { ...common, provider: NotificationProvider.EMAIL, config: { host: "smtp.example.com", port: 2525, fromEmail: "from@example.com", toEmail: "to@example.com" } })).rejects.toMatchObject({ status: 400 });
    await expect(service.create(user, { ...common, provider: NotificationProvider.WEBHOOK, config: { webhookUrl: "https://hooks.example.com:8443/notify" } })).rejects.toMatchObject({ status: 400 });
    expect(create).not.toHaveBeenCalled();
  });
});

function config() {
  return { get: jest.fn((name: string) => name === "NOTIFICATION_ENCRYPTION_KEY" ? key.toString("hex") : undefined), getOrThrow: jest.fn((name: string) => name === "WEB_ORIGIN" ? "https://dashboard.example.com" : "redis://127.0.0.1:6379") } as unknown as ConfigService;
}

function channelCiphertext(): string { return encryptNotificationConfig({ webhookUrl: "https://hooks.example.com/secret-token", headers: { Authorization: "Bearer private-token" } }, key, "sitesentinel-notification-channel:workspace-1:channel-1"); }

function channelRow() {
  return { id: "channel-1", workspaceId: "workspace-1", createdById: user.id, name: "Ops webhook", provider: NotificationProvider.WEBHOOK, enabled: true, configCiphertext: channelCiphertext(), eventPreferences: [NotificationEventType.WEBSITE_OFFLINE], cooldownSeconds: 300, createdAt: new Date(), updatedAt: new Date(), workspace: { id: "workspace-1", name: "Production" }, websites: [{ website: { id: "website-1", name: "Store", rootUrl: "https://store.example.com" } }] };
}


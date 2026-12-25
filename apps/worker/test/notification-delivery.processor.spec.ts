import type { ConfigService } from "@nestjs/config";
import { DeliveryStatus, PrismaService } from "@sitesentinel/database";
import { encryptNotificationConfig } from "@sitesentinel/monitoring";
import type { Job } from "bullmq";
import { NotificationDeliveryProcessor } from "../src/notifications/notification-delivery.processor";
import { NotificationProviderRegistry, ProviderDeliveryError } from "../src/notifications/notification-provider";

const key = Buffer.alloc(32, 7);
const payload = { eventType: "WEBSITE_OFFLINE", title: "Site offline", summary: "No response", websiteName: "Authorized", websiteId: "website-id", affectedUrl: "https://example.com/", incidentType: "WEBSITE_DOWN", severity: "CRITICAL", detectedAt: new Date().toISOString(), dashboardUrl: "https://dashboard.example.com/incidents/i1", values: {} };

describe("NotificationDeliveryProcessor", () => {
  it("stores a temporary failure, keeps it retryable, and does not expose provider details", async () => {
    const harness = createHarness();
    const provider = { provider: "WEBHOOK" as const, send: jest.fn().mockRejectedValue(new ProviderDeliveryError("TEMPORARY", "WEBHOOK_HTTP_503", 503)) };
    const processor = new NotificationDeliveryProcessor(harness.prisma, harness.config, new NotificationProviderRegistry([provider]));
    await expect(processor.process(job() as Job<any>)).rejects.toThrow("WEBHOOK_HTTP_503");
    expect(harness.deliveryUpdates.at(-1)).toMatchObject({ status: DeliveryStatus.RETRYING, errorCode: "WEBHOOK_HTTP_503", responseCode: 503 });
    expect(harness.attemptUpdates.at(-1)).toMatchObject({ status: "TEMPORARY_FAILURE", errorClass: "TEMPORARY" });
    expect(JSON.stringify(harness.deliveryUpdates)).not.toContain("private-token");
  });

  it("marks an invalid channel permanently failed without another BullMQ retry", async () => {
    const harness = createHarness();
    const provider = { provider: "WEBHOOK" as const, send: jest.fn().mockRejectedValue(new ProviderDeliveryError("PERMANENT", "WEBHOOK_DESTINATION_REJECTED")) };
    const processor = new NotificationDeliveryProcessor(harness.prisma, harness.config, new NotificationProviderRegistry([provider]));
    await expect(processor.process(job() as Job<any>)).resolves.toBeUndefined();
    expect(harness.deliveryUpdates.at(-1)).toMatchObject({ status: DeliveryStatus.FAILED, errorCode: "WEBHOOK_DESTINATION_REJECTED" });
    expect(harness.attemptUpdates.at(-1)).toMatchObject({ status: "PERMANENT_FAILURE", errorClass: "PERMANENT" });
  });

  it("sends successful deliveries once and records an attempt", async () => {
    const harness = createHarness();
    const provider = { provider: "WEBHOOK" as const, send: jest.fn().mockResolvedValue({ responseCode: 204 }) };
    const processor = new NotificationDeliveryProcessor(harness.prisma, harness.config, new NotificationProviderRegistry([provider]));
    await processor.process(job() as Job<any>);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(harness.deliveryUpdates.at(-1)).toMatchObject({ status: DeliveryStatus.SENT, responseCode: 204 });
    expect(harness.attemptUpdates.at(-1)).toMatchObject({ status: "SENT" });
  });

  it("skips queued deliveries whose channel was removed", async () => {
    const harness = createHarness(null);
    const provider = { provider: "WEBHOOK" as const, send: jest.fn() };
    const processor = new NotificationDeliveryProcessor(harness.prisma, harness.config, new NotificationProviderRegistry([provider]));
    await processor.process(job() as Job<any>);
    expect(harness.deliveryUpdates.at(-1)).toMatchObject({ status: DeliveryStatus.SKIPPED, errorCode: "CHANNEL_REMOVED", nextAttemptAt: null });
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("records a delivery timeout as a temporary retryable failure", async () => {
    jest.useFakeTimers();
    try {
      const harness = createHarness();
      let markStarted: () => void = () => undefined;
      const started = new Promise<void>((resolve) => { markStarted = resolve; });
      const provider = { provider: "WEBHOOK" as const, send: jest.fn().mockImplementation(() => { markStarted(); return new Promise<{ responseCode: number | null }>(() => undefined); }) };
      const processor = new NotificationDeliveryProcessor(harness.prisma, harness.config, new NotificationProviderRegistry([provider]));
      const processing = processor.process(job() as Job<any>);
      await started;
      const rejected = expect(processing).rejects.toThrow("DELIVERY_TIMEOUT");
      await jest.advanceTimersByTimeAsync(20_000);
      await rejected;
      expect(harness.deliveryUpdates.at(-1)).toMatchObject({ status: DeliveryStatus.RETRYING, errorCode: "DELIVERY_TIMEOUT" });
      expect(harness.attemptUpdates.at(-1)).toMatchObject({ status: "TEMPORARY_FAILURE", errorClass: "TEMPORARY", errorCode: "DELIVERY_TIMEOUT" });
    } finally { jest.useRealTimers(); }
  });
});

function createHarness(notificationChannel: Record<string, unknown> | null = { id: "channel-id", workspaceId: "workspace-id", provider: "WEBHOOK", enabled: true, configCiphertext: encryptNotificationConfig({ webhookUrl: "https://example.com/private-token" }, key, "sitesentinel-notification-channel:workspace-id:channel-id") }) {
  const deliveryUpdates: Array<Record<string, unknown>> = [];
  const attemptUpdates: Array<Record<string, unknown>> = [];
  const deliveryId = "delivery-id";
  const row = { id: deliveryId, workspaceId: "workspace-id", notificationChannelId: notificationChannel ? "channel-id" : null, eventType: "WEBSITE_OFFLINE", status: DeliveryStatus.PENDING, attemptCount: 0, payload, notificationChannel };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    notificationDelivery: { findUnique: jest.fn().mockResolvedValue(row), updateMany: jest.fn(async ({ data }: any) => { deliveryUpdates.push(data); return { count: 1 }; }) },
    notificationDeliveryAttempt: { count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({ id: "attempt-id" }), update: jest.fn(async ({ data }: any) => { attemptUpdates.push(data); return {}; }) },
  };
  const prisma = { $transaction: jest.fn((callback: (transaction: any) => unknown) => callback(tx)) } as unknown as PrismaService;
  const config = { get: jest.fn((name: string) => name === "NOTIFICATION_ENCRYPTION_KEY" ? key.toString("hex") : "test-worker") } as unknown as ConfigService;
  return { prisma, config, deliveryUpdates, attemptUpdates };
}

function job() { return { data: { deliveryId: "delivery-id" }, opts: { attempts: 5 }, attemptsMade: 0 }; }


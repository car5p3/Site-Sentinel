import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DeliveryStatus, NotificationEventType, NotificationProvider as DatabaseProvider, Prisma, PrismaService } from "@sitesentinel/database";
import { decryptNotificationConfig, parseNotificationEncryptionKey } from "@sitesentinel/monitoring";
import type { NotificationDeliveryQueuePayload, NotificationEventType as SharedEventType, NotificationMessageData } from "@sitesentinel/shared-types";
import type { Job } from "bullmq";
import { ProviderDeliveryError, NotificationProviderRegistry } from "./notification-provider";

@Injectable()
export class NotificationDeliveryProcessor {
  private readonly logger = new Logger(NotificationDeliveryProcessor.name);
  private readonly workerId: string;

  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly providers: NotificationProviderRegistry) {
    this.workerId = `${config.get<string>("WORKER_ID")?.trim() || process.env.HOSTNAME || "worker"}:${process.pid}`.slice(0, 120);
  }

  async process(job: Job<NotificationDeliveryQueuePayload>): Promise<void> {
    const deliveryId = job.data.deliveryId;
    if (!deliveryId) throw permanent("INVALID_DELIVERY_JOB");
    const claim = await this.claim(deliveryId);
    if (!claim) return;
    const { delivery, attempt, attemptNumber } = claim;
    const channel = delivery.notificationChannel;
    if (!channel) return;
    const started = Date.now();
    try {
      const key = parseNotificationEncryptionKey(this.config.get<string>("NOTIFICATION_ENCRYPTION_KEY"));
      const config = decryptNotificationConfig(channel.configCiphertext, key, `sitesentinel-notification-channel:${delivery.workspaceId}:${channel.id}`);
      const provider = this.providers.get(channel.provider as DatabaseProvider);
      const result = await withTimeout(provider.send(config, readMessage(delivery.payload)), 20_000);
      await this.prisma.$transaction(async (tx) => {
        await tx.notificationDeliveryAttempt.update({ where: { id: attempt.id }, data: { status: "SENT", finishedAt: new Date(), durationMs: Math.max(0, Date.now() - started) } });
        await tx.notificationDelivery.updateMany({ where: { id: delivery.id, status: DeliveryStatus.SENDING }, data: { status: DeliveryStatus.SENT, sentAt: new Date(), errorCode: null, responseCode: result.responseCode } });
      });
      this.logger.log(JSON.stringify({ event: "notification_delivery_sent", deliveryId, eventType: delivery.eventType, provider: channel.provider, attempt: delivery.attemptCount, workerId: this.workerId, responseCode: result.responseCode }));
    } catch (error) {
      const failure = classifyError(error);
      const maxAttempts = job.opts.attempts ?? 5;
      const retry = failure.retryable && attemptNumber < maxAttempts;
      await this.prisma.$transaction(async (tx) => {
        await tx.notificationDeliveryAttempt.update({ where: { id: attempt.id }, data: { status: retry ? "TEMPORARY_FAILURE" : "PERMANENT_FAILURE", errorClass: failure.retryable ? "TEMPORARY" : "PERMANENT", errorCode: failure.code, responseCode: failure.responseCode, finishedAt: new Date(), durationMs: Math.max(0, Date.now() - started) } });
        await tx.notificationDelivery.updateMany({ where: { id: delivery.id, status: DeliveryStatus.SENDING }, data: { status: retry ? DeliveryStatus.RETRYING : DeliveryStatus.FAILED, errorCode: failure.code, responseCode: failure.responseCode, nextAttemptAt: retry ? new Date(Date.now() + retryDelay(attemptNumber)) : null } });
      });
      this.logger.warn(JSON.stringify({ event: retry ? "notification_delivery_retrying" : "notification_delivery_failed", deliveryId, eventType: delivery.eventType, provider: channel.provider, attempt: attemptNumber, workerId: this.workerId, errorClass: failure.retryable ? "TEMPORARY" : "PERMANENT", errorCode: failure.code, responseCode: failure.responseCode }));
      if (retry) throw new Error(failure.code);
    }
  }

  private async claim(deliveryId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sitesentinel-notification-delivery:${deliveryId}`}, 0))`;
      const row = await tx.notificationDelivery.findUnique({ where: { id: deliveryId }, include: { notificationChannel: true } });
      if (!row || row.status === DeliveryStatus.SENT || row.status === DeliveryStatus.SKIPPED || row.status === DeliveryStatus.FAILED) return null;
      const recoveredSending = row.status === DeliveryStatus.SENDING && row.updatedAt.getTime() < Date.now() - 5 * 60_000;
      if (!row.notificationChannel) {
        if (row.status === DeliveryStatus.PENDING || row.status === DeliveryStatus.RETRYING || recoveredSending) {
          await tx.notificationDelivery.updateMany({
            where: { id: row.id, status: row.status, ...(recoveredSending ? { updatedAt: { lte: new Date(Date.now() - 5 * 60_000) } } : {}) },
            data: { status: DeliveryStatus.SKIPPED, errorCode: "CHANNEL_REMOVED", nextAttemptAt: null },
          });
        }
        return null;
      }
      if (row.status === DeliveryStatus.SENDING && !recoveredSending) return null;
      const test = row.eventType === NotificationEventType.TEST;
      if (!row.notificationChannel.enabled && !test) {
        await tx.notificationDelivery.update({ where: { id: row.id }, data: { status: DeliveryStatus.FAILED, errorCode: "CHANNEL_DISABLED" } });
        return null;
      }
      const attemptNumber = await tx.notificationDeliveryAttempt.count({ where: { deliveryId: row.id, retryGeneration: row.manualRetryCount } }) + 1;
      const updated = await tx.notificationDelivery.updateMany({ where: { id: row.id, status: row.status, ...(recoveredSending ? { updatedAt: { lte: new Date(Date.now() - 5 * 60_000) } } : {}) }, data: { status: DeliveryStatus.SENDING, attemptCount: { increment: 1 }, nextAttemptAt: null, ...(recoveredSending ? { errorCode: "WORKER_RESTART_RECOVERY" } : {}) } });
      if (updated.count !== 1) return null;
      const attempt = await tx.notificationDeliveryAttempt.create({ data: { deliveryId: row.id, retryGeneration: row.manualRetryCount, attemptNumber, status: "STARTED" } });
      return { delivery: { ...row, attemptCount: row.attemptCount + 1 }, attempt, attemptNumber };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}

function readMessage(value: Prisma.JsonValue | null): NotificationMessageData {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw permanent("INVALID_MESSAGE_PAYLOAD");
  const data = value as Record<string, unknown>;
  if (typeof data.eventType !== "string" || typeof data.title !== "string" || typeof data.summary !== "string" || typeof data.websiteName !== "string" || typeof data.severity !== "string" || typeof data.detectedAt !== "string" || typeof data.dashboardUrl !== "string" || !data.values || typeof data.values !== "object" || Array.isArray(data.values)) throw permanent("INVALID_MESSAGE_PAYLOAD");
  return data as unknown as NotificationMessageData;
}

function classifyError(error: unknown): { retryable: boolean; code: string; responseCode: number | null } {
  if (error instanceof ProviderDeliveryError) return { retryable: error.retryable, code: safeCode(error.errorCode), responseCode: error.responseCode };
  if (error instanceof Error && error.name === "TimeoutError") return { retryable: true, code: "DELIVERY_TIMEOUT", responseCode: null };
  if (error instanceof Error && error.message === "DELIVERY_TIMEOUT") return { retryable: true, code: "DELIVERY_TIMEOUT", responseCode: null };
  return { retryable: false, code: "DELIVERY_CONFIGURATION_INVALID", responseCode: null };
}

function permanent(code: string): ProviderDeliveryError { return new ProviderDeliveryError("PERMANENT", code); }
function safeCode(code: string): string { return /^[A-Z0-9_]{1,120}$/.test(code) ? code : "DELIVERY_PROVIDER_FAILED"; }
function retryDelay(attempt: number): number { return Math.min(60 * 60 * 1000, 2_000 * 2 ** Math.max(0, attempt - 1)); }
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("DELIVERY_TIMEOUT")), timeoutMs);
    timer.unref?.();
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}

export function eventTypeForIncident(incidentType: string, outboxType: string): SharedEventType {
  if (outboxType === "INCIDENT_RECOVERED") return incidentType === "WEBSITE_DOWN" ? "WEBSITE_RECOVERED" : "INCIDENT_RECOVERED";
  if (incidentType === "WEBSITE_DOWN") return "WEBSITE_OFFLINE";
  if (incidentType === "KEYWORD_MISSING") return "KEYWORD_MISSING";
  if (incidentType === "VISUAL_CHANGE") return "VISUAL_CHANGE";
  if (incidentType === "SCREENSHOT_SIZE_MISMATCH") return "VISUAL_CHANGE";
  if (incidentType === "DOMAIN_EXPIRED") return "DOMAIN_EXPIRED";
  if (incidentType === "DOMAIN_EXPIRING") return outboxType === "INCIDENT_REMINDER" ? "DOMAIN_EXPIRING" : "DOMAIN_EXPIRING";
  if (incidentType === "SSL_EXPIRED") return "SSL_EXPIRED";
  if (incidentType === "SSL_EXPIRING") return "SSL_EXPIRING";
  if (incidentType === "SSL_INVALID") return "SSL_INVALID";
  return "INCIDENT_RECOVERED";
}

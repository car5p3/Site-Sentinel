CREATE TYPE "notification_event_type" AS ENUM (
  'WEBSITE_OFFLINE',
  'WEBSITE_RECOVERED',
  'VISUAL_CHANGE',
  'KEYWORD_MISSING',
  'DOMAIN_EXPIRING',
  'DOMAIN_EXPIRED',
  'SSL_EXPIRING',
  'SSL_EXPIRED',
  'SSL_INVALID',
  'INCIDENT_RECOVERED',
  'TEST',
  'UNKNOWN'
);

ALTER TYPE "delivery_status" ADD VALUE IF NOT EXISTS 'SENDING';
ALTER TYPE "delivery_status" ADD VALUE IF NOT EXISTS 'RETRYING';
ALTER TYPE "delivery_status" ADD VALUE IF NOT EXISTS 'SKIPPED';

CREATE TYPE "notification_delivery_attempt_status" AS ENUM ('STARTED', 'SENT', 'TEMPORARY_FAILURE', 'PERMANENT_FAILURE');

ALTER TABLE "notification_channels"
  ADD COLUMN "event_preferences" "notification_event_type"[] NOT NULL DEFAULT ARRAY[]::"notification_event_type"[],
  ADD COLUMN "cooldown_seconds" INTEGER NOT NULL DEFAULT 300,
  ADD CONSTRAINT "notification_channels_cooldown_seconds_check" CHECK ("cooldown_seconds" >= 0 AND "cooldown_seconds" <= 86400);

CREATE TABLE "notification_channel_websites" (
  "notification_channel_id" UUID NOT NULL,
  "website_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_channel_websites_pkey" PRIMARY KEY ("notification_channel_id", "website_id"),
  CONSTRAINT "notification_channel_websites_notification_channel_id_fkey" FOREIGN KEY ("notification_channel_id") REFERENCES "notification_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notification_channel_websites_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "notification_channel_websites_website_id_notification_channel_id_idx" ON "notification_channel_websites"("website_id", "notification_channel_id");

ALTER TABLE "notification_deliveries"
  ADD COLUMN "website_id" UUID,
  ADD COLUMN "event_type" "notification_event_type" NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "dedupe_key" VARCHAR(512),
  ADD COLUMN "payload" JSONB,
  ADD COLUMN "manual_retry_count" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "notification_deliveries_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "notification_deliveries_workspace_id_status_created_at_idx" ON "notification_deliveries"("workspace_id", "status", "created_at" DESC);
CREATE INDEX "notification_deliveries_notification_channel_id_website_id_event_type_created_at_idx" ON "notification_deliveries"("notification_channel_id", "website_id", "event_type", "created_at" DESC);
CREATE UNIQUE INDEX "notification_deliveries_channel_dedupe_key" ON "notification_deliveries"("notification_channel_id", "dedupe_key");

CREATE TABLE "notification_delivery_attempts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "delivery_id" UUID NOT NULL,
  "retry_generation" INTEGER NOT NULL DEFAULT 0,
  "attempt_number" INTEGER NOT NULL,
  "status" "notification_delivery_attempt_status" NOT NULL,
  "error_class" VARCHAR(32),
  "error_code" VARCHAR(120),
  "response_code" INTEGER,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(6),
  "duration_ms" INTEGER,
  CONSTRAINT "notification_delivery_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_delivery_attempts_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "notification_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "notification_delivery_attempts_delivery_id_retry_generation_attempt_number_key" ON "notification_delivery_attempts"("delivery_id", "retry_generation", "attempt_number");
CREATE INDEX "notification_delivery_attempts_delivery_id_started_at_idx" ON "notification_delivery_attempts"("delivery_id", "started_at" DESC);

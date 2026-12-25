ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'WEBSITE_DOWN';
ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'KEYWORD_MISSING';
ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'VISUAL_CHANGE';
ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'SCREENSHOT_SIZE_MISMATCH';
ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'DOMAIN_EXPIRING';
ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'DOMAIN_EXPIRED';
ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'SSL_EXPIRING';
ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'SSL_EXPIRED';
ALTER TYPE "incident_type" ADD VALUE IF NOT EXISTS 'SSL_INVALID';
ALTER TYPE "incident_severity" ADD VALUE IF NOT EXISTS 'LOW';
ALTER TYPE "incident_severity" ADD VALUE IF NOT EXISTS 'MEDIUM';
ALTER TYPE "incident_severity" ADD VALUE IF NOT EXISTS 'HIGH';
ALTER TABLE "incidents" ALTER COLUMN "severity" DROP DEFAULT;
ALTER TABLE "incidents" ALTER COLUMN "severity" SET DEFAULT 'MEDIUM';

CREATE TYPE "incident_timeline_type" AS ENUM ('OPENED', 'OCCURRED', 'ACKNOWLEDGED', 'RESOLVED', 'RECOVERED', 'REMINDER', 'NOTE');
CREATE TYPE "notification_outbox_type" AS ENUM ('INCIDENT_CREATED', 'INCIDENT_RECOVERED', 'INCIDENT_REMINDER');

ALTER TABLE "incidents"
  ADD COLUMN "dedupe_key" VARCHAR(512),
  ADD COLUMN "occurrence_count" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "last_detected_at" TIMESTAMPTZ(6),
  ADD COLUMN "acknowledged_by_id" UUID,
  ADD COLUMN "resolved_by_id" UUID;
UPDATE "incidents"
SET "dedupe_key" = 'legacy:' || "id"::text,
    "occurrence_count" = GREATEST(1, "failure_count"),
    "last_detected_at" = COALESCE("last_seen_at", "detected_at");
ALTER TABLE "incidents"
  ALTER COLUMN "dedupe_key" SET NOT NULL,
  ALTER COLUMN "last_detected_at" SET NOT NULL,
  ADD CONSTRAINT "incidents_acknowledged_by_id_fkey" FOREIGN KEY ("acknowledged_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "incidents_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "incidents_workspace_id_severity_status_last_detected_at_idx" ON "incidents"("workspace_id", "severity", "status", "last_detected_at" DESC);
CREATE INDEX "incidents_dedupe_key_status_idx" ON "incidents"("dedupe_key", "status");
CREATE UNIQUE INDEX "incidents_active_dedupe_key_key" ON "incidents"("dedupe_key") WHERE "status" IN ('OPEN', 'ACKNOWLEDGED');

CREATE TABLE "incident_timeline_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "incident_id" UUID NOT NULL,
  "actor_id" UUID,
  "type" "incident_timeline_type" NOT NULL,
  "event_key" VARCHAR(512) NOT NULL,
  "summary" VARCHAR(500) NOT NULL,
  "details" JSONB,
  "monitoring_job_id" UUID,
  "visual_comparison_id" UUID,
  "screenshot_id" UUID,
  "uptime_check_id" UUID,
  "domain_check_id" UUID,
  "certificate_check_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "incident_timeline_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "incident_timeline_events_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "incident_timeline_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "incident_timeline_events_monitoring_job_id_fkey" FOREIGN KEY ("monitoring_job_id") REFERENCES "monitoring_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "incident_timeline_events_visual_comparison_id_fkey" FOREIGN KEY ("visual_comparison_id") REFERENCES "visual_comparisons"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "incident_timeline_events_screenshot_id_fkey" FOREIGN KEY ("screenshot_id") REFERENCES "screenshots"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "incident_timeline_events_uptime_check_id_fkey" FOREIGN KEY ("uptime_check_id") REFERENCES "uptime_checks"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "incident_timeline_events_domain_check_id_fkey" FOREIGN KEY ("domain_check_id") REFERENCES "domain_checks"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "incident_timeline_events_certificate_check_id_fkey" FOREIGN KEY ("certificate_check_id") REFERENCES "certificate_checks"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "incident_timeline_events_event_key_key" ON "incident_timeline_events"("event_key");
CREATE INDEX "incident_timeline_events_incident_id_created_at_idx" ON "incident_timeline_events"("incident_id", "created_at" DESC);
CREATE INDEX "incident_timeline_events_monitoring_job_id_idx" ON "incident_timeline_events"("monitoring_job_id");

INSERT INTO "incident_timeline_events" ("incident_id", "type", "event_key", "summary", "created_at")
SELECT "id", 'OPENED', 'incident:' || "id"::text || ':legacy-opened', "title", "detected_at" FROM "incidents";

CREATE TABLE "notification_outbox_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "workspace_id" UUID NOT NULL,
  "incident_id" UUID,
  "type" "notification_outbox_type" NOT NULL,
  "dedupe_key" VARCHAR(512) NOT NULL,
  "payload" JSONB NOT NULL,
  "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "published_at" TIMESTAMPTZ(6),
  "processed_at" TIMESTAMPTZ(6),
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "last_error_code" VARCHAR(120),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_outbox_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_outbox_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notification_outbox_events_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "notification_outbox_events_dedupe_key_key" ON "notification_outbox_events"("dedupe_key");
CREATE INDEX "notification_outbox_events_processed_at_available_at_created_at_idx" ON "notification_outbox_events"("processed_at", "available_at", "created_at");
CREATE INDEX "notification_outbox_events_incident_id_created_at_idx" ON "notification_outbox_events"("incident_id", "created_at" DESC);

ALTER TABLE "notification_deliveries" ADD COLUMN "outbox_event_id" UUID;
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_outbox_event_id_fkey" FOREIGN KEY ("outbox_event_id") REFERENCES "notification_outbox_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "notification_deliveries_outbox_channel_key" ON "notification_deliveries"("outbox_event_id", "notification_channel_id");

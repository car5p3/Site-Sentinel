CREATE TYPE "certificate_status" AS ENUM (
  'VALID',
  'EXPIRING_SOON',
  'EXPIRED',
  'NOT_YET_VALID',
  'HOSTNAME_MISMATCH',
  'UNTRUSTED',
  'CONNECTION_FAILED',
  'UNKNOWN'
);

ALTER TABLE "certificate_checks"
  ALTER COLUMN "status" TYPE "certificate_status"
  USING (
    CASE "status"::text
      WHEN 'SUCCESS' THEN 'VALID'
      WHEN 'FAILURE' THEN 'CONNECTION_FAILED'
      WHEN 'ERROR' THEN 'UNKNOWN'
      WHEN 'MAINTENANCE' THEN 'UNKNOWN'
      ELSE 'UNKNOWN'
    END
  )::"certificate_status";

ALTER TABLE "certificate_checks"
  ADD COLUMN "subject" VARCHAR(512),
  ADD COLUMN "days_remaining" INTEGER,
  ADD COLUMN "fingerprint" VARCHAR(128),
  ADD COLUMN "subject_alt_names" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "tls_protocol" VARCHAR(32),
  ADD COLUMN "verified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "verification_error" VARCHAR(1000);

CREATE UNIQUE INDEX "certificate_checks_job_website_key"
  ON "certificate_checks"("monitoring_job_id", "website_id");

CREATE TABLE "certificate_reminder_events" (
  "id" UUID NOT NULL,
  "website_id" UUID NOT NULL,
  "hostname" VARCHAR(253) NOT NULL,
  "not_after" TIMESTAMPTZ(6) NOT NULL,
  "milestone" VARCHAR(40) NOT NULL,
  "remind_at" TIMESTAMPTZ(6) NOT NULL,
  "prepared_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelled_at" TIMESTAMPTZ(6),
  CONSTRAINT "certificate_reminder_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "certificate_reminder_events_dedupe_key"
  ON "certificate_reminder_events"("website_id", "hostname", "not_after", "milestone");
CREATE INDEX "certificate_reminder_events_website_id_remind_at_cancelled_at_idx"
  ON "certificate_reminder_events"("website_id", "remind_at", "cancelled_at");
CREATE INDEX "certificate_reminder_events_remind_at_cancelled_at_idx"
  ON "certificate_reminder_events"("remind_at", "cancelled_at");

ALTER TABLE "certificate_reminder_events"
  ADD CONSTRAINT "certificate_reminder_events_website_id_fkey"
  FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

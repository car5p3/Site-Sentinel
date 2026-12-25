ALTER TYPE "domain_lookup_source" ADD VALUE IF NOT EXISTS 'MANUAL';
ALTER TYPE "domain_lookup_source" ADD VALUE IF NOT EXISTS 'UNKNOWN';

ALTER TABLE "websites"
  ADD COLUMN "domain_reminder_days" INTEGER[] NOT NULL DEFAULT ARRAY[60, 30, 14, 7, 1],
  ADD COLUMN "manual_domain_expires_at" TIMESTAMPTZ(6),
  ADD COLUMN "manual_domain_expiry_verified_at" TIMESTAMPTZ(6),
  ADD COLUMN "manual_domain_expiry_verified_by_id" UUID;

ALTER TABLE "websites"
  ADD CONSTRAINT "websites_manual_domain_expiry_verified_by_id_fkey"
  FOREIGN KEY ("manual_domain_expiry_verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "domain_checks"
  ADD COLUMN "domain_statuses" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "verified_by_id" UUID,
  ADD COLUMN "verification_note" VARCHAR(1000);

ALTER TABLE "domain_checks"
  ADD CONSTRAINT "domain_checks_verified_by_id_fkey"
  FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "domain_checks_domain_checked_at_idx" ON "domain_checks"("domain", "checked_at" DESC);
CREATE UNIQUE INDEX "domain_checks_job_website_key" ON "domain_checks"("monitoring_job_id", "website_id");

CREATE TABLE "domain_reminder_events" (
  "id" UUID NOT NULL,
  "website_id" UUID NOT NULL,
  "domain" VARCHAR(253) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "milestone" VARCHAR(40) NOT NULL,
  "remind_at" TIMESTAMPTZ(6) NOT NULL,
  "prepared_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelled_at" TIMESTAMPTZ(6),
  CONSTRAINT "domain_reminder_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "domain_reminder_events_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "domain_reminder_events_dedupe_key" ON "domain_reminder_events"("website_id", "domain", "expires_at", "milestone");
CREATE INDEX "domain_reminder_events_website_id_remind_at_cancelled_at_idx" ON "domain_reminder_events"("website_id", "remind_at", "cancelled_at");
CREATE INDEX "domain_reminder_events_remind_at_cancelled_at_idx" ON "domain_reminder_events"("remind_at", "cancelled_at");

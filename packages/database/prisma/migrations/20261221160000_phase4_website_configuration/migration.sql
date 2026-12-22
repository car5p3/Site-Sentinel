-- Phase 4 adds authorization records and persisted, independently configurable
-- monitoring settings. Existing records are retained without inventing an
-- authorization acknowledgement for websites registered before this migration.
ALTER TABLE "websites"
  ADD COLUMN "description" TEXT,
  ADD COLUMN "authorization_record" VARCHAR(512),
  ADD COLUMN "authorization_acknowledged_at" TIMESTAMPTZ(6),
  ADD COLUMN "monitoring_timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
  ADD COLUMN "domain_monitoring_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "domain_interval_minutes" INTEGER NOT NULL DEFAULT 1440,
  ADD COLUMN "certificate_monitoring_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "certificate_interval_minutes" INTEGER NOT NULL DEFAULT 1440,
  ADD COLUMN "notify_domain_expiry" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "notify_certificate_expiry" BOOLEAN NOT NULL DEFAULT true;

-- A workspace may monitor two separate application paths on the same host.
DROP INDEX "websites_workspace_id_normalized_host_key";
CREATE UNIQUE INDEX "websites_workspace_id_root_url_key" ON "websites"("workspace_id", "root_url");
CREATE INDEX "websites_workspace_id_normalized_host_idx" ON "websites"("workspace_id", "normalized_host");

ALTER TABLE "monitor_configs"
  ADD COLUMN "uptime_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "uptime_interval_minutes" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "keyword_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "keyword_interval_minutes" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "readiness_selector" VARCHAR(1024),
  ADD COLUMN "notify_visual_changes" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "notify_uptime_incidents" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "notify_keyword_failures" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "monitor_configs" ALTER COLUMN "diff_threshold" SET DEFAULT 0.005;

CREATE INDEX "monitor_configs_uptime_enabled_uptime_interval_minutes_idx"
  ON "monitor_configs"("uptime_enabled", "uptime_interval_minutes");
CREATE INDEX "monitor_configs_keyword_enabled_keyword_interval_minutes_idx"
  ON "monitor_configs"("keyword_enabled", "keyword_interval_minutes");

-- NOT VALID protects existing user configuration from a migration failure,
-- while PostgreSQL still enforces each constraint for all new/updated rows.
ALTER TABLE "websites"
  ADD CONSTRAINT "websites_domain_interval_allowed_check"
    CHECK ("domain_interval_minutes" IN (60, 180, 360, 720, 1440)) NOT VALID,
  ADD CONSTRAINT "websites_certificate_interval_allowed_check"
    CHECK ("certificate_interval_minutes" IN (60, 180, 360, 720, 1440)) NOT VALID;

ALTER TABLE "monitor_configs"
  ADD CONSTRAINT "monitor_configs_visual_interval_allowed_check"
    CHECK ("interval_minutes" IN (15, 30, 60, 180, 360, 720, 1440)) NOT VALID,
  ADD CONSTRAINT "monitor_configs_uptime_interval_allowed_check"
    CHECK ("uptime_interval_minutes" IN (1, 5, 10, 15, 30, 60)) NOT VALID,
  ADD CONSTRAINT "monitor_configs_keyword_interval_allowed_check"
    CHECK ("keyword_interval_minutes" IN (1, 5, 10, 15, 30, 60)) NOT VALID;

ALTER TABLE "viewports"
  DROP CONSTRAINT "viewports_positive_dimensions_check",
  ADD CONSTRAINT "viewports_safe_dimensions_check"
    CHECK (
      "width" BETWEEN 320 AND 2560
      AND "height" BETWEEN 480 AND 4000
      AND "width" * "height" <= 6000000
      AND "device_scale_factor" BETWEEN 1 AND 3
    );

ALTER TABLE "maintenance_windows"
  ADD CONSTRAINT "maintenance_windows_timezone_present_check"
    CHECK (length(trim("timezone")) > 0) NOT VALID;

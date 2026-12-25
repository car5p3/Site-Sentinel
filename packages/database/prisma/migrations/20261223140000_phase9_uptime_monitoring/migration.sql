-- Phase 9: lightweight HTTP uptime checks and independent keyword outcomes.
CREATE TYPE "keyword_match_mode" AS ENUM ('ALL', 'ANY');
ALTER TYPE "check_status" ADD VALUE 'MAINTENANCE';

ALTER TABLE "monitor_configs"
  ADD COLUMN "uptime_timeout_ms" INTEGER NOT NULL DEFAULT 10000,
  ADD COLUMN "max_redirects" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "max_response_bytes" INTEGER NOT NULL DEFAULT 1048576,
  ADD COLUMN "keyword_case_sensitive" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "keyword_match_mode" "keyword_match_mode" NOT NULL DEFAULT 'ALL',
  ADD CONSTRAINT "monitor_configs_valid_uptime_settings_check"
    CHECK (
      "uptime_timeout_ms" BETWEEN 250 AND 120000
      AND "max_redirects" BETWEEN 0 AND 10
      AND "max_response_bytes" BETWEEN 1024 AND 10485760
    );

ALTER TABLE "uptime_checks"
  ADD COLUMN "keyword_error_code" VARCHAR(120),
  ADD COLUMN "failure_message" VARCHAR(1000),
  ADD COLUMN "redirect_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "redirect_chain" JSONB,
  ADD CONSTRAINT "uptime_checks_valid_redirect_count_check"
    CHECK ("redirect_count" BETWEEN 0 AND 10);

CREATE UNIQUE INDEX "uptime_checks_job_page_key"
  ON "uptime_checks"("monitoring_job_id", "website_page_id");
DROP INDEX "uptime_checks_monitoring_job_id_idx";

ALTER TABLE "incidents"
  ADD COLUMN "last_seen_at" TIMESTAMPTZ(6),
  ADD COLUMN "failure_count" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "incidents_nonnegative_failure_count_check"
    CHECK ("failure_count" >= 0);

CREATE UNIQUE INDEX "incidents_one_active_uptime_outage_per_page_idx"
  ON "incidents"("website_page_id")
  WHERE "type" = 'UPTIME' AND "status" IN ('OPEN', 'ACKNOWLEDGED');

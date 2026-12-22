ALTER TABLE "monitor_configs"
  ADD COLUMN "consent_banner_selectors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "monitoring_jobs"
  ADD COLUMN "requested_by_id" UUID,
  ADD COLUMN "capture_config" JSONB,
  ADD COLUMN "duration_ms" INTEGER,
  ADD CONSTRAINT "monitoring_jobs_requested_by_id_fkey"
    FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "monitoring_jobs_nonnegative_duration_check"
    CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0);

CREATE INDEX "monitoring_jobs_requested_by_id_created_at_idx"
  ON "monitoring_jobs"("requested_by_id", "created_at" DESC);

CREATE UNIQUE INDEX "screenshots_monitoring_job_id_website_page_id_viewport_id_key"
  ON "screenshots"("monitoring_job_id", "website_page_id", "viewport_id");

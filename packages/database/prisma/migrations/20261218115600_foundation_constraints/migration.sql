-- Prisma's schema DSL cannot represent a partial unique index. Keep this index
-- aligned with Baseline.websitePageId, viewportId and captureConfigHash.
CREATE UNIQUE INDEX "baselines_one_approved_per_capture_idx"
  ON "baselines" ("website_page_id", "viewport_id", "capture_config_hash")
  WHERE "status" = 'APPROVED';

ALTER TABLE "viewports"
  ADD CONSTRAINT "viewports_positive_dimensions_check"
  CHECK ("width" > 0 AND "height" > 0 AND "device_scale_factor" > 0);

ALTER TABLE "monitor_configs"
  ADD CONSTRAINT "monitor_configs_valid_capture_settings_check"
  CHECK (
    "interval_minutes" > 0
    AND "timeout_ms" > 0
    AND "pixel_threshold" BETWEEN 0 AND 1
    AND "diff_threshold" BETWEEN 0 AND 1
  );

ALTER TABLE "ignore_regions"
  ADD CONSTRAINT "ignore_regions_has_selector_or_rectangle_check"
  CHECK (
    "selector" IS NOT NULL
    OR ("x" IS NOT NULL AND "y" IS NOT NULL AND "width" IS NOT NULL AND "height" IS NOT NULL)
  ),
  ADD CONSTRAINT "ignore_regions_nonnegative_origin_check"
  CHECK (("x" IS NULL OR "x" >= 0) AND ("y" IS NULL OR "y" >= 0)),
  ADD CONSTRAINT "ignore_regions_positive_dimensions_check"
  CHECK (("width" IS NULL OR "width" > 0) AND ("height" IS NULL OR "height" > 0));

ALTER TABLE "screenshots"
  ADD CONSTRAINT "screenshots_valid_size_check"
  CHECK ("byte_size" >= 0 AND "width" > 0 AND "height" > 0);

ALTER TABLE "baselines"
  ADD CONSTRAINT "baselines_positive_version_check"
  CHECK ("version" > 0),
  ADD CONSTRAINT "baselines_approved_timestamp_check"
  CHECK ("status" <> 'APPROVED' OR "approved_at" IS NOT NULL);

ALTER TABLE "visual_comparisons"
  ADD CONSTRAINT "visual_comparisons_valid_pixel_counts_check"
  CHECK (
    ("compared_pixels" IS NULL OR "compared_pixels" >= 0)
    AND ("changed_pixels" IS NULL OR "changed_pixels" >= 0)
    AND ("compared_pixels" IS NULL OR "changed_pixels" IS NULL OR "changed_pixels" <= "compared_pixels")
    AND ("changed_ratio" IS NULL OR "changed_ratio" BETWEEN 0 AND 1)
  );

ALTER TABLE "uptime_checks"
  ADD CONSTRAINT "uptime_checks_nonnegative_response_time_check"
  CHECK ("response_time_ms" IS NULL OR "response_time_ms" >= 0),
  ADD CONSTRAINT "uptime_checks_http_status_code_range_check"
  CHECK ("http_status_code" IS NULL OR "http_status_code" BETWEEN 100 AND 599);

ALTER TABLE "certificate_checks"
  ADD CONSTRAINT "certificate_checks_valid_certificate_period_check"
  CHECK ("not_before" IS NULL OR "not_after" IS NULL OR "not_before" <= "not_after");

ALTER TABLE "maintenance_windows"
  ADD CONSTRAINT "maintenance_windows_valid_period_check"
  CHECK ("ends_at" > "starts_at");

ALTER TABLE "notification_deliveries"
  ADD CONSTRAINT "notification_deliveries_nonnegative_attempts_check"
  CHECK ("attempt_count" >= 0);

ALTER TABLE "monitoring_jobs"
  ADD CONSTRAINT "monitoring_jobs_valid_attempts_check"
  CHECK ("attempt_count" >= 0 AND "max_attempts" > 0);

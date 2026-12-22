ALTER TYPE "comparison_result" ADD VALUE IF NOT EXISTS 'NO_BASELINE';
ALTER TYPE "comparison_result" ADD VALUE IF NOT EXISTS 'UNCHANGED';
ALTER TYPE "comparison_result" ADD VALUE IF NOT EXISTS 'WITHIN_TOLERANCE';
ALTER TYPE "comparison_result" ADD VALUE IF NOT EXISTS 'CHANGED';
ALTER TYPE "comparison_result" ADD VALUE IF NOT EXISTS 'SIZE_MISMATCH';
ALTER TYPE "comparison_result" ADD VALUE IF NOT EXISTS 'COMPARISON_FAILED';

ALTER TABLE "screenshots"
  ADD COLUMN "masked_regions" JSONB;

ALTER TABLE "visual_comparisons"
  ADD COLUMN "overlay_screenshot_id" UUID,
  ADD COLUMN "total_pixels" BIGINT,
  ADD COLUMN "ignored_pixels" BIGINT,
  ADD COLUMN "change_percentage" DOUBLE PRECISION,
  ADD COLUMN "pixel_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.1,
  ADD COLUMN "alert_threshold_percent" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  ADD COLUMN "comparison_duration_ms" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "bounding_boxes" JSONB,
  ADD COLUMN "bounding_boxes_truncated" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "summary" JSONB,
  ADD COLUMN "error_code" VARCHAR(120),
  ADD COLUMN "error_summary" VARCHAR(1000),
  ADD CONSTRAINT "visual_comparisons_overlay_screenshot_id_fkey"
    FOREIGN KEY ("overlay_screenshot_id") REFERENCES "screenshots"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "visual_comparisons_capture_metrics_check"
    CHECK (
      ("total_pixels" IS NULL OR "total_pixels" >= 0)
      AND ("ignored_pixels" IS NULL OR "ignored_pixels" >= 0)
      AND ("compared_pixels" IS NULL OR "compared_pixels" >= 0)
      AND ("changed_pixels" IS NULL OR "changed_pixels" >= 0)
      AND ("total_pixels" IS NULL OR "ignored_pixels" IS NULL OR "ignored_pixels" <= "total_pixels")
      AND ("compared_pixels" IS NULL OR "changed_pixels" IS NULL OR "changed_pixels" <= "compared_pixels")
      AND ("comparison_duration_ms" >= 0)
      AND ("change_percentage" IS NULL OR "change_percentage" BETWEEN 0 AND 100)
      AND ("pixel_threshold" BETWEEN 0 AND 1)
      AND ("alert_threshold_percent" BETWEEN 0 AND 100)
    );

CREATE UNIQUE INDEX "visual_comparisons_monitoring_job_id_actual_screenshot_id_key"
  ON "visual_comparisons"("monitoring_job_id", "actual_screenshot_id");

CREATE INDEX "visual_comparisons_result_completed_at_idx"
  ON "visual_comparisons"("result", "completed_at" DESC);

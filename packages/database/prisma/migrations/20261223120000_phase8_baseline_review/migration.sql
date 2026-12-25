-- Phase 8: versioned baseline review and visual comparison acknowledgement.
-- Existing approved and superseded records keep their history under the new names.
ALTER TYPE "baseline_status" RENAME VALUE 'APPROVED' TO 'ACTIVE';
ALTER TYPE "baseline_status" RENAME VALUE 'SUPERSEDED' TO 'ARCHIVED';

CREATE TYPE "visual_comparison_review_status" AS ENUM (
  'PENDING',
  'ACKNOWLEDGED',
  'BASELINE_ACCEPTED',
  'BASELINE_REJECTED'
);

ALTER TABLE "baselines"
  DROP CONSTRAINT "baselines_approved_timestamp_check",
  DROP CONSTRAINT "baselines_screenshot_id_website_page_id_viewport_id_fkey",
  ADD COLUMN "previous_baseline_id" UUID,
  ADD COLUMN "capture_config" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN "approval_note" VARCHAR(1000),
  ADD COLUMN "rejected_at" TIMESTAMPTZ(6);

-- Preserve the immutable job snapshot for legacy baseline versions where available.
UPDATE "baselines" AS baseline
SET "capture_config" = COALESCE(job."capture_config", '{}'::jsonb)
FROM "screenshots" AS screenshot
LEFT JOIN "monitoring_jobs" AS job ON job."id" = screenshot."monitoring_job_id"
WHERE baseline."screenshot_id" = screenshot."id";

ALTER TABLE "baselines"
  ADD CONSTRAINT "baselines_screenshot_id_website_page_id_viewport_id_fkey"
    FOREIGN KEY ("screenshot_id", "website_page_id", "viewport_id")
    REFERENCES "screenshots"("id", "website_page_id", "viewport_id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "baselines_previous_baseline_id_fkey"
    FOREIGN KEY ("previous_baseline_id") REFERENCES "baselines"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "baselines_active_timestamp_check"
    CHECK ("status" <> 'ACTIVE' OR "approved_at" IS NOT NULL);

DROP INDEX "baselines_one_approved_per_capture_idx";
CREATE UNIQUE INDEX "baselines_one_active_per_capture_idx"
  ON "baselines"("website_page_id", "viewport_id", "capture_config_hash")
  WHERE "status" = 'ACTIVE';

DROP INDEX "baselines_website_page_id_viewport_id_version_key";
CREATE UNIQUE INDEX "baselines_page_viewport_config_version_key"
  ON "baselines"("website_page_id", "viewport_id", "capture_config_hash", "version");

DROP INDEX "baselines_screenshot_id_key";
DROP INDEX "baselines_screenshot_id_website_page_id_viewport_id_key";
CREATE INDEX "baselines_screenshot_id_website_page_id_viewport_id_idx"
  ON "baselines"("screenshot_id", "website_page_id", "viewport_id");

CREATE UNIQUE INDEX "baselines_one_pending_per_screenshot_idx"
  ON "baselines"("screenshot_id", "capture_config_hash")
  WHERE "status" = 'PENDING';
CREATE INDEX "baselines_page_viewport_config_state_created_idx"
  ON "baselines"("website_page_id", "viewport_id", "capture_config_hash", "status", "created_at" DESC);

ALTER TABLE "visual_comparisons"
  ADD COLUMN "review_status" "visual_comparison_review_status" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
  ADD COLUMN "reviewed_by_id" UUID,
  ADD CONSTRAINT "visual_comparisons_reviewed_by_id_fkey"
    FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "visual_comparisons_review_status_completed_at_idx"
  ON "visual_comparisons"("review_status", "completed_at" DESC);
CREATE INDEX "visual_comparisons_reviewed_by_id_idx"
  ON "visual_comparisons"("reviewed_by_id");

-- Phase 5: private screenshot object lifecycle, quota accounting and retention state.
CREATE TYPE "screenshot_purpose" AS ENUM ('ORDINARY', 'BASELINE', 'DIFFERENCE', 'TEMPORARY');
CREATE TYPE "storage_reservation_status" AS ENUM ('RESERVED', 'COMMITTED', 'RELEASED', 'ORPHANED');

ALTER TABLE "websites"
  ADD COLUMN "storage_quota_bytes" BIGINT NOT NULL DEFAULT 5368709120;

ALTER TABLE "website_pages"
  ADD CONSTRAINT "website_pages_id_website_id_key" UNIQUE ("id", "website_id");

ALTER TABLE "screenshots"
  ADD COLUMN "website_id" UUID,
  ADD COLUMN "created_by_id" UUID,
  ADD COLUMN "purpose" "screenshot_purpose" NOT NULL DEFAULT 'ORDINARY',
  ADD COLUMN "storage_deleted_at" TIMESTAMPTZ(6);

UPDATE "screenshots" AS screenshot
SET "website_id" = page."website_id"
FROM "website_pages" AS page
WHERE page."id" = screenshot."website_page_id";

ALTER TABLE "screenshots"
  ALTER COLUMN "website_id" SET NOT NULL;

ALTER TABLE "screenshots"
  DROP CONSTRAINT IF EXISTS "screenshots_website_page_id_fkey",
  ADD CONSTRAINT "screenshots_website_id_fkey"
    FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "screenshots_website_page_id_website_id_fkey"
    FOREIGN KEY ("website_page_id", "website_id") REFERENCES "website_pages"("id", "website_id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "screenshots_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "screenshots_size_and_dimensions_check"
    CHECK ("byte_size" > 0 AND "byte_size" <= 20971520 AND "width" > 0 AND "width" <= 4096 AND "height" > 0 AND "height" <= 8192 AND "width"::BIGINT * "height"::BIGINT <= 6000000) NOT VALID;

CREATE INDEX "screenshots_website_id_purpose_captured_at_idx"
  ON "screenshots"("website_id", "purpose", "captured_at" DESC);
CREATE INDEX "screenshots_purpose_storage_deleted_at_captured_at_idx"
  ON "screenshots"("purpose", "storage_deleted_at", "captured_at");
CREATE INDEX "screenshots_created_by_id_idx" ON "screenshots"("created_by_id");

CREATE TABLE "storage_reservations" (
  "id" UUID NOT NULL,
  "website_id" UUID NOT NULL,
  "screenshot_id" UUID,
  "storage_key" VARCHAR(1024) NOT NULL,
  "byte_size" BIGINT NOT NULL,
  "status" "storage_reservation_status" NOT NULL DEFAULT 'RESERVED',
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "storage_reservations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "storage_reservations_website_id_fkey"
    FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "storage_reservations_screenshot_id_fkey"
    FOREIGN KEY ("screenshot_id") REFERENCES "screenshots"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "storage_reservations_size_check"
    CHECK ("byte_size" > 0 AND "byte_size" <= 20971520)
);
CREATE UNIQUE INDEX "storage_reservations_screenshot_id_key" ON "storage_reservations"("screenshot_id");
CREATE UNIQUE INDEX "storage_reservations_storage_key_key" ON "storage_reservations"("storage_key");
CREATE INDEX "storage_reservations_website_id_status_expires_at_idx"
  ON "storage_reservations"("website_id", "status", "expires_at");

CREATE TABLE "orphaned_storage_objects" (
  "id" UUID NOT NULL,
  "website_id" UUID,
  "storage_key" VARCHAR(1024) NOT NULL,
  "byte_size" BIGINT NOT NULL,
  "reason" VARCHAR(255) NOT NULL,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "last_error" VARCHAR(1000),
  "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "orphaned_storage_objects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "orphaned_storage_objects_website_id_fkey"
    FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "orphaned_storage_objects_size_check"
    CHECK ("byte_size" > 0 AND "byte_size" <= 20971520)
);
CREATE UNIQUE INDEX "orphaned_storage_objects_storage_key_key" ON "orphaned_storage_objects"("storage_key");
CREATE INDEX "orphaned_storage_objects_website_id_next_attempt_at_idx"
  ON "orphaned_storage_objects"("website_id", "next_attempt_at");
CREATE INDEX "orphaned_storage_objects_next_attempt_at_idx" ON "orphaned_storage_objects"("next_attempt_at");

ALTER TABLE "websites"
  ADD CONSTRAINT "websites_storage_quota_bytes_check" CHECK ("storage_quota_bytes" > 0);

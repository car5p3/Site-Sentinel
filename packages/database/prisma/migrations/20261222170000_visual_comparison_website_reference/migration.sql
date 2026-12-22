ALTER TABLE "visual_comparisons"
  ADD COLUMN "website_id" UUID;

UPDATE "visual_comparisons" AS comparison
SET "website_id" = page."website_id"
FROM "website_pages" AS page
WHERE page."id" = comparison."website_page_id";

ALTER TABLE "visual_comparisons"
  ALTER COLUMN "website_id" SET NOT NULL,
  DROP CONSTRAINT "visual_comparisons_website_page_id_fkey",
  ADD CONSTRAINT "visual_comparisons_website_id_fkey"
    FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "visual_comparisons_website_page_id_website_id_fkey"
    FOREIGN KEY ("website_page_id", "website_id") REFERENCES "website_pages"("id", "website_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "visual_comparisons_website_id_completed_at_idx"
  ON "visual_comparisons"("website_id", "completed_at" DESC);

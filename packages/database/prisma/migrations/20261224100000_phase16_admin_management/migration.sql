ALTER TABLE "users"
  ADD COLUMN "max_websites" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "max_pages_per_website" INTEGER NOT NULL DEFAULT 50,
  ADD COLUMN "max_active_schedules" INTEGER NOT NULL DEFAULT 100;

CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs" ("created_at" DESC);
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs" ("action", "created_at" DESC);

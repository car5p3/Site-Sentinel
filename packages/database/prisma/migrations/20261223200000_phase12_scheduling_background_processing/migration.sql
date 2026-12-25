ALTER TYPE "monitoring_job_status" ADD VALUE IF NOT EXISTS 'PENDING';
ALTER TYPE "monitoring_job_status" ADD VALUE IF NOT EXISTS 'RUNNING';
ALTER TYPE "monitoring_job_status" ADD VALUE IF NOT EXISTS 'RETRYING';
ALTER TYPE "monitoring_job_status" ADD VALUE IF NOT EXISTS 'SKIPPED';
ALTER TYPE "monitoring_job_status" ADD VALUE IF NOT EXISTS 'MISSED';

CREATE TYPE "monitoring_schedule_type" AS ENUM (
  'VISUAL',
  'UPTIME',
  'KEYWORD',
  'DOMAIN',
  'CERTIFICATE'
);

CREATE TYPE "background_job_type" AS ENUM (
  'NOTIFICATION_DELIVERY',
  'STORAGE_CLEANUP',
  'MONITORING_HISTORY_CLEANUP'
);

CREATE TYPE "background_job_status" AS ENUM (
  'PENDING',
  'RUNNING',
  'RETRYING',
  'COMPLETED',
  'FAILED'
);

CREATE TABLE "monitoring_schedules" (
  "id" UUID NOT NULL,
  "schedule_key" VARCHAR(240) NOT NULL,
  "type" "monitoring_schedule_type" NOT NULL,
  "queue_name" VARCHAR(120) NOT NULL,
  "workspace_id" UUID NOT NULL,
  "website_id" UUID NOT NULL,
  "website_page_id" UUID,
  "viewport_id" UUID,
  "interval_minutes" INTEGER NOT NULL,
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
  "configuration_hash" VARCHAR(64) NOT NULL,
  "generation" INTEGER NOT NULL DEFAULT 1,
  "capture_config" JSONB NOT NULL,
  "next_run_at" TIMESTAMPTZ(6),
  "last_scheduled_for" TIMESTAMPTZ(6),
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "monitoring_schedules_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "monitoring_schedules_schedule_key_key" ON "monitoring_schedules"("schedule_key");
CREATE INDEX "monitoring_schedules_website_id_enabled_type_idx" ON "monitoring_schedules"("website_id", "enabled", "type");
CREATE INDEX "monitoring_schedules_website_page_id_enabled_type_idx" ON "monitoring_schedules"("website_page_id", "enabled", "type");
CREATE INDEX "monitoring_schedules_queue_name_enabled_next_run_at_idx" ON "monitoring_schedules"("queue_name", "enabled", "next_run_at");
ALTER TABLE "monitoring_schedules" ADD CONSTRAINT "monitoring_schedules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "monitoring_schedules" ADD CONSTRAINT "monitoring_schedules_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "monitoring_schedules" ADD CONSTRAINT "monitoring_schedules_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "monitoring_schedules" ADD CONSTRAINT "monitoring_schedules_viewport_id_fkey" FOREIGN KEY ("viewport_id") REFERENCES "viewports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "monitoring_jobs"
  ADD COLUMN "monitoring_schedule_id" UUID,
  ADD COLUMN "worker_id" VARCHAR(120),
  ADD COLUMN "retry_of_job_id" UUID,
  ADD COLUMN "retry_sequence" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "monitoring_jobs_retry_of_job_id_retry_sequence_key" ON "monitoring_jobs"("retry_of_job_id", "retry_sequence");
CREATE INDEX "monitoring_jobs_monitoring_schedule_id_scheduled_for_idx" ON "monitoring_jobs"("monitoring_schedule_id", "scheduled_for");
ALTER TABLE "monitoring_jobs" ADD CONSTRAINT "monitoring_jobs_monitoring_schedule_id_fkey" FOREIGN KEY ("monitoring_schedule_id") REFERENCES "monitoring_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "monitoring_jobs" ADD CONSTRAINT "monitoring_jobs_retry_of_job_id_fkey" FOREIGN KEY ("retry_of_job_id") REFERENCES "monitoring_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "background_job_runs" (
  "id" UUID NOT NULL,
  "type" "background_job_type" NOT NULL,
  "status" "background_job_status" NOT NULL DEFAULT 'PENDING',
  "dedupe_key" VARCHAR(255) NOT NULL,
  "scheduled_for" TIMESTAMPTZ(6) NOT NULL,
  "started_at" TIMESTAMPTZ(6),
  "finished_at" TIMESTAMPTZ(6),
  "duration_ms" INTEGER,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "worker_id" VARCHAR(120),
  "records_processed" INTEGER NOT NULL DEFAULT 0,
  "storage_reclaimed_bytes" BIGINT NOT NULL DEFAULT 0,
  "error_code" VARCHAR(120),
  "error_summary" VARCHAR(1000),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "background_job_runs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "background_job_runs_dedupe_key_key" ON "background_job_runs"("dedupe_key");
CREATE INDEX "background_job_runs_type_scheduled_for_idx" ON "background_job_runs"("type", "scheduled_for" DESC);
CREATE INDEX "background_job_runs_status_scheduled_for_idx" ON "background_job_runs"("status", "scheduled_for");

-- CreateEnum
CREATE TYPE "membership_role" AS ENUM ('OWNER', 'ADMIN', 'MEMBER', 'VIEWER');

-- CreateEnum
CREATE TYPE "website_status" AS ENUM ('ACTIVE', 'PAUSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "baseline_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "comparison_result" AS ENUM ('NO_CHANGE', 'CHANGES_DETECTED', 'ERROR');

-- CreateEnum
CREATE TYPE "check_status" AS ENUM ('SUCCESS', 'FAILURE', 'ERROR');

-- CreateEnum
CREATE TYPE "domain_lookup_source" AS ENUM ('RDAP', 'WHOIS');

-- CreateEnum
CREATE TYPE "incident_type" AS ENUM ('UPTIME', 'VISUAL', 'DOMAIN', 'CERTIFICATE');

-- CreateEnum
CREATE TYPE "incident_severity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "incident_status" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "notification_provider" AS ENUM ('EMAIL', 'SLACK', 'DISCORD', 'WEBHOOK');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "monitoring_job_type" AS ENUM ('VISUAL', 'UPTIME', 'DOMAIN', 'CERTIFICATE');

-- CreateEnum
CREATE TYPE "monitoring_job_status" AS ENUM ('QUEUED', 'ACTIVE', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "display_name" VARCHAR(160) NOT NULL,
    "password_hash" VARCHAR(255),
    "email_verified_at" TIMESTAMPTZ(6),
    "disabled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(512),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspaces" (
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_memberships" (
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "membership_role" NOT NULL DEFAULT 'MEMBER',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workspace_memberships_pkey" PRIMARY KEY ("workspace_id","user_id")
);

-- CreateTable
CREATE TABLE "websites" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "created_by_id" UUID,
    "name" VARCHAR(160) NOT NULL,
    "root_url" VARCHAR(2048) NOT NULL,
    "normalized_host" VARCHAR(253) NOT NULL,
    "status" "website_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "websites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_pages" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "url" VARCHAR(2048) NOT NULL,
    "normalized_url" VARCHAR(2048) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "website_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "viewports" (
    "id" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "device_scale_factor" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "is_mobile" BOOLEAN NOT NULL DEFAULT false,
    "has_touch" BOOLEAN NOT NULL DEFAULT false,
    "is_built_in" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "viewports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitor_configs" (
    "id" UUID NOT NULL,
    "website_page_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "interval_minutes" INTEGER NOT NULL DEFAULT 60,
    "capture_config_hash" VARCHAR(64) NOT NULL,
    "full_page" BOOLEAN NOT NULL DEFAULT true,
    "wait_until" VARCHAR(32) NOT NULL DEFAULT 'networkidle',
    "timeout_ms" INTEGER NOT NULL DEFAULT 30000,
    "pixel_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.1,
    "diff_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.01,
    "expected_status_codes" INTEGER[] DEFAULT ARRAY[200]::INTEGER[],
    "required_keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "monitor_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitor_config_viewports" (
    "monitor_config_id" UUID NOT NULL,
    "viewport_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "monitor_config_viewports_pkey" PRIMARY KEY ("monitor_config_id","viewport_id")
);

-- CreateTable
CREATE TABLE "ignore_regions" (
    "id" UUID NOT NULL,
    "website_page_id" UUID NOT NULL,
    "viewport_id" UUID,
    "name" VARCHAR(120) NOT NULL,
    "selector" VARCHAR(1024),
    "x" INTEGER,
    "y" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ignore_regions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "screenshots" (
    "id" UUID NOT NULL,
    "website_page_id" UUID NOT NULL,
    "viewport_id" UUID NOT NULL,
    "monitoring_job_id" UUID,
    "storage_key" VARCHAR(1024) NOT NULL,
    "content_type" VARCHAR(128) NOT NULL DEFAULT 'image/png',
    "sha256" CHAR(64) NOT NULL,
    "byte_size" BIGINT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "captured_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "screenshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "baselines" (
    "id" UUID NOT NULL,
    "website_page_id" UUID NOT NULL,
    "viewport_id" UUID NOT NULL,
    "screenshot_id" UUID NOT NULL,
    "capture_config_hash" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "baseline_status" NOT NULL DEFAULT 'PENDING',
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejection_reason" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "baselines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visual_comparisons" (
    "id" UUID NOT NULL,
    "website_page_id" UUID NOT NULL,
    "viewport_id" UUID NOT NULL,
    "monitoring_job_id" UUID,
    "baseline_id" UUID,
    "actual_screenshot_id" UUID NOT NULL,
    "diff_screenshot_id" UUID,
    "result" "comparison_result" NOT NULL,
    "compared_pixels" BIGINT,
    "changed_pixels" BIGINT,
    "changed_ratio" DOUBLE PRECISION,
    "completed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visual_comparisons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "uptime_checks" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "website_page_id" UUID,
    "monitoring_job_id" UUID,
    "status" "check_status" NOT NULL,
    "http_status_code" INTEGER,
    "response_time_ms" INTEGER,
    "keyword_matched" BOOLEAN,
    "error_code" VARCHAR(120),
    "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uptime_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "domain_checks" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "monitoring_job_id" UUID,
    "domain" VARCHAR(253) NOT NULL,
    "lookup_source" "domain_lookup_source" NOT NULL,
    "status" "check_status" NOT NULL,
    "registrar" VARCHAR(255),
    "registered_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "error_code" VARCHAR(120),
    "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "domain_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate_checks" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "monitoring_job_id" UUID,
    "hostname" VARCHAR(253) NOT NULL,
    "status" "check_status" NOT NULL,
    "issuer" VARCHAR(512),
    "serial_number" VARCHAR(255),
    "not_before" TIMESTAMPTZ(6),
    "not_after" TIMESTAMPTZ(6),
    "error_code" VARCHAR(120),
    "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificate_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_windows" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "website_id" UUID,
    "website_page_id" UUID,
    "name" VARCHAR(160) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
    "recurrence" VARCHAR(512),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "maintenance_windows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "website_page_id" UUID,
    "type" "incident_type" NOT NULL,
    "severity" "incident_severity" NOT NULL DEFAULT 'WARNING',
    "status" "incident_status" NOT NULL DEFAULT 'OPEN',
    "title" VARCHAR(240) NOT NULL,
    "details" TEXT,
    "detected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledged_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_channels" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "created_by_id" UUID,
    "name" VARCHAR(160) NOT NULL,
    "provider" "notification_provider" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config_ciphertext" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "notification_channel_id" UUID,
    "incident_id" UUID,
    "monitoring_job_id" UUID,
    "status" "delivery_status" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "response_code" INTEGER,
    "error_code" VARCHAR(120),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitoring_jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "website_page_id" UUID,
    "type" "monitoring_job_type" NOT NULL,
    "status" "monitoring_job_status" NOT NULL DEFAULT 'QUEUED',
    "queue_name" VARCHAR(120) NOT NULL DEFAULT 'monitoring',
    "dedupe_key" VARCHAR(255),
    "scheduled_for" TIMESTAMPTZ(6) NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "error_code" VARCHAR(120),
    "error_summary" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "monitoring_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID,
    "actor_id" UUID,
    "action" VARCHAR(120) NOT NULL,
    "target_type" VARCHAR(120),
    "target_id" VARCHAR(128),
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(512),
    "details" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_expires_at_idx" ON "sessions"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "workspaces_slug_key" ON "workspaces"("slug");

-- CreateIndex
CREATE INDEX "workspace_memberships_user_id_role_idx" ON "workspace_memberships"("user_id", "role");

-- CreateIndex
CREATE INDEX "websites_workspace_id_status_idx" ON "websites"("workspace_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "websites_workspace_id_normalized_host_key" ON "websites"("workspace_id", "normalized_host");

-- CreateIndex
CREATE INDEX "website_pages_website_id_enabled_sort_order_idx" ON "website_pages"("website_id", "enabled", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "website_pages_website_id_normalized_url_key" ON "website_pages"("website_id", "normalized_url");

-- CreateIndex
CREATE UNIQUE INDEX "viewports_key_key" ON "viewports"("key");

-- CreateIndex
CREATE INDEX "viewports_is_built_in_key_idx" ON "viewports"("is_built_in", "key");

-- CreateIndex
CREATE UNIQUE INDEX "monitor_configs_website_page_id_key" ON "monitor_configs"("website_page_id");

-- CreateIndex
CREATE INDEX "monitor_configs_enabled_interval_minutes_idx" ON "monitor_configs"("enabled", "interval_minutes");

-- CreateIndex
CREATE INDEX "monitor_config_viewports_viewport_id_idx" ON "monitor_config_viewports"("viewport_id");

-- CreateIndex
CREATE INDEX "ignore_regions_website_page_id_enabled_idx" ON "ignore_regions"("website_page_id", "enabled");

-- CreateIndex
CREATE INDEX "ignore_regions_viewport_id_idx" ON "ignore_regions"("viewport_id");

-- CreateIndex
CREATE UNIQUE INDEX "screenshots_storage_key_key" ON "screenshots"("storage_key");

-- CreateIndex
CREATE INDEX "screenshots_website_page_id_viewport_id_captured_at_idx" ON "screenshots"("website_page_id", "viewport_id", "captured_at" DESC);

-- CreateIndex
CREATE INDEX "screenshots_monitoring_job_id_idx" ON "screenshots"("monitoring_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "screenshots_id_website_page_id_viewport_id_key" ON "screenshots"("id", "website_page_id", "viewport_id");

-- CreateIndex
CREATE UNIQUE INDEX "baselines_screenshot_id_key" ON "baselines"("screenshot_id");

-- CreateIndex
CREATE INDEX "baselines_website_page_id_viewport_id_status_created_at_idx" ON "baselines"("website_page_id", "viewport_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "baselines_approved_by_id_idx" ON "baselines"("approved_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "baselines_website_page_id_viewport_id_version_key" ON "baselines"("website_page_id", "viewport_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "baselines_screenshot_id_website_page_id_viewport_id_key" ON "baselines"("screenshot_id", "website_page_id", "viewport_id");

-- CreateIndex
CREATE INDEX "visual_comparisons_website_page_id_viewport_id_completed_at_idx" ON "visual_comparisons"("website_page_id", "viewport_id", "completed_at" DESC);

-- CreateIndex
CREATE INDEX "visual_comparisons_monitoring_job_id_idx" ON "visual_comparisons"("monitoring_job_id");

-- CreateIndex
CREATE INDEX "visual_comparisons_baseline_id_idx" ON "visual_comparisons"("baseline_id");

-- CreateIndex
CREATE INDEX "uptime_checks_website_id_checked_at_idx" ON "uptime_checks"("website_id", "checked_at" DESC);

-- CreateIndex
CREATE INDEX "uptime_checks_website_page_id_checked_at_idx" ON "uptime_checks"("website_page_id", "checked_at" DESC);

-- CreateIndex
CREATE INDEX "uptime_checks_monitoring_job_id_idx" ON "uptime_checks"("monitoring_job_id");

-- CreateIndex
CREATE INDEX "domain_checks_website_id_checked_at_idx" ON "domain_checks"("website_id", "checked_at" DESC);

-- CreateIndex
CREATE INDEX "domain_checks_domain_expires_at_idx" ON "domain_checks"("domain", "expires_at");

-- CreateIndex
CREATE INDEX "domain_checks_monitoring_job_id_idx" ON "domain_checks"("monitoring_job_id");

-- CreateIndex
CREATE INDEX "certificate_checks_website_id_checked_at_idx" ON "certificate_checks"("website_id", "checked_at" DESC);

-- CreateIndex
CREATE INDEX "certificate_checks_hostname_not_after_idx" ON "certificate_checks"("hostname", "not_after");

-- CreateIndex
CREATE INDEX "certificate_checks_monitoring_job_id_idx" ON "certificate_checks"("monitoring_job_id");

-- CreateIndex
CREATE INDEX "maintenance_windows_workspace_id_enabled_starts_at_ends_at_idx" ON "maintenance_windows"("workspace_id", "enabled", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "maintenance_windows_website_id_starts_at_ends_at_idx" ON "maintenance_windows"("website_id", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "maintenance_windows_website_page_id_starts_at_ends_at_idx" ON "maintenance_windows"("website_page_id", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "incidents_workspace_id_status_detected_at_idx" ON "incidents"("workspace_id", "status", "detected_at" DESC);

-- CreateIndex
CREATE INDEX "incidents_website_id_status_detected_at_idx" ON "incidents"("website_id", "status", "detected_at" DESC);

-- CreateIndex
CREATE INDEX "incidents_website_page_id_detected_at_idx" ON "incidents"("website_page_id", "detected_at" DESC);

-- CreateIndex
CREATE INDEX "notification_channels_workspace_id_enabled_provider_idx" ON "notification_channels"("workspace_id", "enabled", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "notification_channels_workspace_id_name_key" ON "notification_channels"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "notification_deliveries_status_next_attempt_at_idx" ON "notification_deliveries"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_workspace_id_created_at_idx" ON "notification_deliveries"("workspace_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notification_deliveries_notification_channel_id_created_at_idx" ON "notification_deliveries"("notification_channel_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "monitoring_jobs_status_scheduled_for_idx" ON "monitoring_jobs"("status", "scheduled_for");

-- CreateIndex
CREATE INDEX "monitoring_jobs_workspace_id_status_scheduled_for_idx" ON "monitoring_jobs"("workspace_id", "status", "scheduled_for");

-- CreateIndex
CREATE INDEX "monitoring_jobs_website_id_type_scheduled_for_idx" ON "monitoring_jobs"("website_id", "type", "scheduled_for" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "monitoring_jobs_queue_name_dedupe_key_key" ON "monitoring_jobs"("queue_name", "dedupe_key");

-- CreateIndex
CREATE INDEX "audit_logs_workspace_id_created_at_idx" ON "audit_logs"("workspace_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_target_type_target_id_created_at_idx" ON "audit_logs"("target_type", "target_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_memberships" ADD CONSTRAINT "workspace_memberships_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_memberships" ADD CONSTRAINT "workspace_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "websites" ADD CONSTRAINT "websites_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "websites" ADD CONSTRAINT "websites_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitor_configs" ADD CONSTRAINT "monitor_configs_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitor_config_viewports" ADD CONSTRAINT "monitor_config_viewports_monitor_config_id_fkey" FOREIGN KEY ("monitor_config_id") REFERENCES "monitor_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitor_config_viewports" ADD CONSTRAINT "monitor_config_viewports_viewport_id_fkey" FOREIGN KEY ("viewport_id") REFERENCES "viewports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ignore_regions" ADD CONSTRAINT "ignore_regions_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ignore_regions" ADD CONSTRAINT "ignore_regions_viewport_id_fkey" FOREIGN KEY ("viewport_id") REFERENCES "viewports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "screenshots" ADD CONSTRAINT "screenshots_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "screenshots" ADD CONSTRAINT "screenshots_viewport_id_fkey" FOREIGN KEY ("viewport_id") REFERENCES "viewports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "screenshots" ADD CONSTRAINT "screenshots_monitoring_job_id_fkey" FOREIGN KEY ("monitoring_job_id") REFERENCES "monitoring_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "baselines" ADD CONSTRAINT "baselines_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "baselines" ADD CONSTRAINT "baselines_viewport_id_fkey" FOREIGN KEY ("viewport_id") REFERENCES "viewports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "baselines" ADD CONSTRAINT "baselines_screenshot_id_website_page_id_viewport_id_fkey" FOREIGN KEY ("screenshot_id", "website_page_id", "viewport_id") REFERENCES "screenshots"("id", "website_page_id", "viewport_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "baselines" ADD CONSTRAINT "baselines_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visual_comparisons" ADD CONSTRAINT "visual_comparisons_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visual_comparisons" ADD CONSTRAINT "visual_comparisons_viewport_id_fkey" FOREIGN KEY ("viewport_id") REFERENCES "viewports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visual_comparisons" ADD CONSTRAINT "visual_comparisons_monitoring_job_id_fkey" FOREIGN KEY ("monitoring_job_id") REFERENCES "monitoring_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visual_comparisons" ADD CONSTRAINT "visual_comparisons_baseline_id_fkey" FOREIGN KEY ("baseline_id") REFERENCES "baselines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visual_comparisons" ADD CONSTRAINT "visual_comparisons_actual_screenshot_id_website_page_id_vi_fkey" FOREIGN KEY ("actual_screenshot_id", "website_page_id", "viewport_id") REFERENCES "screenshots"("id", "website_page_id", "viewport_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visual_comparisons" ADD CONSTRAINT "visual_comparisons_diff_screenshot_id_fkey" FOREIGN KEY ("diff_screenshot_id") REFERENCES "screenshots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uptime_checks" ADD CONSTRAINT "uptime_checks_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uptime_checks" ADD CONSTRAINT "uptime_checks_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uptime_checks" ADD CONSTRAINT "uptime_checks_monitoring_job_id_fkey" FOREIGN KEY ("monitoring_job_id") REFERENCES "monitoring_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "domain_checks" ADD CONSTRAINT "domain_checks_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "domain_checks" ADD CONSTRAINT "domain_checks_monitoring_job_id_fkey" FOREIGN KEY ("monitoring_job_id") REFERENCES "monitoring_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_checks" ADD CONSTRAINT "certificate_checks_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_checks" ADD CONSTRAINT "certificate_checks_monitoring_job_id_fkey" FOREIGN KEY ("monitoring_job_id") REFERENCES "monitoring_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_windows" ADD CONSTRAINT "maintenance_windows_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_windows" ADD CONSTRAINT "maintenance_windows_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_windows" ADD CONSTRAINT "maintenance_windows_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_channel_id_fkey" FOREIGN KEY ("notification_channel_id") REFERENCES "notification_channels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_monitoring_job_id_fkey" FOREIGN KEY ("monitoring_job_id") REFERENCES "monitoring_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_jobs" ADD CONSTRAINT "monitoring_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_jobs" ADD CONSTRAINT "monitoring_jobs_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_jobs" ADD CONSTRAINT "monitoring_jobs_website_page_id_fkey" FOREIGN KEY ("website_page_id") REFERENCES "website_pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "appearance_theme" AS ENUM ('LIGHT', 'DARK', 'SYSTEM');

ALTER TABLE "users"
ADD COLUMN "pending_email" VARCHAR(320),
ADD COLUMN "email_change_token_hash" CHAR(64),
ADD COLUMN "email_change_expires_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "users_pending_email_key" ON "users"("pending_email");
CREATE UNIQUE INDEX "users_email_change_token_hash_key" ON "users"("email_change_token_hash");

CREATE TABLE "user_settings" (
    "user_id" UUID NOT NULL,
    "visual_interval_minutes" INTEGER NOT NULL DEFAULT 60,
    "uptime_interval_minutes" INTEGER NOT NULL DEFAULT 5,
    "default_viewport_keys" TEXT[] NOT NULL DEFAULT ARRAY['desktop-default']::TEXT[],
    "visual_alert_percent" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "monitoring_timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
    "screenshot_full_page" BOOLEAN NOT NULL DEFAULT true,
    "screenshot_wait_until" VARCHAR(32) NOT NULL DEFAULT 'networkidle',
    "screenshot_timeout_ms" INTEGER NOT NULL DEFAULT 30000,
    "notification_event_preferences" "notification_event_type"[] NOT NULL DEFAULT ARRAY['WEBSITE_OFFLINE', 'WEBSITE_RECOVERED', 'VISUAL_CHANGE', 'KEYWORD_MISSING', 'DOMAIN_EXPIRING', 'DOMAIN_EXPIRED', 'SSL_EXPIRING', 'SSL_EXPIRED', 'SSL_INVALID', 'INCIDENT_RECOVERED']::"notification_event_type"[],
    "notification_cooldown_seconds" INTEGER NOT NULL DEFAULT 300,
    "notify_recovery" BOOLEAN NOT NULL DEFAULT true,
    "domain_expiry_reminder_days" INTEGER[] NOT NULL DEFAULT ARRAY[60, 30, 14, 7, 1],
    "certificate_expiry_reminder_days" INTEGER[] NOT NULL DEFAULT ARRAY[60, 30, 14, 7, 1],
    "theme" "appearance_theme" NOT NULL DEFAULT 'SYSTEM',
    "sidebar_collapsed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "user_settings_pkey" PRIMARY KEY ("user_id")
);

CREATE TABLE "user_settings_notification_channels" (
    "user_id" UUID NOT NULL,
    "notification_channel_id" UUID NOT NULL,
    CONSTRAINT "user_settings_notification_channels_pkey" PRIMARY KEY ("user_id", "notification_channel_id")
);

ALTER TABLE "websites"
ADD COLUMN "certificate_reminder_days" INTEGER[] NOT NULL DEFAULT ARRAY[60, 30, 14, 7, 1];

ALTER TABLE "notification_channel_websites"
ADD COLUMN "is_user_default" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "event_preferences_override" "notification_event_type"[] NOT NULL DEFAULT ARRAY[]::"notification_event_type"[],
ADD COLUMN "cooldown_seconds_override" INTEGER,
ADD COLUMN "notify_recovery_override" BOOLEAN;

CREATE INDEX "user_settings_notification_channels_notification_channel_id_idx" ON "user_settings_notification_channels"("notification_channel_id");

ALTER TABLE "user_settings"
ADD CONSTRAINT "user_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user_settings_notification_channels"
ADD CONSTRAINT "user_settings_notification_channels_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_settings"("user_id") ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "user_settings_notification_channels_notification_channel_id_fkey" FOREIGN KEY ("notification_channel_id") REFERENCES "notification_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "notification_channel_websites"
ADD CONSTRAINT "notification_channel_websites_cooldown_seconds_override_check" CHECK ("cooldown_seconds_override" IS NULL OR ("cooldown_seconds_override" >= 0 AND "cooldown_seconds_override" <= 86400));

ALTER TABLE "user_settings"
ADD CONSTRAINT "user_settings_visual_interval_minutes_check" CHECK ("visual_interval_minutes" IN (15, 30, 60, 180, 360, 720, 1440)),
ADD CONSTRAINT "user_settings_uptime_interval_minutes_check" CHECK ("uptime_interval_minutes" IN (1, 5, 10, 15, 30, 60)),
ADD CONSTRAINT "user_settings_visual_alert_percent_check" CHECK ("visual_alert_percent" >= 0 AND "visual_alert_percent" <= 100),
ADD CONSTRAINT "user_settings_screenshot_timeout_ms_check" CHECK ("screenshot_timeout_ms" >= 1000 AND "screenshot_timeout_ms" <= 120000),
ADD CONSTRAINT "user_settings_notification_cooldown_seconds_check" CHECK ("notification_cooldown_seconds" >= 0 AND "notification_cooldown_seconds" <= 86400);

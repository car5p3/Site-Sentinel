CREATE INDEX "monitoring_schedules_website_enabled_next_run_at_idx"
  ON "monitoring_schedules"("website_id", "enabled", "next_run_at");

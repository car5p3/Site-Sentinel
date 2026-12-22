# SiteSentinel database foundation

The first Prisma migrations create the tenancy and persistence foundation. Phase 3 adds USER/ADMIN roles, terms acknowledgement and hashed password-reset token fields; authentication uses the existing `Session` relation. Phase 4 adds website authorization records and persisted monitoring configuration. Phase 5 adds private screenshot object metadata, per-website quotas, in-flight reservations and orphan cleanup records. Monitoring checks, queue execution, notifications, screenshot capture and baseline workflows are still not implemented by the schema alone.

All database instants are `timestamptz(6)` and the infrastructure uses UTC. Relationships use foreign keys; workspace-owned configuration and results cascade with the workspace/website, while user references on retained operational records use `SET NULL` where applicable. Screenshot object keys are unique and refer to private S3-compatible objects; image bytes are never stored in PostgreSQL.

The migration adds a PostgreSQL partial unique index allowing at most one `APPROVED` baseline for each page, viewport and capture configuration hash. Prisma's schema DSL does not represent this partial index, so keep its SQL migration in sync with any future baseline key changes.

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : has
  USERS ||--o{ WORKSPACE_MEMBERSHIPS : joins
  WORKSPACES ||--o{ WORKSPACE_MEMBERSHIPS : contains
  WORKSPACES ||--o{ WEBSITES : owns
  USERS o|--o{ WEBSITES : creates
  WEBSITES ||--o{ WEBSITE_PAGES : contains
  WEBSITE_PAGES ||--o| MONITOR_CONFIGS : configures
  MONITOR_CONFIGS ||--o{ MONITOR_CONFIG_VIEWPORTS : selects
  VIEWPORTS ||--o{ MONITOR_CONFIG_VIEWPORTS : selected_for
  WEBSITE_PAGES ||--o{ IGNORE_REGIONS : excludes
  VIEWPORTS o|--o{ IGNORE_REGIONS : limits
  WEBSITE_PAGES ||--o{ SCREENSHOTS : captures
  WEBSITES ||--o{ SCREENSHOTS : owns
  USERS o|--o{ SCREENSHOTS : uploads
  VIEWPORTS ||--o{ SCREENSHOTS : sizes
  SCREENSHOTS o|--o| STORAGE_RESERVATIONS : commits
  WEBSITES ||--o{ STORAGE_RESERVATIONS : reserves
  WEBSITES o|--o{ ORPHANED_STORAGE_OBJECTS : accounts_for
  SCREENSHOTS ||--o| BASELINES : backs
  WEBSITE_PAGES ||--o{ BASELINES : versions
  VIEWPORTS ||--o{ BASELINES : captures_at
  USERS o|--o{ BASELINES : approves
  WEBSITE_PAGES ||--o{ VISUAL_COMPARISONS : compares
  VIEWPORTS ||--o{ VISUAL_COMPARISONS : compares_at
  BASELINES o|--o{ VISUAL_COMPARISONS : reference
  SCREENSHOTS ||--o{ VISUAL_COMPARISONS : actual_image
  SCREENSHOTS o|--o{ VISUAL_COMPARISONS : diff_image
  WEBSITES ||--o{ UPTIME_CHECKS : checks
  WEBSITE_PAGES o|--o{ UPTIME_CHECKS : checks_page
  WEBSITES ||--o{ DOMAIN_CHECKS : checks_domain
  WEBSITES ||--o{ CERTIFICATE_CHECKS : checks_certificate
  WORKSPACES ||--o{ MAINTENANCE_WINDOWS : schedules
  WEBSITES o|--o{ MAINTENANCE_WINDOWS : scopes
  WEBSITE_PAGES o|--o{ MAINTENANCE_WINDOWS : scopes_page
  WORKSPACES ||--o{ INCIDENTS : records
  WEBSITES ||--o{ INCIDENTS : affects
  WEBSITE_PAGES o|--o{ INCIDENTS : affects_page
  WORKSPACES ||--o{ NOTIFICATION_CHANNELS : configures
  USERS o|--o{ NOTIFICATION_CHANNELS : creates
  WORKSPACES ||--o{ NOTIFICATION_DELIVERIES : owns
  NOTIFICATION_CHANNELS o|--o{ NOTIFICATION_DELIVERIES : sends
  INCIDENTS o|--o{ NOTIFICATION_DELIVERIES : notifies
  WORKSPACES ||--o{ MONITORING_JOBS : schedules
  WEBSITES ||--o{ MONITORING_JOBS : monitors
  WEBSITE_PAGES o|--o{ MONITORING_JOBS : targets
  MONITORING_JOBS o|--o{ SCREENSHOTS : produces
  MONITORING_JOBS o|--o{ VISUAL_COMPARISONS : produces
  MONITORING_JOBS o|--o{ UPTIME_CHECKS : produces
  MONITORING_JOBS o|--o{ DOMAIN_CHECKS : produces
  MONITORING_JOBS o|--o{ CERTIFICATE_CHECKS : produces
  MONITORING_JOBS o|--o{ NOTIFICATION_DELIVERIES : triggers
  WORKSPACES o|--o{ AUDIT_LOGS : records
  USERS o|--o{ AUDIT_LOGS : acts
```

## Model notes

- `User.role` is restricted to `USER` or `ADMIN`; public registration always creates `USER`. `Session.tokenHash` stores only an HMAC-SHA-256 digest of the opaque cookie token. Reset token hashes and their expiry are nullable user fields and are cleared atomically after use.
- `Workspace` and `WorkspaceMembership` provide the tenant boundary for future authorization checks.
- `Website` now stores a recorded ownership/written-authorization acknowledgement and timestamp, description, timezone, and independent domain/certificate monitoring preferences. A workspace can register different root paths on the same host.
- `MonitorConfig` is page-scoped: visual, uptime and keyword flags and intervals are separate, with viewport selections, Pixelmatch thresholds, readiness and ignore selectors, and notification preference flags. These settings are persisted without creating `MonitoringJob` rows.
- Viewports include seeded desktop 1440×900, tablet 768×1024 and mobile 390×844 presets. Custom dimensions are bounded in the API and database by a 6,000,000 scaled-pixel budget.
- `Viewport` stores shared device presets; development seeding creates desktop, tablet and mobile presets only.
- `MonitorConfigViewport` models the many-to-many selection of screenshot viewports.
- `Baseline` stores version/status and a screenshot reference. Approval, rejection and rollback are future service operations.
- `Screenshot` stores the server-generated object key, website/page/viewport/job references, screenshot purpose, PNG dimensions, byte size, MIME type, SHA-256, capture time and optional storage deletion time. A composite foreign key ensures its page belongs to its website. An ordinary cleanup path protects baseline-purpose screenshots and any screenshot referenced by a baseline.
- `Website.storageQuotaBytes`, `StorageReservation` and `OrphanedStorageObject` support per-website storage accounting. Reservations serialize quota checks per website; orphan records retain quota accounting while failed object cleanup is retried. Provider objects remain in private S3-compatible storage, not database byte columns.
- The Phase 5 migration backfills screenshot website IDs from their page, adds screenshot size/dimension checks for new and old rows on future writes, and adds forward-only reservation/orphan tables. The existing partial unique approved-baseline index remains in place.
- `NotificationChannel.configCiphertext` is intentionally named to require application-layer encryption before storing credentials or webhook URLs.
- `MonitoringJob` is relational history/state only; BullMQ registration and workers are not part of this phase.

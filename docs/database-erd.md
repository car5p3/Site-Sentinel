# SiteSentinel database foundation

The Prisma schema and forward-only migrations represent application data through Phase 17: tenancy and authentication, monitoring configuration, private screenshot metadata, visual comparison and versioned baselines, uptime/domain/TLS results, schedules and queue history, incidents and timeline, notification outbox/delivery attempts, audit records and user preferences. Phase 21 adds deployment services without changing the application schema. Notification provider configuration is stored with authenticated encryption; sender adapters exist for SMTP, Slack, Discord and generic webhooks. Live provider credentials are not represented as verified here.

All database instants are `timestamptz(6)` and the infrastructure uses UTC. Relationships use foreign keys; workspace-owned configuration and results cascade with the workspace/website, while user references on retained operational records use `SET NULL` where applicable. Screenshot object keys are unique and refer to private S3-compatible objects; image bytes are never stored in PostgreSQL.

The migrations add PostgreSQL partial unique indexes allowing at most one `ACTIVE` baseline for each page, viewport and capture configuration hash, and at most one `PENDING` candidate for a screenshot/configuration pair. Prisma's schema DSL does not represent partial indexes, so keep the SQL migration in sync with baseline status or configuration key changes. Version numbers are unique within a page, viewport and capture configuration hash.

The Phase 13 migration also creates a partial unique index allowing one open or acknowledged incident per stable condition key. Incident event keys and notification outbox keys are unique; the worker additionally takes transaction-scoped advisory locks before updating a condition. These SQL uniqueness constraints are intentionally kept in the migration because Prisma's schema DSL does not represent partial indexes.

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : has
  USERS ||--|| USER_SETTINGS : configures
  USER_SETTINGS ||--o{ USER_SETTINGS_NOTIFICATION_CHANNELS : defaults_to
  NOTIFICATION_CHANNELS ||--o{ USER_SETTINGS_NOTIFICATION_CHANNELS : selected_by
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
  SCREENSHOTS ||--o{ BASELINES : backs
  WEBSITE_PAGES ||--o{ BASELINES : versions
  VIEWPORTS ||--o{ BASELINES : captures_at
  USERS o|--o{ BASELINES : approves
  WEBSITE_PAGES ||--o{ VISUAL_COMPARISONS : compares
  VIEWPORTS ||--o{ VISUAL_COMPARISONS : compares_at
  BASELINES o|--o{ VISUAL_COMPARISONS : reference
  USERS o|--o{ VISUAL_COMPARISONS : reviews
  SCREENSHOTS ||--o{ VISUAL_COMPARISONS : actual_image
  SCREENSHOTS o|--o{ VISUAL_COMPARISONS : diff_image
  WEBSITES ||--o{ UPTIME_CHECKS : checks
  WEBSITE_PAGES o|--o{ UPTIME_CHECKS : checks_page
  WEBSITES ||--o{ DOMAIN_CHECKS : checks_domain
  WEBSITES ||--o{ DOMAIN_REMINDER_EVENTS : prepares
  USERS o|--o{ DOMAIN_CHECKS : verifies
  USERS o|--o{ WEBSITES : verifies_expiry_for
  WEBSITES ||--o{ CERTIFICATE_CHECKS : checks_certificate
  WEBSITES ||--o{ CERTIFICATE_REMINDER_EVENTS : prepares
  WORKSPACES ||--o{ MAINTENANCE_WINDOWS : schedules
  WEBSITES o|--o{ MAINTENANCE_WINDOWS : scopes
  WEBSITE_PAGES o|--o{ MAINTENANCE_WINDOWS : scopes_page
  WORKSPACES ||--o{ INCIDENTS : records
  WEBSITES ||--o{ INCIDENTS : affects
  WEBSITE_PAGES o|--o{ INCIDENTS : affects_page
  USERS o|--o{ INCIDENTS : acknowledges
  USERS o|--o{ INCIDENTS : resolves
  INCIDENTS ||--o{ INCIDENT_TIMELINE_EVENTS : records
  USERS o|--o{ INCIDENT_TIMELINE_EVENTS : acts
  MONITORING_JOBS o|--o{ INCIDENT_TIMELINE_EVENTS : evidence
  VISUAL_COMPARISONS o|--o{ INCIDENT_TIMELINE_EVENTS : evidence
  SCREENSHOTS o|--o{ INCIDENT_TIMELINE_EVENTS : evidence
  UPTIME_CHECKS o|--o{ INCIDENT_TIMELINE_EVENTS : evidence
  DOMAIN_CHECKS o|--o{ INCIDENT_TIMELINE_EVENTS : evidence
  CERTIFICATE_CHECKS o|--o{ INCIDENT_TIMELINE_EVENTS : evidence
  INCIDENTS o|--o{ NOTIFICATION_OUTBOX_EVENTS : notifies
  WORKSPACES ||--o{ NOTIFICATION_OUTBOX_EVENTS : owns
  NOTIFICATION_OUTBOX_EVENTS o|--o{ NOTIFICATION_DELIVERIES : creates
  NOTIFICATION_DELIVERIES ||--o{ NOTIFICATION_DELIVERY_ATTEMPTS : attempts
  WORKSPACES ||--o{ NOTIFICATION_CHANNELS : configures
  USERS o|--o{ NOTIFICATION_CHANNELS : creates
  WORKSPACES ||--o{ NOTIFICATION_DELIVERIES : owns
  NOTIFICATION_CHANNELS o|--o{ NOTIFICATION_DELIVERIES : sends
  INCIDENTS o|--o{ NOTIFICATION_DELIVERIES : notifies
  WORKSPACES ||--o{ MONITORING_JOBS : schedules
  WEBSITES ||--o{ MONITORING_JOBS : monitors
  WEBSITE_PAGES o|--o{ MONITORING_JOBS : targets
  MONITORING_SCHEDULES o|--o{ MONITORING_JOBS : creates
  WORKSPACES ||--o{ MONITORING_SCHEDULES : configures
  WEBSITES ||--o{ MONITORING_SCHEDULES : monitors
  WEBSITE_PAGES o|--o{ MONITORING_SCHEDULES : targets
  VIEWPORTS o|--o{ MONITORING_SCHEDULES : captures_at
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
- `Workspace` and `WorkspaceMembership` provide the active tenant boundary used by API authorization guards and membership-scoped queries.
- `Website` now stores a recorded ownership/written-authorization acknowledgement and timestamp, description, timezone, and independent domain/certificate monitoring preferences. A workspace can register different root paths on the same host.
- `MonitorConfig` is page-scoped: visual, uptime and keyword flags and intervals are separate, with viewport selections, Pixelmatch thresholds, readiness and ignore selectors, and notification preference flags. These settings are persisted without creating `MonitoringJob` rows.
- `UptimeCheck` links a logical monitoring job to one page and stores HTTP status, response time, keyword outcome, sanitized redirect history and a classified failure. It never stores response bodies. `MAINTENANCE` records represent skipped check slots and are excluded from uptime percentages and downtime totals.
- `Incident` stores condition type, severity/state, stable condition key, first and latest detection, occurrence/failure counts, acknowledgement and resolution actors/times. The partial unique active-key index and transaction-scoped advisory lock suppress concurrent duplicates. Legacy incident enum values remain readable so historical rows are not overwritten.
- `IncidentTimelineEvent` stores system and user actions with deduped event keys and typed links to monitoring jobs, comparisons, screenshots and result records. `NotificationOutboxEvent` stores incident creation, recovery and reminder events in the same transaction as their incident/timeline writes. The worker publishes durable outbox rows to BullMQ and creates unique channel deliveries; `NotificationDeliveryAttempt` persists each retry generation and sanitized result.
- `DomainCheck` stores one lookup or manual verification per website/job with registrable domain, source (`RDAP`, `WHOIS`, `MANUAL`, `UNKNOWN`), status, registrar, registration/expiry dates, registry statuses, error and manual verifier/note. It stores parsed fields only; registry response bodies are discarded. A unique job/website index and domain-scoped transaction lock make queue retries idempotent and share recent registry results safely.
- `Website` stores the latest manual expiry and verification actor/time separately from automatic checks. `DomainReminderEvent` prepares configurable milestone events with a unique website/domain/expiry/milestone key; changing expiry cancels events for the superseded date. The notification sweep converts due reminders to deduplicated outbox events.
- `CertificateCheck` stores one TLS inspection per monitoring job and website: hostname, specific certificate status, issuer, subject, serial, SANs, validity window, days remaining at check time, fingerprint, TLS protocol, verification outcome/error and check time. A unique job/website index protects duplicate delivery. `CertificateReminderEvent` prepares deduplicated 60/30/14/7/1-day and expiry events; a changed `notAfter` cancels events for the old certificate expiry. The notification sweep converts due reminders to deduplicated outbox events.
- `MaintenanceWindow` scopes a one-time time range to a website or page. Checks executed in the window are recorded separately, do not open/update uptime incidents, and subtract overlapping maintenance time from downtime statistics. Uptime percentages use the ratio of successful non-maintenance checks to all non-maintenance checks in each window.
- Viewports include seeded desktop 1440×900, tablet 768×1024 and mobile 390×844 presets. Custom dimensions are bounded in the API and database by a 6,000,000 scaled-pixel budget.
- `Viewport` stores shared device presets; development seeding creates desktop, tablet and mobile presets only.
- `MonitorConfigViewport` models the many-to-many selection of screenshot viewports.
- `Baseline` stores a compatible page/viewport/capture-configuration version, screenshot reference, immutable capture configuration, approval/rejection notes and timestamps, approving user and previous version. A database partial unique index and transaction-scoped advisory lock protect the single active version. Restore creates a new active version that points to the current version it replaced.
- `Screenshot` stores the server-generated object key, website/page/viewport/job references, screenshot purpose, PNG dimensions, byte size, MIME type, SHA-256, capture time and optional storage deletion time. A composite foreign key ensures its page belongs to its website. An ordinary cleanup path protects baseline-purpose screenshots and any screenshot referenced by a baseline.
- `Website.storageQuotaBytes`, `StorageReservation` and `OrphanedStorageObject` support per-website storage accounting. Reservations serialize quota checks per website; orphan records retain quota accounting while failed object cleanup is retried. Provider objects remain in private S3-compatible storage, not database byte columns.
- The Phase 5 migration backfills screenshot website IDs from their page, adds screenshot size/dimension checks for new and old rows on future writes, and adds forward-only reservation/orphan tables. The Phase 8 migration preserves old baseline rows while renaming approved/superseded states to active/archived, backfills capture configuration from monitoring-job snapshots, and adds version, review and lineage constraints/indexes.
- `NotificationChannel.configCiphertext` stores provider settings encrypted with AES-256-GCM. API responses expose only safe summaries. Provider adapters use explicit SMTP/webhook destinations and store sanitized outcomes; tests use only local controlled receivers.
- `MonitoringSchedule` stores a stable schedule key, target, interval, IANA timezone, configuration snapshot/hash, generation, next/last run and enabled state. Website/page/viewport deletion cascades schedule rows. `MonitoringJob.monitoringScheduleId` is nullable and uses `SET NULL`, so job history can remain after a schedule is removed.
- `MonitoringJob` is durable relational job state; BullMQ registration is separate. Status, schedule time, execution timestamps/duration, attempt count, error, worker and retry lineage persist in PostgreSQL. A unique queue/dedupe key protects logical runs. Workers execute visual capture, separate per-viewport visual comparison, uptime, domain and certificate queues; BullMQ schedulers and database recovery restore work after application/worker restarts.
- `BackgroundJobRun` stores persistent scheduled notification/cleanup run type, status, dedupe key, schedule and execution timestamps, attempt, worker, records processed, reclaimed storage bytes and sanitized failure details. Cleanup runs do not hold tenant foreign keys because they process retention across workspaces.

# Environment variable reference

Use `.env.example` for local development, `.env.test.example` for the isolated test project, and `.env.production.example` as a production template. Templates contain example values, not production credentials. Keep actual files out of version control and use distinct credentials and databases per environment. This reference groups the variables by purpose; each template is authoritative for exact names, defaults and example formats.

## Application URLs and authentication

| Variables | Purpose |
| --- | --- |
| `NODE_ENV`, `COMPOSE_ENV`, `RELEASE_TAG` | Runtime and Compose environment selectors and immutable application image selector. |
| `WEB_ORIGIN`, `NEXT_PUBLIC_API_URL`, `API_INTERNAL_URL`, `WORKER_API_URL` | Browser origin and API addresses for browser, server and worker processes. |
| `API_HOST`, `API_PORT`, `API_TRUST_PROXY_HOPS` | API bind address, port and explicitly trusted reverse proxy depth. |
| `SESSION_SECRET` | HMAC key for session and password-recovery token digests. Use a unique random secret. |
| `API_RATE_LIMIT_REQUESTS`, `API_RATE_LIMIT_WINDOW_MS` | API request-rate limit window and maximum. |
| `MANUAL_CHECK_MAX_PER_WINDOW`, `MANUAL_CHECK_WINDOW_MS`, `MIN_MONITORING_INTERVAL_MINUTES` | Manual job rate and minimum recurring interval controls. |

## PostgreSQL and Redis

| Variables | Purpose |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DATABASE_URL` | Application database identity and connection. URL-encode reserved password characters. |
| `REDIS_PASSWORD`, `REDIS_URL`, `REDIS_MAXMEMORY` | Authenticated Redis connection and memory ceiling. Redis persistence and `noeviction` are defined by Compose. |
| `TEST_POSTGRES_DB`, `TEST_POSTGRES_USER`, `TEST_POSTGRES_PASSWORD`, `TEST_DATABASE_URL`, `TEST_REDIS_PASSWORD`, `TEST_REDIS_URL` | Separate test-only services. Database tooling refuses non-test database names. |

## Browser and worker

| Variables | Purpose |
| --- | --- |
| `WORKER_INTERNAL_TOKEN`, `BROWSER_SERVICE_TOKEN`, `BROWSER_PROXY_CONTROL_TOKEN` | Independent secrets for authenticated worker/API, worker/browser and browser/proxy control requests. |
| `BROWSER_SERVICE_URL` | Browser control service address. |
| `BROWSER_NAVIGATION_TIMEOUT_MS`, `BROWSER_CAPTURE_TIMEOUT_MS`, `BROWSER_DOM_STABLE_MS`, `BROWSER_DOM_STABILITY_TIMEOUT_MS`, `BROWSER_SCROLL_TIMEOUT_MS` | Bounded navigation, capture, DOM stability and page-scroll behavior. |
| `BROWSER_MAX_RESOURCE_REQUESTS`, `BROWSER_MAX_REQUEST_BYTES`, `BROWSER_PROXY_MAX_RESPONSE_BYTES` | Request count and transfer-size caps. |
| `WORKER_ID`, `VISUAL_CAPTURE_CONCURRENCY`, `VISUAL_COMPARISON_CONCURRENCY`, `UPTIME_CHECK_CONCURRENCY`, `DOMAIN_CHECK_CONCURRENCY`, `TLS_CHECK_CONCURRENCY`, `NOTIFICATION_DELIVERY_CONCURRENCY`, `PER_SITE_CONCURRENCY`, `SITE_CONCURRENCY_WAIT_MS`, `SITE_CONCURRENCY_LEASE_MS` | Worker identity and global/per-site concurrency controls. |

## Private object storage and retention

| Variables | Purpose |
| --- | --- |
| `S3_ENDPOINT`, `S3_PRESIGNED_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, `S3_ADMIN_PASSWORD` | Private S3-compatible storage connection, signing host and separate service administration credential. |
| `STORAGE_MAX_OBJECT_BYTES`, `STORAGE_MAX_IMAGE_WIDTH`, `STORAGE_MAX_IMAGE_HEIGHT`, `STORAGE_MAX_IMAGE_PIXELS`, `STORAGE_SIGNED_URL_TTL_SECONDS`, `STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES` | Upload/dimension bounds, signed URL lifetime and default per-website quota. |
| `SCREENSHOT_RETENTION_DAYS`, `DIFFERENCE_IMAGE_RETENTION_DAYS`, `TEMPORARY_OBJECT_RETENTION_HOURS`, `MONITORING_JOB_RETENTION_DAYS`, `STORAGE_CLEANUP_BATCH_SIZE` | Retention windows and bounded cleanup batch size. Baseline-linked screenshots are protected. |

## Email and notification encryption

| Variables | Purpose |
| --- | --- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME` | SMTP used for password recovery and channel messages. Password recovery uses global SMTP settings; channels may keep encrypted provider-specific settings. |
| `NOTIFICATION_ENCRYPTION_KEY` | Shared API/worker 32-byte AES-GCM key, encoded as 64 hex characters, for stored channel credentials. Back up securely; rotation requires a data migration. |

## VPS and Caddy

| Variables | Purpose |
| --- | --- |
| `DOMAIN`, `STORAGE_DOMAIN`, `ACME_EMAIL`, `CADDY_BIND_ADDRESS`, `CADDY_HTTP_PORT`, `CADDY_HTTPS_PORT` | Application and signed-storage HTTPS hostnames, ACME contact and public proxy bindings. |
| `BACKUP_DIR`, `BACKUP_UID`, `BACKUP_GID`, `BACKUP_LOCAL_RETENTION_DAYS`, `BACKUP_AGE_RECIPIENT`, `BACKUP_AGE_IDENTITY_FILE` | Encrypted local backup location, ownership/retention, age recipient, and optional restore-time identity path. Keep the private age identity off the routine server environment. |
| `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `RESTIC_AWS_ACCESS_KEY_ID`, `RESTIC_AWS_SECRET_ACCESS_KEY`, `RESTIC_KEEP_DAILY`, `RESTIC_KEEP_WEEKLY`, `RESTIC_KEEP_MONTHLY` | Optional encrypted off-host Restic repository, credentials and retention policy. |

## Secret handling

Generate independent random values with `openssl rand -hex 32` for URL-safe 32-byte secrets where required. Do not reuse credentials between Postgres, Redis, session signing, internal services, storage, notification encryption or backups. Keep `.env.production` mode `0600`, keep age identities away from the VPS, and use protected GitHub Environment secrets for optional deployment. See [secrets management](secrets-management.md) and the [VPS guide](deployment-vps-ubuntu.md).

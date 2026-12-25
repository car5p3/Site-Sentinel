# SiteSentinel

SiteSentinel is a self-hosted workspace for authorized website monitoring. Phases 1–14 provide the monorepo, authenticated monitoring, private screenshots, isolated visual capture and comparison, baselines, uptime/domain/TLS checks, scheduling, incidents and encrypted notifications. Phases 15–17 add database-backed analytics, administration and user settings. Phases 18–20 harden the application, refine the UI, and add testing/evaluation reports. Phase 21 provides production Docker images, a Caddy-fronted Compose stack, safe deployment and backup scripts, a VPS guide, and CI with a manually approved deployment path. Phase 22 consolidates the final requirement audit, local acceptance evidence, user/operator documentation and academic handover; external production checks remain explicit release gates.

## Requirements

- Node.js `^20.19`, `^22.12` or `>=24`; npm `>=10.2`.
- Docker Engine with the Compose plugin for local PostgreSQL, Redis and S3-compatible storage.
- For the database integration test, a separately configured test PostgreSQL service.

## Local setup

From the repository root in PowerShell:

```powershell
Copy-Item .env.example .env
Copy-Item .env.test.example .env.test
npm ci
npm run infra:up
npm run db:generate
npm run db:migrate:dev
npm run db:seed
```

`db:migrate:dev` prompts for a migration name when the schema has changes. To run Prisma Client generation and compile the shared database package separately, use `npm run db:generate` and `npm run db:build`.

`npm run infra:up` starts PostgreSQL, Redis, private SeaweedFS storage, Mailpit, the isolated browser service and its outbound proxy. After the database seed, run the web, API and capture worker in separate terminals:

```powershell
npm run dev:web
npm run dev:api
npm run dev:worker
```

The web app is at `http://localhost:3000`, API docs at `http://localhost:4000/api/docs`, liveness at `http://localhost:4000/api/v1/health` and API/database/Redis/storage readiness at `http://localhost:4000/api/v1/health/ready`. The local Mailpit inbox is at `http://localhost:8025`. The browser control service is bound only to `127.0.0.1:4080` in development; the policy proxy has no host port.

## Authentication and administration

- Open `/register` to create a USER account. Registration normalizes email, validates password strength, stores an Argon2id hash, records terms acknowledgement and creates a personal workspace. Clients cannot submit an administrator role.
- `/login` issues a seven-day opaque HTTP-only, SameSite=Lax cookie. Only an HMAC-SHA-256 digest of the session token is stored in PostgreSQL, keyed by `SESSION_SECRET`. Use HTTPS in production so the cookie is Secure. Rotating `SESSION_SECRET` revokes existing sessions and reset links.
- Password recovery is available at `/forgot-password` and `/reset-password`. Local reset messages appear in Mailpit. Requests return the same response whether or not an account exists.
- To create the first administrator, run `npm run admin:create` from a terminal attached to the intended database. The CLI prompts for credentials without placing the password in shell history and refuses to run after an administrator already exists.
- Unsafe API requests require the configured `WEB_ORIGIN`; CORS uses credentials. Authenticated server pages validate sessions against the API before rendering. The API also checks authorization for workspace and admin endpoints.

Configure `WEB_ORIGIN`, `NEXT_PUBLIC_API_URL`, `API_INTERNAL_URL`, `API_TRUST_PROXY_HOPS`, `SESSION_SECRET`, SMTP and storage variables from the relevant environment template. Storage uses `S3_ENDPOINT`, `S3_PRESIGNED_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_FORCE_PATH_STYLE`. Keep `S3_ADMIN_PASSWORD` separate from S3 API credentials. Image and retention controls are `STORAGE_MAX_OBJECT_BYTES`, `STORAGE_MAX_IMAGE_WIDTH`, `STORAGE_MAX_IMAGE_HEIGHT`, `STORAGE_MAX_IMAGE_PIXELS`, `STORAGE_SIGNED_URL_TTL_SECONDS`, `STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES`, `SCREENSHOT_RETENTION_DAYS`, `DIFFERENCE_IMAGE_RETENTION_DAYS`, `TEMPORARY_OBJECT_RETENTION_HOURS`, `MONITORING_JOB_RETENTION_DAYS` and `STORAGE_CLEANUP_BATCH_SIZE`. In production, point `S3_ENDPOINT` at the private Compose object store and `S3_PRESIGNED_ENDPOINT` at the Caddy HTTPS storage hostname routed to that store. The production API rejects missing storage credentials. Configure a real SMTP relay before enabling password recovery for real users.

## Websites and monitoring configuration

- Open `/websites` to search, filter, page through, pause, resume or remove workspace websites. `/websites/new` guides an authorized user through website details, manually entered pages and configuration.
- `/websites/[id]` manages pages within the exact authorized origin and root path. `/websites/[id]/settings` configures each page independently, website-level domain/SSL preferences, timezone, maintenance windows, built-in viewport presets and resource-bounded custom dimensions.
- Website creation requires the owner/written authorization acknowledgement. The acknowledgement record and timestamp are stored. Changing the authorized root requires confirmation again; existing pages must remain in the new scope.
- Page configuration is stored per page. `Run Visual Check` queues an explicit BullMQ job and captures the selected viewports; it does not start recurring monitoring.
- `/uptime` and each website detail page show real HTTP/HTTPS check history. `Run Uptime Check` queues a lightweight request through a dedicated BullMQ worker; the worker does not launch Chromium. Response bodies are held only up to the configured keyword-read limit and are never persisted. Three consecutive failed logical checks open one outage, and the next successful check resolves it.
- URLs must use HTTP(S), standard ports and public DNS results. The API validates registration and queue requests. The browser validates navigation and subresources, while the restricted egress proxy re-resolves and pins each HTTP request or HTTPS tunnel and rejects non-public DNS results, unauthorized origins and unsafe ports. The browser container can reach only that proxy for outbound connections.
- One-time maintenance windows are persisted in UTC with an IANA timezone. A check that starts inside an enabled window is recorded as `MAINTENANCE`, does not open or update an outage, and is excluded from uptime check percentages and downtime totals. Uptime percentages use successful non-maintenance checks divided by all non-maintenance checks in the selected window. Recurring monitoring is materialized from configured intervals by the persistent Phase 12 schedulers; recurring maintenance-window rules are not supported.

PostgreSQL and Redis are available to local processes on `127.0.0.1:5432` and `127.0.0.1:6379`. The authenticated S3 API is bound to `127.0.0.1:8333`; storage administration and internal component ports are not published. Check service health with `docker compose -f compose.yaml -f compose.dev.yaml ps`.

## Private screenshot storage

- The `@sitesentinel/storage` package wraps the AWS S3 SDK and targets the private SeaweedFS S3 API configured by Phase 2. It can target another S3-compatible provider through configuration; no external provider is required.
- The API stores only PNG objects. It validates chunk checksums, the compressed pixel stream, dimensions and decoded pixel bounds before upload. Defaults are 20 MiB, 4096 × 8192 pixels and 6,000,000 total pixels.
- The server generates object keys beneath a user, website, page and viewport namespace, with separate `screenshots`, `baselines`, `differences` and `processing` paths. API clients never provide storage keys and buckets remain private.
- `GET /api/v1/websites/:websiteId/storage-usage` returns stored, reserved, orphaned and available bytes. `PATCH /api/v1/websites/:websiteId/storage-quota` changes a quota from 100 MiB through 1 TiB for workspace owners and admins. New websites receive the configured 5 GiB default.
- `GET /api/v1/websites/:websiteId/screenshots/:screenshotId` returns safe metadata; `GET .../download-url` returns a signed URL after membership and record ownership checks. Signed URLs default to 60 seconds and cannot exceed 300 seconds. `DELETE .../screenshots/:screenshotId` is idempotent and rejects baseline objects.
- Screenshot metadata, checksums and byte counts live in PostgreSQL; image bytes do not. Uploads reserve quota before writing an object. A failed database write triggers object deletion; failed compensation is recorded in `orphaned_storage_objects` for retry. Retention deletion is safe to repeat.
- Website and page removal also cleans their object keys before PostgreSQL cascades metadata. The operation holds the website lock, rejects active upload reservations and leaves database rows intact when the object store is unavailable.
- Ordinary screenshots and difference images default to 30 days, processing objects to 24 hours, and completed monitoring job rows to 90 days. Baseline purpose objects and any screenshot referenced by a baseline are protected. Daily cleanup is scheduled by the Phase 12 worker and records counts and reclaimed bytes; baseline-linked screenshots remain protected.
- The trusted worker uploads PNG bytes to an HMAC-authenticated internal API route. The route checks the active capture job, selected viewport and final URL scope before using `ScreenshotStorageService`; no public arbitrary-key upload endpoint exists.

## Manual visual capture

- On `/websites/[id]`, choose one or more viewports for a configured page and select **Run Visual Check**. The API returns a job ID immediately; the worker calls the browser service and persists real PNG objects and capture metadata. The page polls job status and shows a private preview link, capture history and classified failures.
- Browser work runs in `apps/browser` using the Playwright 1.66.1 Chromium image pinned to the matching Playwright package version. Each capture gets a new isolated context, fixed `en-US` locale, configured timezone, scale factor 1, light color scheme, reduced motion, disabled animations, hidden caret, bounded font/DOM/lazy-load waits and PNG dimension/file-size caps.
- The browser receives only its HMAC service token and temporary proxy session control secret. It has no database, Redis or object-storage credentials. `compose.capture.yaml` gives it a dedicated bridge and an enforced output firewall; only a separate proxy with per-capture credentials can connect to public targets. In local development the browser control port is loopback-bound. In production the proxy and browser have no public binding; the current host-run worker can reach the browser only through a loopback mapping.
- The proxy and browser fail closed if their tokens, DNS checks, network proxy or firewall setup are unavailable. The proxy permits only standard public HTTP/HTTPS destinations and the registered website origin. Browser requests are limited to GET/HEAD and an explicit page scope; there is no crawler, login bypass, bot protection bypass or vulnerability scan.
- Add the capture secrets and limits from `.env.example` or `.env.production.example`: the browser service token, proxy-control token and worker-to-API token must each be unique 32-character-or-longer secrets. Compose supplies the proxy address inside the browser network.
- The worker compares each captured viewport against the active baseline matching its page, viewport and capture configuration. A first capture or changed capture result creates a pending review candidate. Without a matching active baseline, the persisted result is `NO_BASELINE`; captures are never promoted automatically.

## Visual comparison

- `@sitesentinel/visual-comparison` uses pinned Pixelmatch 5.3.0 and PNGJS 7.0.0. Per-page pixel sensitivity defaults to `0.10`; the separately configured alert threshold defaults to `0.5%`. Anti-aliased pixels are excluded from change counts.
- Comparisons record total, compared, ignored and changed pixels; percentage changed; elapsed time; applied thresholds; result; and clustered affected-region boxes. Dynamic selector masks are captured as bounded pixel rectangles and removed from the comparison denominator.
- Different image dimensions return `SIZE_MISMATCH` without resizing either source. Invalid, corrupt and fully masked inputs return `COMPARISON_FAILED` with a stable error classification.
- Comparisons with changed pixels save a transparent difference image and a highlighted overlay in private storage. The website detail panel displays the comparison summary and uses the existing authorized short-lived screenshot URLs to preview either artifact.
- Results above the alert threshold publish durable `visual-comparison-events` jobs. The incident pipeline deduplicates visual incidents, records their timeline and writes a transactional notification outbox event.
- `/baselines` supports candidate approval/rejection, compatible version history and restore as a new active version. `/visual-changes` lists filterable comparison history, and `/comparisons/[id]` provides side-by-side, slider, difference and overlay views with zoom, pan, fullscreen and review controls. Approval transitions and review actions are recorded in the workspace audit log.

## Notifications

- `/notifications` lets workspace writers add, edit, enable, disable and remove SMTP email, Slack incoming webhook, Discord webhook and generic HTTP webhook channels. Each channel can target selected websites and incident event types and has a configurable cooldown. Channel updates can replace saved secrets; leaving a secret field empty keeps its encrypted value. Use the SMTP credential removal checkbox to clear saved SMTP authentication. For generic webhook headers, leave the editor blank to preserve saved values or enter `{}` to clear them.
- Set `NOTIFICATION_ENCRYPTION_KEY` before creating channels. Generate one with `openssl rand -hex 32`, keep it in the private environment file, and use the same key in API and worker processes. AES-256-GCM authenticated encryption protects each channel configuration. The API returns only safe summaries and configured/not-configured flags. Keep the key backed up securely; changing it without an explicit re-encryption procedure makes existing channel configurations unreadable.
- Configure email through the channel form with the SMTP host, port, TLS setting, sender, recipient and optional paired username/password. The worker resolves and pins a public SMTP destination; standard SMTP ports 25, 465 and 587 are allowed. Local development can use the included Mailpit receiver at `127.0.0.1:1025` (use host `mailpit` from the Compose worker network). Password recovery continues using the separate global `SMTP_*` settings.
- Slack and Discord channels require their official incoming webhook host on HTTPS port 443. Generic webhooks must use a public HTTP/HTTPS destination on standard ports. Production `WEB_ORIGIN` must use HTTPS. The worker re-resolves and pins destinations, blocks internal, loopback, link-local and reserved addresses, verifies TLS, limits provider timeouts and does not follow redirects. Webhook URLs, custom headers and SMTP credentials are encrypted at rest and never returned to the frontend or written to logs.
- Incident creation, recovery and expiry reminders enter the durable notification outbox. Deliveries are deduplicated per outbox event and channel, filtered by website and event preference, and cooldown-suppressed when a matching event was recently pending, sent or failed. BullMQ retries temporary failures with bounded exponential backoff; invalid provider configuration is marked failed. Delivery attempts and sanitized failure codes remain in history, and workspace writers can request a manual retry for a failed delivery.
- **Test send** is an explicit action and queues one real message to the configured destination. It is not triggered while loading or saving settings. For local testing, configure Mailpit as a channel and inspect `http://localhost:8025`. Worker automated tests use a local SMTP catcher and loopback webhook receiver through test-only injected resolvers. No external notification was sent as part of development or automated tests. Perform final live verification only after configuring an authorized real destination and intentionally pressing **Test send**.
- Keep real provider credentials out of source control and logs. Store channel credentials in the encrypted channel configuration, not `.env`. Keep `NOTIFICATION_DELIVERY_CONCURRENCY` at the default 5 initially; tune it only after observing provider rate limits and worker capacity.

Stop development services without deleting persistent data:

```powershell
npm run infra:down
```

The command intentionally does not remove named volumes.

## Testing

Run repository lint, TypeScript checks, unit/integration suite and production builds:

```powershell
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run demo:acceptance
npm run build
```

Install the Playwright-managed Chromium before running the local browser engine tests if needed:

```powershell
npm exec --workspace @sitesentinel/browser -- playwright install chromium
```

The database and API integration tests use separate local test PostgreSQL and Redis services. Test migration and test setup refuse a database name other than the configured `*_test` name:

```powershell
npm run infra:up:test
npm run test:integration
npm run infra:down:test
```

Tests use unique account/workspace fixtures and do not drop schemas or remove volumes. API integration tests exercise registration, login, session expiry and revocation, role and workspace access, rate limiting, Origin-based CSRF checks, password reset and private storage ownership/retention behavior. Storage integration uploads a generated PNG to the isolated test SeaweedFS service and verifies download, metadata, deletion and signed URL expiry. The reset email sender is replaced by a test capture; notification worker tests use local SMTP/webhook receivers and do not contact real provider services.

## Environment separation

- **Development:** copy `.env.example` to `.env`. Its credentials are local-only examples. `compose.dev.yaml` publishes infrastructure ports only on loopback.
- **Test:** copy `.env.test.example` to `.env.test`. It uses a separate Compose project, PostgreSQL volume and host ports 5433/6380. Never point test commands at production data.
- **Staging:** use separate staging values and credentials in an ignored `.env.staging`, set `COMPOSE_ENV=staging`, and use `compose.yaml` with `compose.production.yaml` and `compose.capture.yaml`.
- **Production:** copy `.env.production.example` to a private `.env.production`, set unique random credentials (URL-encode reserved characters in database/Redis URLs), and replace the example host/origin. Compose publishes no database, Redis, S3 or storage administration ports.

Production now runs the web app, API, worker, isolated browser and egress proxy, PostgreSQL, Redis, private object storage, Caddy and a one-shot migration service. Only Caddy publishes 80/443 TCP and UDP 443; persistent PostgreSQL, Redis, object storage and Caddy certificate/config volumes are named and environment-scoped. The supported VPS setup, firewall, secret, CI protection, health, update, rollback, backup and restore procedures are in the [Ubuntu VPS deployment guide](docs/deployment-vps-ubuntu.md). Do not use development Compose files on the production host.

## Storage choice

The object-store service uses the pinned `chrislusf/seaweedfs:4.58` image. SeaweedFS provides the S3-compatible API and is designed for self-hosted operation, including a single-node deployment. The `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` values configure a private authenticated bucket; `S3_ADMIN_PASSWORD` protects its administration interface. Only the S3 API is exposed to a developer's loopback interface, and production has no host binding. See the [SeaweedFS project](https://github.com/seaweedfs/seaweedfs) and its [single-node documentation](https://github.com/seaweedfs/seaweedfs/wiki/Quick-Start-with-weed-mini).

## Guides and handover

- [Installation](docs/installation.md)
- [Local development](docs/local-development.md)
- [Environment variable reference](docs/environment-reference.md)
- [API reference](docs/api-reference.md) and live Swagger at `/api/docs`
- [Monitoring workflows](docs/monitoring-workflows.md)
- [Visual comparison algorithm](docs/visual-comparison-algorithm.md)
- [User manual](docs/user-manual.md)
- [Administrator manual](docs/administrator-manual.md)
- [Backup and restore](docs/backup-restore.md)
- [Known limitations](docs/known-limitations.md) and [future improvements](docs/future-improvements.md)
- [Final testing and acceptance report](docs/testing/final-acceptance-report.md)
- [Repeatable acceptance demonstration](docs/testing/final-acceptance-demo.md)
- [Academic handover](docs/academic-handover/README.md)

## Architecture and continuation

- [Architecture and isolation plan](docs/architecture.md)
- [Database model and ER diagram](docs/database-erd.md)
- [Project progress and verified work](docs/PROJECT_PROGRESS.md)
- [Security architecture](docs/security-architecture.md)
- [Threat model](docs/threat-model.md)
- [OWASP checklist](docs/owasp-checklist.md)
- [Secrets management](docs/secrets-management.md)
- [Production security checklist](docs/production-security-checklist.md)
- [Incident response guide](docs/incident-response.md)
- [Ubuntu VPS deployment and recovery guide](docs/deployment-vps-ubuntu.md)

Before implementing future phases, read `AGENTS.md` and `docs/PROJECT_PROGRESS.md`. Production deployment remains an operator-reviewed activity; no workflow deploys automatically, and no live host is contacted by local validation.

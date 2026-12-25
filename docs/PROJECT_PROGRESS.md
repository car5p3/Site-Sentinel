# SiteSentinel project progress

Last updated: 2026-12-25

## Current status

- Phases 1–22: implemented; Phase 22 local final verification and documentation are complete. Local checks and the Phase 21 production-like Compose review are evidence for this workspace only, not a production-readiness certification.
- Phase 22 status: completed with known acceptance gaps. The full requirement traceability matrix and exact command results are in [final acceptance report](testing/final-acceptance-report.md).
- No live VPS, external provider, customer website or public registry was contacted. No database reset or persistent volume removal was performed.

## Current implementation

- Architecture: npm workspaces with Next.js App Router, NestJS, Prisma/PostgreSQL, Redis/BullMQ, an isolated Playwright browser and outbound proxy, Pixelmatch comparison, private S3-compatible SeaweedFS storage, Docker Compose and Caddy.
- Frontend: account flows, a responsive authenticated workspace, database-backed analytics, website/page/viewports/settings, visual changes and comparison viewer, baselines, uptime, domain and TLS, incidents, notifications, monitoring history, account settings and administrator management. Data views use real APIs and expose loading, empty and error states. Focused component/API coverage exists; the complete authenticated UI-to-worker lifecycle remains an explicit acceptance gap.
- API and authorization: cookie-backed server sessions, USER/ADMIN roles, workspace membership checks, per-resource ownership, validated DTOs, audit history and authenticated internal worker routes. Swagger is available at `/api/docs` in non-production.
- Monitoring: scheduled Playwright screenshots per page/viewport, Pixelmatch comparisons and private diff artifacts; versioned baseline approval/rejection/rollback; lightweight HTTP/keyword checks; RDAP with trusted WHOIS fallback/manual domain dates; TLS certificate inspection; deduplicated incidents and notification outbox.
- Background processing: persistent BullMQ schedules and job history, idempotency, bounded retry/recovery, per-site concurrency, notification delivery and scheduled retention. User-configured timezones and one-time maintenance windows are represented in the schedule/check records.
- Security/storage: public-destination validation, DNS pinning and browser egress isolation; authenticated encryption for notification secrets; signed private screenshot access and quota/retention checks. No customer website is contacted by the final controlled demo.
- Deployment: pinned multi-stage images for web/API/worker/browser/proxy/Caddy/migration/backup, private named Compose data volumes, Caddy HTTPS routing, protected manual CI deployment and the Ubuntu VPS guide. A local production-like stack started successfully; no VPS deployment occurred.
- Database: 19 forward-only Prisma migrations are present. Latest test integration run found no pending migrations in the guarded `sitesentinel_test` database. Phase 22 makes no schema change.

## API documentation and setup

The current route inventory and authorization notes are in [API reference](api-reference.md); Swagger is generated from controller DTOs and is served at `/api/docs` outside production. Environment variables are inventoried in [environment reference](environment-reference.md).

- First installation: [installation guide](installation.md).
- Local services, commands and test safety: [local development guide](local-development.md).
- Operations: [VPS deployment guide](deployment-vps-ubuntu.md), [backup and restore guide](backup-restore.md), [administrator manual](administrator-manual.md) and [incident response](incident-response.md).
- User workflows and monitoring semantics: [user manual](user-manual.md), [monitoring workflows](monitoring-workflows.md) and [visual comparison algorithm](visual-comparison-algorithm.md).
- Security: [security architecture](security-architecture.md), [threat model](threat-model.md), [OWASP checklist](owasp-checklist.md), [production checklist](production-security-checklist.md) and [secrets guide](secrets-management.md).

## Known limitations and release gates

- The 80% Phase 20 core unit coverage target was not met: measured statement coverage was 64.69% and branch coverage 53.61%. See the Phase 20 coverage reports.
- The acceptance suite combines real local Playwright captures, API/database integration tests and focused worker/provider tests. It does not yet drive one signed-in browser session through the complete UI → API → worker → private storage → baseline → incident → notification lifecycle. Those results are not presented as one end-to-end acceptance pass.
- Email, Slack, Discord and generic webhook adapters are exercised with local SMTP/webhook receivers and payload tests. No real provider credentials or external destinations have been verified.
- Production Docker images and a local production-like stack passed, but DNS/ACME, a real Ubuntu firewall/kernel/seccomp policy, a live signed screenshot against a production bucket, sustained VPS capacity and a live rollback remain unverified.
- Production-format encrypted backup/restore and off-host Restic verification remain open because `age` and `restic` are unavailable in the development environment. Test-only restore rehearsal results are reported separately.
- `npm ci` reports 27 dependency audit findings (19 moderate, 8 high) and blocks five install scripts outside the existing allowlist. No automated audit fix was applied. Reassess compatible dependency updates before release.
- This project must not be described as production-ready until those external checks and the end-to-end/coverage gaps are closed or explicitly accepted by the deployment operator.

## Phase 6 completion record (2026-12-22)

### Completed functionality

- Added `apps/browser` as an isolated Playwright 1.66.1 capture service, using the matching pinned `mcr.microsoft.com/playwright:v1.66.1-noble` image and bundled Chromium. Installed fonts and deterministic locale, timezone, color-scheme, motion, animation, caret, PNG and device-scale settings make captures repeatable.
- Each capture uses a fresh browser context and page. Capture supports configured presets/custom viewports, full-page or viewport screenshots, readiness selectors, bounded font/DOM/lazy-scroll waits, configured selector masks and authorized consent-banner handling. Navigation/capture timeouts, request counts, payload sizes, dimensions and total pixels are bounded; contexts and pages are closed on both success and failure.
- Added authenticated HMAC browser control and a separate authenticated egress proxy. The proxy validates and pins DNS answers, limits requests to the authorized origin and HTTP(S), constrains redirects/subresources and caps responses. The Playwright request filter applies the shared exact-origin/path authorization check to every main-frame and subresource request. Browser-container firewall rules permit outbound connections only through the proxy. Compose gives the browser no database, Redis or S3 credentials. Docker runtime verification found the service and Chromium running as UID 1000; the browser endpoint is bound to `127.0.0.1:4080` in both host-run development and production layouts.
- Added a BullMQ `visual-capture` queue and worker. The authenticated API enqueues manual jobs and returns HTTP 202 with a job identifier; the worker rechecks website/page scope, requests captures outside the API process, persists PNGs through the Phase 5 storage API, and records job status, duration, dimensions, configuration, timestamps and classified failures. Retry and queued-job recovery are included.
- Added website-detail controls for manual capture, viewport selection, live job status, last capture time, signed private preview, recent history, failure detail and retry. The first capture is stored as an ordinary screenshot and is available for a future baseline-review phase; it is not represented as an approved baseline or a visual comparison.
- Added controlled capture fixtures for static content, time-dependent content, animations, lazy-loaded assets, scoped-path escape attempts and differing page heights, plus repeatability and failure-handling tests. Worker unit tests cover screenshot persistence and classified final failures; frontend tests cover queueing, failure retry, preview and signed-URL refresh.

### Database changes

- Added forward-only migration `20261222120000_visual_capture_jobs` for consent-banner selectors and monitoring-job requester/configuration/duration fields, plus a unique screenshot constraint for a monitoring job, page and viewport.
- No production database was reset. The migration was applied to the separately configured test database during integration verification, with no pending migration afterward.

### API endpoints

- `POST /api/v1/websites/:websiteId/pages/:pageId/visual-checks` — authorized manual enqueue; returns HTTP 202 and the job ID.
- `GET /api/v1/websites/:websiteId/pages/:pageId/visual-checks` — authorized recent capture history and screenshot metadata.
- `POST /api/v1/internal/worker/visual-captures/:jobId/screenshots/:viewportId` — HMAC-authenticated internal upload for an active configured job. It is not a frontend/session upload endpoint.
- Browser control is separately HMAC-authenticated and is not publicly published. No browser control route is added to the public API.

### New dependencies

- No new runtime dependency was required for Phase 6. Pinned development-only `jest`, `ts-jest` and `@types/jest` dependencies were added to the worker workspace for processor unit tests. Capture uses the existing pinned Playwright dependency and BullMQ, Prisma and storage packages.

### Environment variables

- Capture service/worker configuration: `BROWSER_SERVICE_URL`, `BROWSER_SERVICE_TOKEN`, `BROWSER_PROXY_CONTROL_TOKEN`, `BROWSER_PROXY_MAX_RESPONSE_BYTES`, `BROWSER_NAVIGATION_TIMEOUT_MS`, `BROWSER_CAPTURE_TIMEOUT_MS`, `BROWSER_DOM_STABLE_MS`, `BROWSER_DOM_STABILITY_TIMEOUT_MS`, `BROWSER_SCROLL_TIMEOUT_MS`, `BROWSER_MAX_RESOURCE_REQUESTS`, `BROWSER_MAX_REQUEST_BYTES`, `WORKER_INTERNAL_TOKEN`, `WORKER_API_URL`, plus the existing Redis/API settings. Compose injects `BROWSER_HTTP_PROXY` only into the browser service.
- Keep the browser and proxy tokens unique, private and at least 32 characters. `BROWSER_SERVICE_TOKEN`, `BROWSER_PROXY_CONTROL_TOKEN` and `WORKER_INTERNAL_TOKEN` must not be exposed to frontend code. Exact defaults and templates are listed in `.env.example`, `.env.test.example` and `.env.production.example`.

### Setup and manual verification

1. Copy `.env.example` to `.env` and configure unique local secrets.
2. Run `npm ci`, `npm run infra:up`, `npm run db:generate` and `npm run db:migrate:dev`.
3. Start API, worker and web in separate PowerShell terminals with `npm run dev:api`, `npm run dev:worker` and `npm run dev:web`.
4. Register/sign in, create a website covered by ownership or written authorization, add an explicit page and select viewports. Open its detail page, run a visual check, and inspect status, screenshot preview and history. A failed capture includes a classified detail and can be retried.
5. For runtime checks, use `docker compose --env-file .env.example -f compose.yaml -f compose.dev.yaml -f compose.capture.yaml ps`. Browser control is local at `http://127.0.0.1:4080/healthz`; the egress proxy has no published host port. Do not use Compose volume-removal/reset commands against persistent environments.

### Verification results

- `npm ci`: passed from the lockfile. npm reported 27 audit findings (19 moderate, 8 high); install scripts for `@parcel/watcher`, `@scarf/scarf`, `esbuild` and `msgpackr-extract` remain unapproved.
- `npm run lint`: passed.
- `npm run typecheck`: passed across workspaces.
- `npm test`: passed — API 24/24, browser/Playwright 12/12, web 9/9, worker 2/2 and storage 12/12. A non-fatal Windows Node assertion appeared during Playwright egress tests; the suite exited successfully.
- `npm run test:integration`: passed — SeaweedFS storage 1/1, database 1/1 and API 24/24. The visual-capture migration applied to the test database; no reset command or volume deletion was used.
- `npm run build`: passed for Prisma/database, monitoring, storage, API, web, worker and browser workspaces.
- Development and production Compose `config --quiet`: passed. Running development Compose reported PostgreSQL, Redis, object storage, browser and proxy healthy. `http://127.0.0.1:4080/healthz` and the proxy's internal `/healthz` each returned HTTP 200. Docker process inspection showed Node and Chromium at UID 1000. Browser environment-name inspection confirmed no database, Redis or S3 credentials; environment values were not printed.
- Production Compose inspection showed no published ports for PostgreSQL, Redis, object storage or the proxy; browser control is bound to host loopback only. The capture overlay has no public control interface.
- GitHub Actions was not run remotely. Full API → BullMQ worker → browser → storage E2E against an authorized public website was not run; controlled browser fixtures and component/API/integration paths were tested separately. Remote Linux VPS firewall and production deployment behavior remain unverified.

### Known limitations and next phase

- Pixelmatch comparison, approved baseline review, rejection, versioning and rollback are not implemented. A successful screenshot is a stored capture only. Automatic recurring capture scheduling is also not implemented.
- Production API/web/worker release containers, Caddy routing and a private-network migration runner remain deployment work. Browser/proxy enforcement was exercised on Docker Desktop, not on the target Linux VPS.
- Next recommended phase: Phase 7 — visual comparison and baseline candidate lifecycle. Keep baseline approval explicit, preserve approved versions, and do not infer defect causes or automatically change monitored websites.

## Independent verification of Phase 6 (2026-12-22)

The original Phase 6 requirements were compared against browser, proxy, worker, API, Prisma, frontend and Compose code. Existing Phase 1–5 behavior was rechecked with the full workspace tests, integration tests and builds. The audit preserved existing data and persistent volumes and did not start Phase 7.

| Original requirement | Result | Actual evidence and limits |
| --- | --- | --- |
| Isolated browser: pinned Playwright/Chromium, fonts, non-root, sandbox, resource bounds and no infrastructure secrets | Verified | `apps/browser/Dockerfile`, `docker-entrypoint.sh`, `seccomp-profile.json` and `compose.capture.yaml` pin matching Playwright 1.66.1/Chromium, install fonts, set CPU/memory/PID caps and run Node plus Chromium at UID 1000. `chromiumSandbox` is enabled; runtime Chromium command has no `--no-sandbox`. Browser environment key inspection showed no `DATABASE_URL`, Redis or S3 variables. |
| Authenticated internal browser control | Implemented; full control request not E2E tested | `apps/browser/src/server.ts` validates HMAC, timestamp and replay nonce; worker signing is in `apps/worker/src/visual-capture.processor.ts`. Compose publishes the control port only at `127.0.0.1:4080`. Health returned 200. The complete signed worker-to-browser capture request was not sent in the live container audit. |
| DNS/SSRF, redirects and unauthorized browser subresources | Verified after fixes | `apps/browser/src/egress-proxy.ts` validates all DNS answers and pins direct HTTP sockets; CONNECT is limited to validated public addresses, and `docker-entrypoint.sh` installs IPv4/IPv6 output firewall rules. A controlled 302 test proves redirects are rejected before the destination request; another test confirms same-origin resources outside the authorized path are not requested. External-origin and private-resolution proxy tests pass. Container DNS resolution succeeds through Docker DNS while direct website egress remains firewall-blocked. No authorized public target was captured. |
| Desktop/tablet/mobile/custom, full-page/viewport PNG and deterministic settings | Verified | `apps/browser/src/capture-engine.ts` sets device scale 1, en-US, configured timezone, light mode, reduced motion, disabled animations and hidden caret. Browser tests check repeat-capture pixel identity, desktop/tablet/mobile/custom dimensions, viewport/full-page behavior and distinct page heights. |
| Readiness, fonts, DOM stability, lazy scrolling, masks, consent selectors and limits | Verified | Capture engine waits for fonts and bounded DOM quiet, supports readiness selectors and selector masks, hides configured consent selectors, and bounds scrolling, time, request count, bytes, dimensions and pixels. Fixture tests exercise lazy content, CSS animation, changing timestamps, masking, consent hiding and oversized pages. Invalid selector failure is followed by another successful capture, showing the engine remains usable. |
| Queue, worker persistence, history and classified failure behavior | Partially end-to-end verified | API integration confirms authenticated HTTP 202 enqueue, snapshot persistence, duplicate-active rejection, cross-user isolation, HMAC internal PNG upload and screenshot history against PostgreSQL/Redis/SeaweedFS. New worker tests exercise mocked browser/API transport success and final failure classification. A live worker-to-browser-to-storage job was not run end-to-end. |
| Frontend run action, viewport selection, status, timestamp, preview, history, loading/error and retry | Component verified; full API flow not E2E tested | Website detail renders `VisualCapturePanel`. Tests cover selected viewport payload, queued status, failed capture detail/retry, loading history, screenshot preview and refreshing its signed URL; all requests use included session credentials. Full page interaction with the running API and worker was not exercised in Playwright. |
| Database relationships and forward-only migration | Verified | `20261222120000_visual_capture_jobs` adds requester FK (`ON DELETE SET NULL`), immutable capture JSON, duration constraint/index and unique job/page/viewport screenshot index. `npm run test:integration` used only `sitesentinel_test`; Prisma found seven migrations and no pending migrations. No database reset or persistent-volume removal was performed. |
| Existing Phase 1–5 functionality | Verified by regression suites | The full API, web, worker, browser and storage tests passed; integration reran storage, database and API suites. All workspace type checks and production builds passed. Docker PostgreSQL, Redis, object storage and Mailpit remained healthy. |

### Verification commands and results

- `npm ci`: passed from the updated lockfile (1,240 packages added). npm reported 27 findings (19 moderate, 8 high) and four optional install scripts not approved.
- `npm run lint`: passed, including the worker test directory.
- `npm run typecheck`: passed across all workspaces.
- `npm test`: passed — API 24/24, browser/Playwright 12/12, web 9/9, worker 2/2 and storage 12/12.
- `npm run test:integration`: passed — SeaweedFS 1/1, database 1/1 and API 24/24. The isolated test database had seven migrations and none pending.
- `npm run build`: passed for Prisma/database, monitoring, storage, API, browser, Next.js web and worker.
- `docker compose ... config --quiet`: passed for development, test and production files. The capture image rebuilt successfully from the updated lockfile. Browser/proxy and PostgreSQL/Redis/object storage/Mailpit reported healthy; browser and proxy health endpoints returned 200. Browser control was mapped to loopback only.
- The browser/proxy container rebuild recreated those two containers only. The post-rebuild volume inventory still showed the existing development and test volumes; no volume-removal command was used.
- The Playwright test process printed a non-fatal Windows Node assertion (`UV_HANDLE_CLOSING`) during egress tests, while all browser test cases and the command exited successfully. The cause remains unexplained.

### Defects and gaps found

- Fixed browser path-scope enforcement: same-origin subresources were previously limited by origin but not the authorized root path. Every Playwright-routed request now goes through `assertUrlWithinAuthorizedScope`, with a regression fixture proving an out-of-scope same-origin resource is blocked.
- Fixed redirect enforcement: an actual Chromium navigation followed a 302 without passing its redirected request back through the original Playwright route. Capture now fetches one response at a time with automatic redirects disabled and rejects any 3xx before the destination is requested. A 302 regression fixture verifies this behavior; authorized final URLs must be registered directly.
- Added worker test infrastructure because the worker had no test script. Unit tests now exercise its successful persistence flow and its classified final-failure behavior. Added worker test dependencies are development-only.
- Expanded capture test coverage to include configured custom viewport dimensions and two different full-page heights; expanded panel tests to cover preview and signed-link refresh.

### Not tested / remaining limits

- No live API → BullMQ worker → browser → private object-storage run was performed. API integration upload tests use generated PNG bytes, and worker tests mock its HTTP peers. A complete UI-to-API browser E2E capture is also absent.
- No external target was captured because no written authorization for a target was supplied. Production Linux VPS firewall behavior, remote Caddy routing and production deployment remain unverified; Docker runtime checks used this workspace's Docker environment.
- The workspace has no `.git` directory, so `git status`/`git diff` could not inventory pre-existing or unrelated changes. Audit edits were tracked from the files inspected and changed during verification; no files were discarded.
- All HTTP redirects are currently rejected, even when the destination would be inside the authorized scope. This is a documented compatibility restriction; owners can register the final destination URL explicitly.
- The browser control HMAC route was reviewed in source but not exercised through a live signed capture request. Remote GitHub Actions was not run. The Windows Node assertion above remains unresolved.

Phase 7 was not implemented. Next recommended phase remains explicit visual comparison and baseline candidate review/versioning/rollback.

## Repository inspection record

Phase 2 inspection confirmed the existing Next.js 16.5.3, React 19.3.1, Tailwind 3.4, NestJS 11.2 and Playwright 1.66.1 architecture, existing frontend and API tests, the prior .env.example, and the absence of Docker/Compose/CI configuration before Phase 2. Existing Phase 1 functionality and its progress history below were preserved.

## Phase 1 completion record

### Completed in this phase

- Created an npm workspaces monorepo for `apps/web`, `apps/api`, `apps/worker`, `apps/browser` and shared packages.
- Established a responsive Next.js shell with navigation placeholders and a first-run dashboard that does not display invented monitoring data.
- Added NestJS API configuration validation, `/api/v1` prefix, Swagger docs and a process health endpoint.
- Added a long-running idle NestJS worker application skeleton with graceful shutdown; queue consumers are not registered yet.
- Added shared type, database, monitoring and storage package boundaries.
- Added testing/lint/typecheck/build scripts, environment template, setup docs and planned deployment/security architecture.
- Added initial API unit and Supertest endpoint coverage, a frontend unit test and a Playwright Chromium dashboard smoke test.

### Verification recorded for Phase 1

- `npm ci`: completed from the final checked-in lockfile after dependency updates.
- `npm run lint`: passed.
- `npm run typecheck`: passed across all workspaces.
- `npm test`: passed (2 API tests, 1 web unit test, 1 Playwright smoke test).
- `npm run build`: passed for API, web and worker.
- Production dependency audit (`npm audit --omit=dev`): 0 vulnerabilities. The full development dependency tree reports 19 moderate advisories, so review and refresh test/build tooling as part of routine maintenance.

### Not implemented yet

Authentication and authorization, Prisma schema/migrations, Postgres and Redis clients, BullMQ queues, browser job orchestration, actual Playwright captures or Pixelmatch processing, baseline lifecycle, monitoring checks, incidents, notifications, S3 adapter, Caddy/Docker Compose deployment and production operations.

### Continuation rule

Before future changes, inspect the current code and this document. Preserve working pages and service boundaries; update this progress file with implemented features, migrations, commands run, and known gaps. Do not describe planned services or checks as working until they are implemented and verified.


## Phase 2 completion record

### Completed functionality

- Added development, production and test Compose configurations for PostgreSQL 18.7, Redis 8.6.10 and SeaweedFS 4.58. All use named volumes, health checks, restart policies and private user-defined bridge networks. Development publishes only PostgreSQL 5432, Redis 6379 and the S3 API 8333 on loopback; production publishes no infrastructure ports.
- Chose SeaweedFS because its upstream project documents weed mini as an S3-compatible single-node deployment. The service uses a private authenticated bucket and a separate admin password. One VPS is still a single failure domain; independent backups are required.
- Configured Redis AOF, everysec fsync, password authentication, noeviction and a 384 MiB maxmemory setting.
- Added Prisma 7.10.1 with matching client/adapter, PostgreSQL driver and two forward-only migrations. The schema includes all requested account, website/page, viewport/configuration, screenshot/baseline/comparison, uptime/domain/certificate, maintenance, incident, notification, job and audit entities, with workspace and membership foundations.
- Added constraints and indexes, UTC timestamp columns, foreign keys and deletion rules. A PostgreSQL partial unique index permits at most one APPROVED baseline for a given page, viewport and capture configuration hash.
- Added Prisma generation/migration/seed/Studio scripts, database Nest module/service, startup connection and graceful disconnect handling in API and worker. API shutdown hooks are enabled.
- Added a PostgreSQL readiness check alongside the existing liveness endpoint.
- Added a development seed for desktop/tablet/mobile viewport presets only. It creates no users or fake monitoring results.
- Added a separate test Compose project/database and migration config. Integration checks refuse a database name without test and verify the active-baseline uniqueness constraint.
- Added .env.test.example and .env.production.example, private env ignore rules, CI workflow, database ER diagram, architecture notes and setup documentation. README distinguishes dev, test, staging and production.
- Production Compose remains infrastructure-only. There are no app Dockerfiles, application services, Caddy configuration, queue consumers or monitoring business logic in Phase 2.

### Database changes

- Initial schema migration: packages/database/prisma/migrations/20261218115550_foundation/migration.sql.
- Constraint/index migration: packages/database/prisma/migrations/20261218115600_foundation_constraints/migration.sql.
- Test database received both migrations. The development seed only inserts built-in viewport definitions.

### API changes

- GET /api/v1/health remains the liveness endpoint.
- GET /api/v1/health/ready performs a PostgreSQL query and reports dependency status.
- Swagger documents the readiness response and 503 failure.

### Environment variables

- Development .env.example: NEXT_PUBLIC_API_URL, COMPOSE_ENV, NODE_ENV, API_PORT, API_HOST, WEB_ORIGIN, POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD, DATABASE_URL, REDIS_PASSWORD, REDIS_URL, REDIS_MAXMEMORY, SESSION_SECRET, S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE, S3_ADMIN_PASSWORD, SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASSWORD.
- Test .env.test.example: TEST_POSTGRES_DB, TEST_POSTGRES_USER, TEST_POSTGRES_PASSWORD and TEST_DATABASE_URL.
- Production .env.production.example uses the same service credentials with Compose-internal URLs and COMPOSE_ENV=production. Replace every example secret; URL-encode reserved characters in database and Redis URLs.
- SMTP and SESSION_SECRET remain reserved for later application features; this phase does not implement sessions or notifications.

### Setup and manual verification

1. In PowerShell, copy .env.example to .env and .env.test.example to .env.test.
2. Run npm ci, npm run infra:up, npm run db:generate, npm run db:migrate:dev and npm run db:seed.
3. Run npm run dev:web, npm run dev:api and npm run dev:worker in separate terminals.
4. Open http://localhost:3000, Swagger at http://localhost:4000/api/docs, liveness at http://localhost:4000/api/v1/health and readiness at http://localhost:4000/api/v1/health/ready.
5. Run npm run infra:up:test and npm run test:integration to verify the isolated test database. Stop the test service with npm run infra:down:test; this retains the test named volume.
6. Stop development infrastructure with npm run infra:down; this does not remove named volumes.
7. Production infrastructure configuration can be checked with docker compose --env-file .env.production.example -f compose.yaml -f compose.production.yaml config. Apply production migrations later from a release container on the private network.

### Verification results

- npm ci: passed from package-lock.json. npm reported 22 audit findings (19 moderate, 3 high).
- npm run lint: passed.
- npm run typecheck: passed across all workspaces.
- npm test: passed on final run: API 6 tests, web 1 test and Playwright 1 test. One earlier aggregate run exited during Playwright startup; standalone Playwright and the subsequent full aggregate run passed.
- npm run test:integration: passed; 1 database integration test. Prisma reported no pending migrations on repeat execution.
- npm run build: passed for API, web, worker and shared database package.
- Compose validation: development, test and production configurations validated. Additional inspection confirmed three development loopback bindings, one test loopback binding and zero production published ports.
- Runtime checks: all three development services reached healthy status. Redis CONFIG reported appendonly yes, appendfsync everysec and noeviction. Authenticated SeaweedFS bucket HEAD returned 200; unauthenticated S3 root returned 403.
- npm run db:migrate:deploy: passed against the development database; both migration files were already applied and Prisma reported no pending migrations.
- Database persistence: three seeded viewport records remained after PostgreSQL container force-recreation and Docker daemon restart.
- API runtime: readiness returned database=ok and Swagger JSON returned HTTP 200.
- npm audit --omit=dev returned 3 high findings through Prisma's Effect config dependency; see known limitations above.

## Phase 3 completion record

### Completed functionality

- Added public `/register`, `/login`, `/forgot-password` and `/reset-password` pages. Registration collects full name, email, password confirmation and terms acknowledgement, and sends requests to the real NestJS API.
- Added normalized, unique email registration with strict DTO validation and Argon2id password hashes (64 MiB memory cost, 3 iterations, parallelism 1). Public registration always assigns USER; unknown role properties are rejected.
- Added opaque 256-bit database-backed sessions. The browser receives only a seven-day HTTP-only SameSite=Lax cookie, Secure in production. PostgreSQL stores only its HMAC-SHA-256 digest, keyed by `SESSION_SECRET`. Session validation, expiry, single-session logout and all-device logout are implemented.
- Added CSRF protection for unsafe API methods using an exact normalized `WEB_ORIGIN` check, with credentialed CORS restricted to that origin.
- Added Redis Lua counters for login and password reset limits. Authentication fails closed when Redis is unavailable.
- Added hashed, single-use, one-hour reset tokens, generic reset-request responses, SMTP mail delivery and session revocation after password reset. Development Compose includes loopback-only Mailpit.
- Added server-side Next.js guards for protected routes, redirects for signed-out and already-authenticated users, loading UI, expired-session messaging, user profile menu and both logout actions.
- Added USER/ADMIN authorization. Workspace membership controls workspace reads, and `/admin/users` is backend-protected for ADMIN. The `npm run admin:create` CLI uses hidden terminal password prompts and refuses to create an admin after one exists.
- Added production configuration checks that reject missing infrastructure/SMTP settings and obvious placeholder values, including the built-in development session secret.
- Updated API readiness to check both PostgreSQL and Redis, and documented authentication endpoints in Swagger.

### Database changes

- Added forward-only migration `packages/database/prisma/migrations/20261221120000_phase3_auth/migration.sql`.
- Added the PostgreSQL `user_role` enum and `users.role` (default USER), `terms_accepted_at`, `password_reset_token_hash` (unique) and `password_reset_expires_at` fields. No tables were dropped or reset.
- Applied the migration to the development and isolated test databases. Test migration configuration now refuses any database name other than the configured `*_test` database.

### API endpoints

- `POST /api/v1/auth/register` and `POST /api/v1/auth/login` issue a session cookie on success.
- `GET /api/v1/auth/me` returns the current authenticated user.
- `POST /api/v1/auth/logout` and `POST /api/v1/auth/logout-all` revoke one or every active session.
- `POST /api/v1/auth/password/forgot` requests a reset email; `POST /api/v1/auth/password/reset` applies a valid one-use token.
- `GET /api/v1/workspaces` lists only current user memberships; `GET /api/v1/workspaces/:workspaceId` requires membership.
- `GET /api/v1/admin/users?page=&pageSize=` returns a paginated account list and requires ADMIN.
- `GET /api/v1/health/ready` now reports both database and Redis readiness. Swagger remains at `/api/docs`.

### New dependencies

- API runtime: `argon2@0.45.3`, `ioredis@6.2.0`, `nodemailer@10.6.8`.
- API development: `@inquirer/prompts@8.2.1`, `@types/nodemailer@8.0.2`, `dotenv@18.0.10` and `tsx@4.23.16`.
- Updated `package-lock.json`; `npm ci` completed successfully. No frontend runtime dependency was added.

### Environment variables

- Web API connections: `NEXT_PUBLIC_API_URL` for browser requests and `API_INTERNAL_URL` for server-side session checks.
- API session/security: `WEB_ORIGIN`, `SESSION_SECRET`, `API_TRUST_PROXY_HOPS`, `DATABASE_URL` and `REDIS_URL`.
- SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, optional paired `SMTP_USER` and `SMTP_PASSWORD`, `SMTP_FROM_EMAIL` and `SMTP_FROM_NAME`. Production submission over port 587 requires STARTTLS; direct TLS can use `SMTP_SECURE=true` with a TLS port.
- Test: `TEST_POSTGRES_DB`, `TEST_DATABASE_URL`, `TEST_REDIS_URL` and test-only credentials in `.env.test.example`.
- Updated `.env.example`, `.env.test.example` and `.env.production.example`. The ignored local `.env` was set to use Mailpit at `127.0.0.1:1025` without changing other secrets.

### Setup and manual verification

From the repository root in PowerShell:

```powershell
npm ci
npm run infra:up
npm run db:generate
npm run db:migrate:dev
npm run db:seed
npm run dev:api
npm run dev:web
```

Open `http://localhost:3000/register` to create an account, then visit `/login` and sign out from the profile menu. For reset delivery, open `/forgot-password`, submit the account email, inspect `http://localhost:8025`, and use the single-use `/reset-password?token=...` link. To bootstrap the first administrator, run `npm run admin:create` in a terminal attached to the chosen database. The admin user table is at `/admin` after sign-in.

Run isolated integration tests with `npm run infra:up:test` and `npm run test:integration`. Stop the API process with Ctrl+C. `npm run infra:down` and `npm run infra:down:test` stop services without removing named volumes.

### Verification results

- `npm ci`: passed. npm reported 22 dependency audit findings (19 moderate, 3 high) and warned that install scripts for `@parcel/watcher`, `@scarf/scarf` and `esbuild` are not approved; install and checks completed.
- `npm run lint`: passed.
- `npm run typecheck`: passed across all workspaces.
- `npm test`: passed with 16 API unit tests, 2 Playwright browser smoke tests and 6 frontend Jest tests.
- `npm run test:integration`: passed with 1 database integration test, 12 authentication/authorization API tests and 6 website/configuration API tests against the separate test PostgreSQL and Redis.
- `npm run build`: passed for the API, Next.js web app, worker, database and monitoring packages.
- Docker Compose `config --quiet`: passed for development, test and production overlays.
- Runtime: development PostgreSQL, Redis, SeaweedFS and Mailpit, plus test PostgreSQL and Redis, reported healthy. API `/health/ready` returned `database=ok` and `redis=ok`; `/api/docs-json` returned HTTP 200. A local SMTP smoke message was accepted by Mailpit and appeared in its inbox.
- The GitHub Actions workflow was updated with Redis and test credentials but was not run remotely from this workspace.

### Known limitations and next phase

- Website, page, screenshot, monitoring-result and notification APIs do not exist yet. Phase 4 must query them through workspace membership and must not allow target network requests before SSRF protections are designed and tested.
- Email verification, MFA, invitation flows and active-session management UI are not included. The admin module currently lists accounts; there is no web role-editing feature.
- Real production SMTP credentials, HTTPS/Caddy routing, application containers and deployment are not configured here. No production deployment was performed.
- npm audit findings remain and need review before production packaging.
- Next recommended phase: Phase 4 website and page configuration APIs/UI with cross-workspace authorization tests, URL ownership acknowledgement and a tested SSRF-safe destination policy before any outbound monitoring request.

## Phase 4 completion record

### Completed functionality

- Added workspace-scoped website CRUD, manual page CRUD, search/status filtering/pagination, pause/resume, and a confirmation step in the UI before removal. Every write checks membership and rejects VIEWER members; an ADMIN does not bypass workspace ownership.
- Website creation requires an ownership or written-authorization acknowledgement. The API records a server-authored acknowledgement statement, optional reference and UTC timestamp. Changing the authorized root URL requires acknowledgement again and fails if existing pages fall outside the new scope.
- Added independent per-page visual, uptime and keyword settings; permitted intervals, viewport selection, built-in desktop/tablet/mobile presets and resource-bounded custom dimensions; Pixelmatch color threshold, alert percentage, readiness selector, keyword list, ignore selectors, full-page capture preference and notification flags.
- Added website-level domain and certificate preferences defaulting to disabled with daily intervals, timezone selection, and create/update/disable/delete for one-time maintenance windows. These are persisted only and do not start checks.
- Added a three-step React Hook Form/Zod website setup flow and responsive list/detail/settings pages. Website detail shows a clear no-monitoring-history state instead of sample data.
- Added shared outbound URL validation for HTTP(S), standard ports, no embedded credentials, IPv4/IPv6 public address checks, complete-set DNS validation, local/metadata/reserved host rejection and exact origin/root-path scope. The package exports validated pinned socket lookup and redirect revalidation primitives. No target requests occur in Phase 4.
- Updated Swagger descriptions and request schemas for website, page, viewport and maintenance APIs.

### Database changes

- Added forward-only migrations `packages/database/prisma/migrations/20261221160000_phase4_website_configuration/migration.sql` and `20261221170000_scaled_viewport_guard/migration.sql`.
- Added website description and nullable authorization record/timestamp, monitoring timezone, domain/certificate options and notification preferences. Nullable authorization fields preserve older rows without inventing acknowledgements.
- Added independent visual/uptime/keyword flags and intervals, readiness selector and notification preferences to page monitor configuration. Existing `enabled` and `interval_minutes` columns map to visual settings for compatibility. Added interval and timezone checks and a scaled viewport pixel-area limit of 6,000,000.
- The workspace/root-URL unique key now permits separate authorized path roots on the same public host; normalized host remains indexed. Existing partial unique approved-baseline safeguard remains intact.
- The migrations were applied to the isolated test database; the Phase 4 migration files were also applied to the local development database with forward-only deploy. No database reset or volume removal was used.

### API endpoints

- `GET /api/v1/websites?search=&status=&page=&pageSize=` lists only websites from the current user's memberships.
- `POST /api/v1/websites`, `GET/PATCH/DELETE /api/v1/websites/:websiteId` create, read, edit, pause/resume and remove websites.
- `PATCH /api/v1/websites/:websiteId/monitoring-settings` updates timezone and domain/certificate preferences.
- `POST /api/v1/websites/:websiteId/pages`, `PATCH/DELETE /api/v1/websites/:websiteId/pages/:pageId` manage explicitly entered pages.
- `PUT /api/v1/websites/:websiteId/pages/:pageId/configuration` persists a page's independent monitor settings.
- `POST/PATCH/DELETE /api/v1/websites/:websiteId/maintenance-windows` manages one-time maintenance windows.
- `GET /api/v1/viewports` lists shared presets; `POST /api/v1/viewports/custom` creates/reuses a bounded custom viewport.

### New dependencies

- Added pinned web dependencies `react-hook-form@7.94.0`, `zod@4.6.7` and `@hookform/resolvers@7.0.22`; updated `package-lock.json`.
- No environment variables were added or changed.

### Setup and manual verification

From the repository root in PowerShell, run `npm ci`, `npm run infra:up`, `npm run db:generate`, `npm run db:migrate:dev`, and `npm run db:seed`, then start `npm run dev:api` and `npm run dev:web` in separate terminals. Sign in and open `/websites`, select **Add website**, provide a public HTTP(S) root you own or have written authorization to monitor, acknowledge the authorization, add pages explicitly, and complete configuration. Open a website to edit or remove pages, then use Settings to change intervals/viewports and manage maintenance windows. No monitor run is started from these screens.

For isolated persistence and cross-user checks, run `npm run infra:up:test` then `npm run test:integration`; it migrates only the separate `*_test` database. Stop test infrastructure with `npm run infra:down:test` without removing its volumes.

### Phase 4 verification results

- `npm ci`: passed from the lockfile; npm reported 22 audit findings (19 moderate, 3 high) and unapproved optional install-script warnings for `@parcel/watcher`, `@scarf/scarf` and `esbuild`.
- `npm run lint`: passed across API, web and worker.
- `npm run typecheck`: passed across all workspaces.
- `npm test`: passed: API 16/16, Playwright browser smoke tests 2/2, web Jest suites 5/5 and tests 6/6.
- `npm run test:integration`: passed: database integration test 1/1 and API integration suites 2/2, tests 18/18. This applied the new scaled viewport guard migration to the test database.
- `npm run build`: passed for database, monitoring, API, web and worker.
- Docker Compose `config --quiet`: passed for development, test and production configuration.
- Local API smoke: `npm run dev:api` started successfully after the forward-only development migration; `/api/v1/health/ready` reported PostgreSQL and Redis `ok`, and `/api/docs-json` listed all website, page, viewport and maintenance routes.
- Playwright's existing E2E smoke coverage checks signed-out redirect and registration content. Website API persistence, invalid input, authorization, cross-user access, maintenance configuration, viewport limits and URL scope are covered by the API integration tests; form components are covered by web Jest tests.

### Known limitations and next phase

- No uptime/keyword/domain/SSL request, screenshot, visual comparison, schedule, `MonitoringJob`, notification delivery or actual background queue operation is implemented. `Website`/`MonitorConfig` flags are configuration only.
- URL/DNS checks currently protect registration and configuration. Before any target connection, a future monitoring transport must resolve and pin immediately before socket creation, revalidate every redirect, defend against DNS rebinding and enforce browser/API egress restrictions.
- Maintenance windows are one-time persisted windows. Recurrence, timezone schedule interpretation during execution and alert suppression are not implemented.
- No Phase 4 environment variable changes or production deployment were made. The existing audit findings and Phase 2/3 deployment limitations remain.
- Next recommended phase: implement the monitoring execution foundation beginning with a tightly scoped HTTP uptime and keyword checker over the shared request-time SSRF boundary, then durable scheduling/worker integration. Do not implement unrestricted crawling or target vulnerability scanning.

## Phase 5 completion record

### Completed functionality

- Implemented the shared `@sitesentinel/storage` package around the pinned AWS S3 SDK for uploads, downloads, existence checks, metadata, short-lived signed URLs, readiness checks and idempotent object deletion. The adapter supports another S3-compatible service by configuration; Phase 2 SeaweedFS remains the default.
- Generated purpose-specific server object keys under user/website/page/viewport scopes for ordinary screenshots, baselines, differences and processing files. Managed-key parsing rejects arbitrary paths/traversal. Buckets stay private and storage credentials remain API-side.
- Validated full PNG chunk structure and CRCs, compressed pixel data, row filters, RGB/RGBA format, image dimensions and decoded pixel limits before upload. Defaults are 20 MiB, 4096×8192 dimensions, 6,000,000 pixels and a 60-second signed URL capped at 300 seconds.
- Added API access for website storage usage/quota, safe screenshot metadata, authorized signed download URLs and idempotent non-baseline deletion. Membership and workspace role are checked before access; clients never submit an object key. Quota changes require workspace OWNER/ADMIN and range from 100 MiB through 1 TiB.
- Added transactional quota reservation and upload/database compensation. Failed cleanup is tracked in `OrphanedStorageObject`, and orphan bytes remain part of quota usage until cleanup succeeds.
- Website/page deletion holds the website row lock, blocks active uploads, removes scoped objects before cascading database metadata, and preserves rows if storage is unavailable.
- Added an unscheduled retention runner for expired reservations, orphan retries, ordinary/difference/temporary object retention and 90-day completed-job cleanup. Baseline-purpose objects and any screenshot attached to a baseline are protected. No screenshot capture or public upload endpoint was added.
- Added private-storage readiness to `/api/v1/health/ready`; S3 clients close with Nest application shutdown.
- Updated README, architecture notes, storage package docs, database ER diagram and this progress record. Added test SeaweedFS to the isolated test Compose project and CI test infrastructure.

### Database changes

- Added forward-only migration `packages/database/prisma/migrations/20261222100000_phase5_private_screenshot_storage/migration.sql`.
- Added `ScreenshotPurpose`, `StorageReservationStatus`, website `storageQuotaBytes`, direct screenshot `websiteId`, optional creator, screenshot purpose and storage deletion timestamp. The migration backfills screenshot website IDs from their page and adds a composite page+website foreign key.
- Added screenshot size/dimension checks and indexes for retention/website/purpose queries, plus `StorageReservation` and `OrphanedStorageObject` tables and constraints. PostgreSQL stores metadata and storage keys only, never image bytes.
- The migration was applied through `prisma migrate deploy` to the isolated `sitesentinel_test` database. Existing data and named volumes were not reset or removed.

### API endpoints

- `GET /api/v1/health/ready` now checks PostgreSQL, Redis and the private S3 bucket.
- `GET /api/v1/websites/:websiteId/storage-usage` returns stored, reserved, orphaned, available and quota byte counts.
- `PATCH /api/v1/websites/:websiteId/storage-quota` changes the website quota for owners/admins.
- `GET /api/v1/websites/:websiteId/screenshots/:screenshotId` returns authorized metadata without the storage key.
- `GET /api/v1/websites/:websiteId/screenshots/:screenshotId/download-url` issues a short-lived signed URL only after membership and screenshot checks.
- `DELETE /api/v1/websites/:websiteId/screenshots/:screenshotId` deletes authorized ordinary files idempotently and rejects baseline objects.
- `ScreenshotStorageService.storeScreenshot` is an internal trusted producer API, not an HTTP upload route.

### New dependencies

- Added pinned runtime dependencies `@aws-sdk/client-s3@3.1194.0` and `@aws-sdk/s3-request-presigner@3.1194.0` in `packages/storage`. No image decoder or frontend dependency was added.
- Added pinned storage-package Jest, ts-jest, TypeScript and Node/Jest type development dependencies; updated `package-lock.json`.

### Environment variables

- Added `S3_ENDPOINT`, `S3_PRESIGNED_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` and `S3_ADMIN_PASSWORD` to the environment templates.
- Added `STORAGE_MAX_OBJECT_BYTES`, `STORAGE_MAX_IMAGE_WIDTH`, `STORAGE_MAX_IMAGE_HEIGHT`, `STORAGE_MAX_IMAGE_PIXELS`, `STORAGE_SIGNED_URL_TTL_SECONDS`, `STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES`, `SCREENSHOT_RETENTION_DAYS`, `DIFFERENCE_IMAGE_RETENTION_DAYS`, `TEMPORARY_OBJECT_RETENTION_HOURS`, `MONITORING_JOB_RETENTION_DAYS` and `STORAGE_CLEANUP_BATCH_SIZE`.
- Local processes use the loopback S3 endpoint. A future production app container should use `http://object-store:8333` as the private endpoint and a Caddy-routed HTTPS host for signed browser download URLs; Compose still publishes no production infrastructure port.

### Setup and manual verification

From the repository root in PowerShell:

```powershell
Copy-Item .env.example .env
Copy-Item .env.test.example .env.test
npm ci
npm run infra:up
npm run db:generate
npm run db:migrate:dev
npm run db:seed
npm run dev:api
```

The API readiness route is `http://localhost:4000/api/v1/health/ready`; it reports database, Redis and storage status. Sign in and use Swagger at `http://localhost:4000/api/docs` to inspect storage usage and quota routes for a website. Screenshot metadata/download/delete routes operate on an existing authorized screenshot record; this phase intentionally has no capture/upload UI or API. Run the storage integration suite for end-to-end PNG transfer, download signing/expiry and deletion against SeaweedFS.

Run `npm run infra:up:test` before `npm run test:integration`. `npm run infra:down:test` stops test containers without removing volumes.

### Verification results

- `npm ci`: passed from `package-lock.json` (1232 packages added; 22 audit findings: 19 moderate, 3 high). npm warned that optional install scripts for `@parcel/watcher`, `@scarf/scarf` and `esbuild` are not approved; they were not enabled.
- `npm run lint`: passed for API, web and worker.
- `npm run typecheck`: passed across all workspaces.
- `npm test`: passed — API 22/22, Playwright smoke tests 2/2, web 6/6 and storage package 7/7.
- `npm run test:integration`: passed — real SeaweedFS integration 1/1, database integration 1/1, API integration 23/23 across authentication, website and storage suites. It verified a generated PNG upload/download, metadata, live then expired signed URL, deletion, cross-user denial, quota behavior, baseline retention, job retention, orphan retry/idempotence, API dependency readiness, active-upload deletion blocking and rollback when storage fails.
- Authentication integration tests use a fresh synthetic forwarded client IP per test and preserve Redis data; repeated runs no longer inherit the shared IP rate counter.
- `npm run build`: passed for the database, monitoring and storage packages, API, Next.js web app and worker.
- `npm run infra:up:test`: passed; test PostgreSQL, Redis and SeaweedFS all reported healthy.
- Docker Compose `config --quiet`: passed for development, test and production configurations.
- Fresh database migration: created isolated `sitesentinel_phase5_fresh_test` and successfully applied all six migrations from the foundation through Phase 5. No existing database or volume was reset.
- GitHub Actions was not run remotely. No production deployment or live VPS changes were made.

### Known limitations and next phase

- No Playwright capture producer, browser upload path, visual comparisons, baseline approval UI/service, object cleanup scheduler or storage usage frontend is implemented. Storage metadata API paths have no rows until a trusted screenshot producer exists.
- Retention cleanup is callable by application code but unscheduled until Phase 12. The single VPS/object-store volume remains a single failure domain and requires independent backup/restore operations.
- The existing npm audit findings remain for routine dependency review. Staging/production application containers and Caddy routing for signed download URLs are not implemented.
- Next recommended phase: Phase 6 — monitoring execution foundation, beginning with request-time SSRF-safe, explicitly scoped HTTP uptime/keyword checks and durable worker jobs. Do not perform unrestricted crawling, target vulnerability scanning, automated diagnosis or website fixes.

### Independent Phase 5 verification (2026-12-22)

The Phase 5 implementation was compared with its original requirements without starting Phase 6. This verification preserved existing databases, named volumes and unrelated files.

| Requirement area | Result | Evidence and limits |
| --- | --- | --- |
| S3 adapter operations, generated purpose paths and PNG validation | Verified | `packages/storage/src/private-s3-object-storage.ts`, `object-key.ts`, `png.ts`; unit and live SeaweedFS integration tests cover upload, download, existence, metadata, signing, expiry, deletion, invalid PNGs and managed-key rejection. |
| Private access, object-key isolation and ownership | Verified | Live SeaweedFS anonymous GET returns 403; `apps/api/src/storage/storage.service.ts` derives keys internally and looks up screenshot rows through website workspace membership before signed URL/deletion. API integration covers anonymous, cross-workspace, viewer and owner cases. |
| PostgreSQL screenshot metadata, relationships, constraints and forward migration | Verified | `packages/database/prisma/schema.prisma` and `20261222100000_phase5_private_screenshot_storage/migration.sql` define screenshot ownership, viewport/job/creator relationships, size/dimension constraints, indexes, reservations and orphan records. The test database had no pending migrations; no reset was run. |
| Upload consistency, failures, quotas and cleanup | Verified after fix | API integration checks persisted metadata, quota and orphan retry. Page deletion now changes committed reservation state to RELEASED before the screenshot FK is cleared by cascade; its test verifies both fields. Storage failure preserves DB rows. |
| Retention and baseline protection | Verified | Integration stores expired ordinary/difference objects and an approved baseline; cleanup removes only eligible objects, retains the baseline, prunes a 90-day completed job, and is idempotent. Cleanup remains unscheduled until Phase 12. |
| API integration and documented routes | Verified | `apps/api/src/storage/storage.controller.ts` implements usage, quota, metadata, signed URL and delete routes; the integration suite exercises them with authentication, CSRF and role checks. `ScreenshotStorageService.storeScreenshot` is intentionally an internal trusted producer, not a public upload route. |
| Phase 5 frontend workflow | Not implemented by Phase 5 scope | The Phase 5 request defined shared storage/API functionality and did not request frontend pages. `apps/web/src` contains no storage usage, quota, screenshot metadata or download API integration. There is no storage UI; future screenshot capture/storage presentation must be wired in a later phase without fabricated data. |

#### Verification commands and results

- `npm ci`: passed from the lockfile (1232 packages added). This run reported 27 audit findings (19 moderate, 8 high), and warned that install scripts for `@parcel/watcher`, `@scarf/scarf` and `esbuild` were not approved. No audit fix was applied. The earlier Phase 5 completion run recorded 22 findings; the newer install/audit result is the current observation and should be investigated before production.
- `npm run lint`: passed for API, web and worker.
- `npm run typecheck`: passed across API, browser, web, worker, database, monitoring, shared types and storage; Prisma Client and shared packages regenerated successfully.
- `npm test`: passed — API 22/22, Playwright browser smoke tests 2/2, web 6/6 and storage package 7/7.
- `npm run test:integration`: passed — live SeaweedFS 1/1, database 1/1, API 23/23. Test migration deployment reported six migrations present and none pending. The storage tests confirmed anonymous object reads fail, authorized signed reads work and expire, and page deletion releases its committed reservation.
- `npm run build`: passed for Prisma/database, monitoring, storage, API, Next.js web and worker.
- `docker compose -f compose.yaml -f compose.dev.yaml config --quiet`, test Compose config and production Compose config: passed.
- `docker compose --env-file .env.test -f compose.test.yaml ps`: PostgreSQL, Redis and SeaweedFS all reported healthy. Integration tests used the existing isolated test services; volumes were not removed.
- GitHub Actions and production deployment were not run.
- The checkout has no `.git` directory, so Git status/diff could not be inspected. No revert, reset, cleanup or volume-removal command was used.

#### Defects corrected during independent verification

- Page deletion cascaded screenshot metadata but left the linked committed `StorageReservation` in COMMITTED state with a nulled screenshot foreign key. `ScreenshotStorageService.deleteScopedObjects` now marks that reservation RELEASED, and the API integration test verifies the result. This was an application lifecycle fix; no database migration was needed.
- Added an actual anonymous HTTP GET check against SeaweedFS to the storage integration test. It confirms the bucket objects are private rather than only inferring privacy from credentials/configuration.

#### Remaining Phase 5 limits

- No screenshot capture/producer, public upload API, baseline management UI/service, storage UI or scheduled retention worker is implemented. These are documented scope boundaries, not test failures.
- No remote CI run was available. Production reverse-proxy routing for signed downloads and storage backup/restore remain unverified operational work.
- Next recommended phase remains Phase 6. This verification did not start Phase 6.

## Independent verification of Phases 1–5 (2026-12-22)

The original Phase 1–5 requirements were compared with the current source, database schema/migrations, Compose files, frontend flows and test coverage. Phase 6 was not started. Existing databases, named volumes and other files were preserved.

| Phase / requirement area | Result | Actual evidence and remaining limits |
| --- | --- | --- |
| Phase 1 — workspaces and application foundation | Verified | Root npm workspaces contain `apps/web`, `apps/api`, `apps/worker`, `apps/browser` and the four shared packages. The responsive shell has desktop collapse/mobile navigation; the route map covers all requested placeholder sections and the Dashboard and Websites pages do not invent results. Nest config validation, `/api/v1`, Swagger and liveness are implemented. Lint, typecheck, unit/browser tests and build pass. |
| Phase 2 — Compose infrastructure and database foundation | Verified, with operation limits | Development/test/prod Compose files validate. Test PostgreSQL, Redis and SeaweedFS report healthy; the generated-PNG integration test exercises live private SeaweedFS. Prisma validates and the isolated test database reports six migrations with none pending. The database integration test enforces active-baseline uniqueness. Phase 2 recorded a persistence-after-container-recreation check; it was not repeated during this audit to avoid disrupting the existing services. |
| Phase 3 — authentication and authorization | Verified | API integration covers registration normalization/duplicates, user role restrictions, invalid credentials, login, logout, logout-all, expiry, Origin/CSRF checks, Redis rate limiting, admin access, workspace isolation, single-use/expired reset tokens and session revocation. Source uses Argon2id, HMAC-hashed opaque session/reset tokens and HTTP-only cookies. Frontend unit and Playwright smoke tests pass. A real SMTP relay was not exercised in this audit. |
| Phase 4 — websites, pages and configuration | Verified after fixes | Website API integration covers create/list/search/filter/pause/resume/delete, cross-user isolation, roles, per-page configuration, URL scope, viewports and maintenance windows. Frontend has tested wizard/list states, detail and settings forms, loading/error handling and direct API calls. Fixed nullable description clearing and added coverage for page-config PUT and maintenance-window DELETE. A real browser-to-API website configuration E2E flow is not present; component/UI and backend integration tests run separately. |
| Phase 4 — SSRF and authorization scope | Verified after fix | IPv4/IPv6, DNS answer-set checks, pinned lookup, redirect revalidation and exact origin/path scope tests exist. Independent probing found multiply encoded path escapes accepted by the scope check. The shared monitoring package now rejects nested percent encodings that can produce slash, backslash, dot or control characters, with regression cases including individually encoded inner bytes. No target website requests were made. |
| Phase 5 — private storage, metadata, quotas and retention | Verified after fixes | Live SeaweedFS integration verifies anonymous GET denial, signed download success/expiry, metadata, deletion and idempotence. API/database integration covers ownership, quota, baseline retention, job retention, orphan retry and storage failure. Fixed page deletion to release its committed reservation. Also capped configurable object/image limits to the matching PostgreSQL checks, preventing accepted uploads from failing only at metadata persistence. There is intentionally no screenshot capture, public upload route or storage UI. |
| Frontend/backend controls across completed phases | Partially verified end-to-end | Auth Playwright smoke tests verify protected redirect and registration fields. Website wizard/list component tests verify UI behavior and API client credentials; API integration exercises the website endpoints. Storage has no Phase 5 UI. Settings/detail website controls do not have full browser E2E coverage, and mobile layouts were not visually reviewed at device sizes. |

### Commands run for this cross-phase audit

- `npm ci`: passed from `package-lock.json` (1232 packages added). npm reported 27 findings (19 moderate, 8 high); optional install scripts for `@parcel/watcher`, `@scarf/scarf` and `esbuild` remain unapproved and were not enabled.
- `npm run lint`: passed.
- `npm run typecheck`: passed across all workspaces.
- `npm test`: passed — API 22/22, Playwright 2/2, web 6/6 and storage 12/12.
- `npm run test:integration`: passed — SeaweedFS 1/1, database 1/1, API 23/23. The six existing migrations were present with no pending migration.
- `npm run build`: passed for Prisma/database, monitoring, storage, API, web and worker.
- Prisma schema validation: passed.
- Docker Compose `config --quiet`: passed for development, test and production. The existing test PostgreSQL, Redis and SeaweedFS services all reported healthy.
- `npm audit --omit=dev --json`: reported four high findings through Prisma 7.10.1 and its config/effect/mysql2 dependency graph. npm's offered fix is a major Prisma downgrade to 6.19.3, so no automatic or incompatible change was applied. Review this before production.
- Remote GitHub Actions, staging/production app containers, Caddy routing and production deployment were not run. This checkout has no `.git` directory, so no Git diff/status was available.

### Additional defects corrected

- The Phase 4 authorized URL path check now catches nested and mixed percent-encoded traversal/separators/control characters. Regression cases are in `apps/api/src/security/outbound-url-security.spec.ts`.
- Website settings can now clear an existing description by sending `null`; integration verifies the saved database/API result.
- Storage runtime overrides cannot exceed the database screenshot size, width, height or pixel checks. `packages/storage/src/config.spec.ts` covers the supported boundary.
- The Phase 5 verification record above contains the prior reservation-release fix and anonymous object-access check.

### Outstanding verification limits

- No UI E2E test performs the complete website setup/edit flow against the real API. Existing component and API integration tests cover the pieces separately.
- Full mobile visual/accessibility review, real production SMTP delivery, alternate S3 provider behavior, production Caddy/routing and production backups were not exercised.
- The monitoring checks, BullMQ consumers, Playwright capture, visual comparisons/baseline workflow, incident processing and notifications remain outside Phases 1–5. This audit does not implement Phase 6.

## Phase 7 completion record (2026-12-22)

### Completed functionality

- Added the `@sitesentinel/visual-comparison` shared package. It validates PNG signatures, CRCs, dimensions, pixel counts and input size, then uses Pixelmatch with independent color-sensitivity and alert thresholds. Anti-aliased pixels are excluded from changed-pixel counts.
- The comparator returns `NO_BASELINE`, `UNCHANGED`, `WITHIN_TOLERANCE`, `CHANGED`, `SIZE_MISMATCH` or `COMPARISON_FAILED`. It records total, compared, ignored and changed pixels, percentage, elapsed time, threshold state and errors. Ignored rectangle unions are excluded from the percentage denominator; fully masked inputs fail explicitly.
- Size mismatches preserve both original screenshot records and produce no resized image. Changed inputs generate a transparent difference PNG and highlighted overlay. An 8-pixel grid clusters changes into at most 100 affected-region boxes, marking truncation when needed. Inputs are capped at 20 MiB, 7,680 × 12,000 and 6 million pixels; comparison work has a 15-second budget.
- Capture mask rectangles are stored in screenshot metadata. The worker finds only an approved baseline for the exact page, viewport and capture configuration hash, loads both private PNGs through HMAC-authenticated internal API routes, compares them, writes private diff artifacts through the same trusted boundary, and persists a deterministic, retry-safe comparison record. It never promotes or alters a baseline.
- Above-threshold `CHANGED` comparisons publish a deterministic `visual-comparison-events` BullMQ job for later incident processing. Website detail history displays status, pixel counts/percentage, thresholds, duration, affected boxes, errors and short-lived private previews for generated artifacts.
- Added deterministic fixtures for identical content, changed color/text area, missing button, shifted section, dimensions, ignored dynamic regions, below/above threshold, invalid PNG data and generated difference/overlay images.

### Database changes

- Added forward-only migration `20261222160000_visual_comparison_engine` for comparison statuses/metrics, per-screenshot mask rectangles, image artifact references, bounding boxes and error details.
- Added `20261222170000_visual_comparison_website_reference` to persist and constrain the website reference for each comparison and backfill any existing rows from their page relationship.
- Prisma relationships preserve website/page/viewport identity for the actual screenshot and foreign-key the baseline, diff and overlay screenshot records. Unique `(monitoring_job_id, actual_screenshot_id)` makes comparison persistence idempotent.
- The isolated test database has nine migrations applied with no pending migrations. No reset or volume deletion was used.

### API and UI changes

- `GET /api/v1/websites/:websiteId/pages/:pageId/visual-checks` now returns serialized comparison summaries and artifact availability. Pixel counts use decimal strings so PostgreSQL `BigInt` values serialize safely.
- `GET /api/v1/internal/worker/visual-captures/:jobId/screenshots/:viewportId/:role/:screenshotId/input` serves only the active job's current screenshot or a matching approved baseline after HMAC verification.
- `POST /api/v1/internal/worker/visual-captures/:jobId/screenshots/:actualScreenshotId/:viewportId/artifacts/:comparisonId/:kind` persists worker-generated difference and overlay PNGs under deterministic private storage keys.
- Website detail comparison history uses authorized signed URLs for artifacts. Membership is checked server-side before history and preview URL access; internal image routes remain inaccessible to frontend session credentials.

### Dependencies and environment

- Added the shared `@sitesentinel/visual-comparison` workspace with pinned `pixelmatch` 5.3.0 and `pngjs` 7.0.0, plus pinned TypeScript/Jest development typings and test tooling. `apps/browser` now uses Pixelmatch 5.3.0 as well, keeping a single compatible pinned version across workspaces.
- No new environment variables. Existing per-page `pixelThreshold` defaults to `0.10`; the visual alert configuration defaults to `diffThreshold = 0.005` (0.5%).

### Setup and manual verification

In PowerShell from the repository root:

```powershell
Copy-Item .env.example .env
npm ci
npm run infra:up
npm run db:generate
npm run db:migrate:dev
npm run db:seed
```

Run `npm run dev:api`, `npm run dev:worker` and `npm run dev:web` in separate terminals. Sign in, register a website covered by ownership or written authorization, add an explicit page and configured viewport, then choose **Run Visual Check**. Inspect the result and previews on its website detail page. Until a baseline candidate has been approved, the expected comparison is `NO_BASELINE`; the approval/rejection/version/rollback workflow is not part of this phase.

### Verification results

- `npm ci`: passed from `package-lock.json`. npm reported 27 audit findings (19 moderate, 8 high) and warned that optional scripts for `@parcel/watcher`, `@scarf/scarf`, `esbuild` and `msgpackr-extract` were not approved; none were enabled.
- `npm run lint`: passed across API, browser, web, worker and visual-comparison workspaces.
- `npm run typecheck`: passed across all workspaces, including generated Prisma Client.
- `npm test`: passed — API 24/24, browser Playwright 12/12, web 10/10, worker 3/3, storage 12/12 and visual comparison 9/9 (70 tests total). Playwright printed a non-fatal Windows Node `UV_HANDLE_CLOSING` assertion; the suite exited successfully with all 12 tests passed.
- `npm run test:integration`: passed — private storage 1/1, database 1/1 and API 24/24. The API integration initially exposed raw Prisma `BigInt` serialization in comparison history. The response mapper was corrected to return only safe serialized comparisons, and the complete integration run then passed.
- `npm run build`: passed for Prisma/database, monitoring, storage, visual comparison, API, browser, Next.js web and worker.
- `npm run db:migrate:test`: passed; Prisma reported nine migrations and no pending migrations.
- Docker Compose `config --quiet`: passed for development, separate test, and production plus capture-service configurations.
- The full HTTP/API/queue/worker/browser/storage pipeline against a real authorized public target was not run. Unit, browser fixture, worker and database/API integration suites exercised its components separately. Remote GitHub Actions was not run.

### Known limitations and next phase

- Baseline candidate review, approval/rejection, version history and rollback are not implemented. Without a matching approved baseline, comparisons correctly return `NO_BASELINE`.
- `visual-comparison-events` has a producer but no incident consumer; incident lifecycle and notifications remain future work. Recurring monitoring schedules are not implemented.
- Pixelmatch and bounded dimensions constrain work, but the 15-second comparison budget is checked after synchronous comparison completes; the current limits cap expected work, but this is not an interruptible hard CPU timeout.
- Full-system E2E against a real authorized site, remote CI, production storage/proxy routing and Linux VPS behavior remain unverified.

## Independent verification of Phase 8 (2026-12-23)

Phase 8 was rechecked against the original baseline management, versioning, visual changes, comparison viewer, review action, baseline page, audit and test requirements. No later phase was started. No database was reset, no persistent Docker volume was changed, and no unrelated changes were discarded.

| Requirement | Result | Actual evidence and remaining limits |
| --- | --- | --- |
| Baseline states and transitions | Verified | `BaselineStatus` contains `PENDING`, `ACTIVE`, `REJECTED` and `ARCHIVED`. `BaselinesService.approve` promotes a pending screenshot and archives the current active version; `reject` records a required reason; `restore` creates a new active version from an archived screenshot. `baselines.service.spec.ts` covers first approval, replacement, rejection, rollback and concurrent approval. |
| Version records and configuration compatibility | Verified in code/tests; live database not exercised | `Baseline` stores version, screenshot, approval actor/time/note, rejection reason/time, capture hash/snapshot and previous-version reference. `baselines.service.ts` uses serializable transactions, an advisory lock, a current-config check and a partial unique active index. `websites.service.ts` refreshes hashes transactionally when page URL, authorized root or timezone changes. Viewport selection is excluded from the shared hash; `websites.service.spec.ts` verifies changing selected viewports alone retains the existing baseline hash. The database migration was schema-validated but not applied in this environment. |
| `/visual-changes` listing | Verified by implementation and API tests | `visual-changes-page.tsx` renders website, page, viewport, difference, result, detection time and review state with search, status filters, sorting and pagination. `visual-comparisons.service.ts` scopes queries to workspace membership and maps legacy stored result enum values to current filters; service/DTO tests cover filtering, sorting, pagination and invalid sort values. |
| `/comparisons/[id]` viewer | Verified by component tests and source inspection | `comparison-viewer.test.tsx` checks both private images, bounding-box coordinates, slider, zoom, dimension mismatch and difference mode. The component also implements overlay, synchronized pan/zoom and full-screen controls while using `object-contain` for images with different dimensions. Full-screen interaction and live browser image delivery were not exercised against a running API. |
| Review actions and API wiring | Verified by unit and mocked UI tests | The viewer test checks that approval, acknowledgement and another visual check call their respective API paths. Baseline service tests cover reject and restore transactions, notes, ownership, compatibility and competing approvals. Real HTTP-to-PostgreSQL workflow tests were blocked by unavailable Docker services. |
| `/baselines` page | Verified by source inspection and service tests | `baselines-page.tsx` renders active/pending/history sections, screenshot previews, approval details, notes, rejection reasons and restore controls. It requests preview links through the membership-scoped screenshot endpoint. The component’s preview/history/restore path was not exercised against live storage or a running API. |
| Authentication, ownership and private screenshots | Verified by unit tests and source checks | Baseline/comparison reads filter by workspace membership; mutations reject viewer roles. `ScreenshotStorageService.downloadUrl` checks the screenshot’s website membership before returning a short-lived signed URL. `storage.service.spec.ts` verifies membership-scoped signing and cross-workspace 404 behavior. The live anonymous object-access integration test was not rerun because Docker is unavailable. |
| Schema, relationships and forward migration | Schema verified; migration application blocked | The forward-only Phase 8 migration changes baseline states, adds lineage/review fields, removes screenshot-only uniqueness to support restore versions, retains the composite screenshot/page/viewport foreign key, and creates the active/version uniqueness indexes. `prisma validate` and Prisma Client generation passed. No migration was applied because no test database was available. |
| Loading, errors and regression checks | Verified | Visual changes show a loading state for each debounced request. Comparison/baseline requests surface errors and route expired sessions to login. The complete existing API, browser, web, worker, storage and visual-comparison suites passed, covering earlier completed functionality represented in those suites. |

### Defects corrected during this verification

- Rejected unsupported sort keys/directions at DTO validation and added regression tests instead of allowing invalid Prisma order fields through.
- Mapped the UI’s normalized `CHANGED`, `UNCHANGED` and `COMPARISON_FAILED` filters to both current and legacy database enum values.
- Kept the first approved screenshot available to comparison history after approval, even though the comparison’s original `baselineId` remains null to preserve the original comparison record.
- Replaced a hard-coded bounding-box scale with an SVG view box based on screenshot dimensions so overlays follow the contained image at responsive sizes.
- Made capture fingerprints include page URL, authorized root and timezone, and refresh them transactionally when those values change. Viewport selection no longer invalidates baselines belonging to other viewports.
- Fixed the visual changes loading indicator for subsequent filter/search/sort requests and routed expired-session preview/history/restore errors back to login.

### Verification commands and results

- `npm ci --cache /tmp/sitesentinel-phase8-npm-cache`: passed from the updated lockfile. npm reported 27 audit findings (19 moderate, 8 high) and blocked existing unapproved optional install scripts; none were enabled.
- `npm test`: passed — API 41/41, browser Playwright 12/12, web 13/13, worker 3/3, storage 2/2 and visual comparison 9/9 (80 total).
- `npm run lint`: passed across all workspaces.
- `npm run typecheck`: passed across all workspaces; Prisma Client was regenerated from the current schema.
- `npm run build`: passed across database, shared packages, API, browser, web and worker. The build listed `/baselines`, `/comparisons/[id]` and `/visual-changes` as routes.
- `npm exec --workspace @sitesentinel/database -- prisma validate`: passed.
- Docker Compose `config --quiet`: passed for development, test and production/capture configurations using example environment files. `git diff --check` passed.
- PostgreSQL/Redis/SeaweedFS integration tests and migration deployment were not run: Docker reports that its daemon is unavailable, and `.env.test` is absent. No database migration was applied. Full capture against an authorized public website and remote GitHub Actions were not run.
- npm audit findings and the non-fatal Windows Playwright/Node assertion remain as recorded above; no automatic dependency downgrade was applied.
- Next recommended phase: baseline candidate review and approval/rejection/versioning. Preserve the current comparison and capture behavior and never replace an approved baseline automatically.

## Phase 8 completion record (2026-12-23)

### Completed functionality

- Added explicit `PENDING`, `ACTIVE`, `REJECTED` and `ARCHIVED` baseline lifecycle operations. The worker saves first captures and changed/size-mismatch screenshots as pending candidates; it compares only against an active baseline with the exact page, viewport and capture configuration hash.
- Workspace writers can approve a candidate with an optional note, reject it with a required reason, browse compatible versions and restore an archived screenshot as a new version. Approval and restore archive the current active row instead of overwriting it. Workspace membership and read-only role checks apply to all mutations.
- Approval, rejection, restore and comparison acknowledgement are transactionally stored with workspace audit entries. Approval/restore serialize on a transaction-scoped advisory lock; a partial unique index protects the single active baseline, and unique version keys include capture configuration. Capture settings changed since a screenshot was taken make that candidate ineligible for approval or restore.
- Added `/visual-changes` with real API-backed website/page/viewport, difference, result, detected time and review state data, search, result/review filters, sort controls and pagination.
- Added `/comparisons/[id]` with side-by-side, before/after slider, difference and overlay modes, changed-region boxes, zoom/pan, fullscreen, dimensions and mismatch handling, metrics, history/restore, acknowledgement, candidate review and another manual visual check.
- Added `/baselines` with authorized active and pending screenshot previews, previous/rejected versions, approval/rejection details, compatible history and restore actions. Private screenshot URLs continue to be issued only after workspace membership and screenshot ownership checks.
- Restored the missing shared storage/API source boundary that existing API, worker and lockfile workspaces referenced. Restored the shared generated-PNG integration fixture and added a storage adapter integration test for anonymous-access denial, authenticated reads, signed downloads and deletion.

### Database, API and environment changes

- Added forward-only migration `20261223120000_phase8_baseline_review`. It renames approved/superseded states to active/archived, preserves and snapshots compatible capture configuration, adds version lineage and review notes/timestamps, allows a screenshot to back multiple versions, and adds active/pending/unique-version safeguards plus comparison review fields.
- Added authenticated `GET /api/v1/baselines`, compatible history, approve/reject/restore routes, searchable `GET /api/v1/visual-comparisons`, authorized detail with short-lived private image URLs and comparison acknowledgement. New routes are documented in Swagger.
- No new runtime environment variables. Existing private S3 settings are reused. `packages/storage` lint and test integration scripts now point at the actual source and restored integration paths.

### Verification results

- `npm ci --cache /tmp/sitesentinel-phase8-npm-cache`: passed against the updated lockfile. npm reported 27 audit findings (19 moderate, 8 high) and blocked the existing unapproved optional install scripts; none were enabled.
- `npm run lint`: passed across all workspaces, including the restored storage integration files.
- `npm run typecheck`: passed across all workspaces. `npm exec --workspace @sitesentinel/storage -- tsc --noEmit -p tsconfig.test.json` also passed.
- `npm test`: passed — API 29/29, browser Playwright 12/12, web 12/12, worker 3/3, storage 2/2 and visual comparison 9/9 (67 tests total). The Playwright-managed Chromium build was installed for the browser suite.
- `npm run build`: passed for the database, monitoring, storage, visual comparison, API, browser, Next.js web and worker workspaces.
- `npm exec --workspace @sitesentinel/database -- prisma validate`: passed. Prisma-generated baseline index names were checked against the new migration.
- Docker Compose `config --quiet`: passed for development, test and production/capture-service configurations using their example environment files.
- Integration tests against PostgreSQL, Redis and SeaweedFS were not run: the Docker daemon is unavailable and `.env.test` is absent. No migration was applied to a database. Full authorized-public-site capture E2E and remote GitHub Actions were not run.

### Phase 8 known limitations and next work

- Only manual visual checks execute. Recurring scheduling, uptime/keyword/domain/SSL checks, incident consumers and notifications remain future work. `visual-comparison-events` still has no incident consumer.
- The transaction and migration behavior has unit, schema and generated-index validation, but still needs the isolated PostgreSQL/Redis/SeaweedFS integration run once the test services and `.env.test` are available.
- Full-system E2E against a real authorized site, remote CI, production storage/proxy routing and Linux VPS behavior remain unverified.

## Phase 9 completion record (2026-12-23)

### Completed functionality

- Added a lightweight Node HTTP/HTTPS checker. It reports HTTP status, elapsed response time, DNS, timeout, TLS, connection and redirect failures; follows only the configured number of redirects; checks configured successful status codes; and revalidates and pins every initial and redirected connection using the existing public-address and authorized-page-scope policy.
- Added bounded response reads for keyword matching. A page can require multiple expected keywords with case-sensitive or insensitive `ALL`/`ANY` behavior. The checker returns only the match outcome and never writes a response body to logs, queues or PostgreSQL. Keyword misses are recorded independently while HTTP availability can remain successful.
- Added an authenticated manual uptime job API and a dedicated `uptime-check` BullMQ queue/worker. The worker rechecks authorization, membership, page state, URL scope and configuration version; the existing HTTP checker runs without Chromium. Queue recovery re-enqueues durable queued jobs after worker restarts.
- Added idempotent logical check persistence keyed by monitoring job and page. Three consecutive `FAILURE`/`ERROR` checks open one outage; continued failures update it and a successful HTTP check resolves it. A transaction-scoped page lock and a partial unique index protect concurrent delivery and active outage uniqueness.
- Added one-time maintenance suppression. Checks executed in an enabled maintenance window are stored with `MAINTENANCE`, do not open or update an outage, and are omitted from uptime sample percentages and downtime totals. Overlapping maintenance duration is subtracted from incident downtime. Percentages are sample-based: successful non-maintenance checks divided by all non-maintenance checks in the selected time window.
- Added API-backed `/uptime` and website detail panels for current availability, response-time chart and aggregates, 24-hour/7-day/30-day uptime and downtime, status history, recent HTTP/keyword failures, active outages, configuration and manual checks.

### Database, API and environment changes

- Added forward-only migration `20261223140000_phase9_uptime_monitoring`: `MAINTENANCE` check status, keyword match mode and response/redirect/config limits, safe failure/redirect metadata, unique job/page check records and outage `last_seen_at`/failure counts with one active uptime incident per page. No existing data or volumes were reset.
- Added `GET /api/v1/uptime`, `GET /api/v1/websites/:websiteId/pages/:pageId/uptime` and `POST /api/v1/websites/:websiteId/pages/:pageId/uptime-checks`. New endpoints use session authentication, workspace membership checks, writer authorization for manual runs and Swagger descriptions.
- Added the `uptime-check` queue and worker with durable queue recovery. Interval settings are stored, but recurring schedules are intentionally prepared for Phase 12.
- No new environment variables. Existing Redis and outbound URL security configuration is reused.

### Verification results

- `npm ci --cache /tmp/sitesentinel-phase9-npm-cache`: passed. The default shared npm cache initially had an ownership/cache collision, so installation was retried with a clean task-specific cache. npm reported 27 audit findings (19 moderate, 8 high) and blocked existing optional install scripts; none were enabled.
- `npm test`: passed — API 46, browser Playwright 12, web 15, worker 8, monitoring 8, storage 2 and visual-comparison 9 (100 total).
- `npm run lint`: passed across all workspaces.
- `npm run typecheck`: passed across all workspaces.
- `npm run build`: passed across database, shared packages, API, browser, web and worker. `/uptime` was included in the Next.js route output.
- `npm exec --workspace @sitesentinel/database -- prisma validate`: passed.
- `npm run test:integration`: passed against isolated test Compose services — storage 1/1, database 1/1 and API 25/25. All 11 forward migrations are applied to `sitesentinel_test`; the final migration command reported no pending migrations. API integration assertions cover uptime listing, page stats, manual enqueue, queue conflict, job ID serialization, viewer rejection, cross-workspace denial, latency aggregates, sample percentage and maintenance-adjusted downtime. The API integration queue is mocked.
- Controlled local HTTP tests passed for success, HTTP 500, timeout, redirect tracking/limit, missing keywords, match modes, body cap, DNS/TLS classification and redirect policy calls. Worker tests cover three failures, continued outage updates, recovery, maintenance suppression, duplicate logical delivery and revoked access.
- Docker Compose `config --quiet` passed for development, test and production/capture configurations. The isolated test services and their newly created test-only named volumes remain intact; no existing application database or volume was reset or removed. `git diff --check` passed after the documentation update.
- Not exercised: a successful HTTPS request against a local TLS server, recurring checks (Phase 12), external alert delivery, a browser-to-live-API check, or uptime worker execution against Redis and PostgreSQL. The HTTPS request branch is implemented and TLS certificate failures are classified, but that handshake was not verified end to end. Linux VPS deployment was not run.

### Independent Phase 9 verification

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| Lightweight HTTP/HTTPS checks, status, latency, timeouts, DNS/TLS/connection errors, redirects, configured success codes and body limits | Implemented; HTTP path tested, successful HTTPS handshake untested | `packages/monitoring/src/uptime-http-check.ts` uses Node HTTP(S), timeout handling, bounded reads, configured status codes, redirect limits and the existing URL validator/pinned lookup for each hop. `uptime-http-check.spec.ts` exercises controlled HTTP success, 500, timeout, redirect and body-cap cases and error classifications. No successful local TLS certificate fixture was used. |
| Keyword configuration and separate outcomes | Verified | `website-settings.tsx` exposes expected status codes, multiple keywords, case sensitivity and `ALL`/`ANY`. DTO validation and API integration preserve the config snapshot. `uptime-http-check.spec.ts` tests case-sensitive/insensitive matching and missing terms; `uptime-check.processor.spec.ts` verifies keyword misses remain separate from HTTP status. The checker returns metadata only; no response body field exists in the job or check record. |
| Consecutive failures, outage updates/recovery and duplicate delivery | Verified in worker tests; DB concurrency not exercised live | `UptimeCheckProcessor` takes a page-scoped transaction lock and records at most one check per job/page. Worker tests assert the third failure opens an incident, further failures update it, success resolves it and repeated delivery adds no check. The migration has a unique logical-check index and partial unique active-outage index. A simultaneous real-worker/DB race was not run. |
| Scheduled maintenance, missed-check recording and uptime treatment | Verified for one-time windows | Website settings/API integration creates, disables and removes a dated window and rejects invalid periods/timezones. Worker tests verify an in-window check is saved as `MAINTENANCE` without an HTTP request or outage change. PostgreSQL integration asserts maintenance samples are excluded and a 30-minute overlap is subtracted from a 90-minute incident, leaving 3,600,000 ms downtime. Recurring maintenance windows are not implemented. |
| Current status and all requested uptime/latency statistics | Verified against PostgreSQL integration | API integration checks current status, 24-hour sample uptime (1/2 = 50%), last success/failure timestamps, average 240 ms, min 80 ms, max 400 ms, P95 384 ms and maintenance-adjusted total downtime. The page endpoint returns the latest and recent checks, configuration and outage history. |
| `/uptime` and website-specific UI | Verified by implementation, UI tests and production route output | `uptime-dashboard.tsx` shows searchable/paginated registered pages. `uptime-page-panel.tsx` renders availability, chart, history bars, HTTP status history, failures, downtime, stats, configuration and manual check state. UI tests verify the status-code settings form and that a recent prior check cannot falsely complete a new manual check. The production build includes `/uptime`; a live browser-to-API run was not performed. |
| Manual uptime queue and worker integration | Verified at boundaries; live worker not exercised | The API integration checks `202`, the persisted config snapshot, enqueue call and duplicate active-job `409`. `worker.runtime.ts` creates the dedicated BullMQ worker and queue recovery path. Worker processor tests use a controlled checker and mocked Prisma; an actual BullMQ uptime job against Redis/PostgreSQL was not run. |
| Authentication, ownership and authorization | Verified | API integration checks anonymous POST `401`, viewer POST `403` and another workspace’s page history `404`. Service tests check viewer writes and scoped history; worker tests check revoked membership and authorization. All reads are membership-scoped and manual runs revalidate the written-authorization record and page URL scope. |
| Loading and failure handling | Verified by source and targeted tests | The panel shows loading, queueing, retry/timeout and API error states and redirects expired sessions. A UI regression test covers polling; `uptime.service.spec.ts` verifies Redis enqueue failure marks the job `FAILED` and returns service unavailable. |
| Schema relationships and forward migration | Verified | Prisma schema validation passed. `20261223140000_phase9_uptime_monitoring` adds check metadata/status, job/page dedupe and active outage uniqueness without a reset. The isolated test DB has all 11 migrations applied and reported no pending migration. No development, staging or production database was migrated. |
| Previously completed behavior | Verified by regression suites | Full API, Playwright browser, web, worker, monitoring, storage and visual-comparison suites passed (100 tests); integration storage, database and API suites passed (27 tests). Existing Phase 8 files and worktree changes were preserved. |

### Defects fixed during independent verification

- The manual-check panel could accept a previous check completed within one second of enqueue as the new result. Check records now include their logical job ID, and polling waits for that exact ID. `uptime-page-panel.test.tsx` reproduces and covers the prior-check race.
- API configuration accepted an empty successful-status list, making every response fail. Validation now requires at least one status code, with an API integration regression assertion.
- A trailing comma or newline in the successful-status form was treated as status code `0`. Blank tokens are now ignored; `website-settings.test.tsx` verifies `200,` saves `[200]`.
- Added explicit coverage for queue unavailability, viewer denial, cross-workspace history denial, status/latency statistics and maintenance-adjusted downtime.

### Known limitations and next work

- Recurring uptime/keyword scheduling remains Phase 12. Only manual HTTP checks execute in Phase 9. The existing notification channel delivery path is not implemented, so this phase records/suppresses outage incidents but does not send email/chat/webhook messages.
- Maintenance windows are currently one-time ranges; recurring maintenance rules do not execute. Successful local HTTPS handshakes and live BullMQ uptime job execution were not tested. No development, staging or production database was migrated. The integration suite exercised HTTP API behavior with a mocked queue provider; worker tests use mocked Prisma.

## Phase 10 completion record (2026-12-23)

### Completed functionality

- Added maintained public-suffix-based registrable-domain extraction through `tldts`, including subdomains, multi-label suffixes such as `example.com.pk` and internationalized domain names. Lookups are keyed to the registrable domain so subdomains share cached registry data.
- Added IANA RDAP bootstrap discovery and validated parsing for registration and expiry events, registrar details and domain statuses. RDAP/WHOIS reads have a 5-second request timeout and a 1 MiB response bound. RDAP uses the shared outbound URL validation and pinned DNS connection path; redirects are not followed automatically. Registry hosts are rate limited.
- Added bounded WHOIS fallback through a fixed TLD-to-registry list, including `whois.pknic.net.pk` for `.pk`. WHOIS targets cannot be provided by users; resolved endpoints must be public, and response bytes/time are bounded. Unsupported registries report `UNKNOWN` rather than inventing an expiry.
- Added a dedicated `domain-monitoring` BullMQ queue, durable job records, worker, queue recovery and per-registrable-domain database cache with a 24-hour lifetime. A transaction-scoped domain advisory lock and unique `(monitoringJobId, websiteId)` key protect cache races and duplicate deliveries.
- Added manually verified expiry dates with verification time, user, note, audit log and immutable `MANUAL` history rows. Automated results do not overwrite these values; an automatic expiry checked after the manual verification becomes the preferred display source. Registry response bodies are discarded.
- Added configurable reminder day milestones (defaults 60, 30, 14, 7 and 1) plus expiry events. `DomainReminderEvent` deduplicates website/domain/expiry/milestone combinations, repeated verification does not duplicate events, and a changed expiry cancels pending events for the older date.
- Replaced the `/domain-ssl` placeholder with an API-backed page showing domain, registrar, registration and expiry dates, remaining days, source, last check, registry status, manual verification form, lookup history, search/pagination and refresh status. Website settings allow reminder-day configuration.

### Database, API and environment changes

- Added forward-only migration `20261223160000_phase10_domain_expiration`: adds `MANUAL`/`UNKNOWN` sources, website reminder and manual verification fields, domain status/manual-check metadata, per-job domain-check uniqueness and the deduplicated `domain_reminder_events` table.
- Corrected the existing Prisma `DomainCheck.errorCode` mapping to `error_code`, matching the original foundation migration. The discrepancy was caught by the live API integration test before the domain listing passed.
- Added authenticated `GET /api/v1/domain-expiration`, `GET /api/v1/websites/:websiteId/domain-checks`, `GET /api/v1/domain-check-jobs/:jobId`, `POST /api/v1/websites/:websiteId/domain-checks` and `PUT /api/v1/websites/:websiteId/domain-expiration`. Reads are workspace-member scoped; writes reject VIEWER users and require stored website authorization. New routes are documented in Swagger.
- Added `domainReminderDays` to website create/update monitoring DTOs and the settings form. No environment variables or Docker services changed.

### Verification results

- `npm ci --cache /tmp/sitesentinel-phase10-npm-cache`: passed; installed 1,249 packages. npm reported 27 audit findings (19 moderate, 8 high) and blocked five install scripts not in the repository allowlist. No audit fix or script approval was applied.
- `npm test`: passed — API 49, browser Playwright 12, web 16, worker 12, monitoring 15, storage 2 and visual-comparison 9 (115 tests total).
- `npm run test:integration`: passed — storage 1, database 1 and API 26 (28 tests total). The domain integration case checks anonymous access, workspace scoping, manual verification, audit/history persistence, deduplicated reminders, changed-expiry cancellation, manual refresh enqueue and cross-workspace job denial. API queue providers are mocked in this suite; the worker is covered with mocked Prisma and synthetic registry responses.
- `npm run lint`: passed across all workspaces.
- `npm run typecheck`: passed across all workspaces.
- `npm run build`: passed across all workspaces; Next.js output included `/domain-ssl`.
- `npm exec --workspace @sitesentinel/database -- prisma validate`: passed. `npm run db:migrate:test` applied the new migration to the guarded `sitesentinel_test` database. A second deploy reported no pending migrations.
- Development/capture, test and production/capture Docker Compose configurations all passed `docker compose config --quiet`. `git diff --check` passed after the final documentation edit.
- No application database was reset, no persistent Docker volume was removed, and no deployment or live registry request was made. Existing Phase 8/9 worktree changes were retained.

### Known limitations

- Only user-triggered domain refreshes execute in Phase 10. The queue/worker are ready for the recurring daily schedule planned for Phase 12.
- Reminder events are prepared and deduplicated, but notification delivery is not part of this phase. The notification module can consume these records later.
- WHOIS fallback is deliberately limited to the explicit trusted destination map; domains without reliable RDAP data and without a mapped WHOIS server remain `UNKNOWN`.
- Registry access was verified with synthetic RDAP/WHOIS fixtures, not live external registries. A real BullMQ worker execution against Redis/PostgreSQL was not run; API integration overrides the queue, and worker logic is unit tested against Prisma mocks.

### Independent Phase 10 verification (2026-12-23)

- Re-read the original Phase 10 requirements, root `AGENTS.md` and the web app instructions, then reviewed the registry parser/transport, domain API, worker, schema/migration, frontend, tests and existing Phase 8/9 regression coverage.
- Fixed permissive registry-date parsing that could interpret ambiguous or partial WHOIS dates and could shift textual dates by the host timezone. Only explicit supported calendar formats are now accepted, and expiration-only dates use the end of the UTC date. Added tests for ambiguous, partial and invalid dates.
- RDAP lookup now tries each IANA bootstrap base URL. WHOIS DNS resolution and socket work are bounded by the configured timeout. Worker transactions recheck and lock current website authorization/configuration after network lookup, so a configuration change during a request cancels stale work.
- Reminder setting changes now cancel removed milestones, prepare newly selected milestones from the effective current date, and upsert/reactivate deduplicated events. Integration coverage removes and restores milestone settings. Expiration at the exact current timestamp is shown as expired, and load failures do not show a misleading empty-state message.
- Final `npm ci --cache /tmp/sitesentinel-verification-npm-cache`: passed; installed 1,249 packages. npm reported 27 audit findings (19 moderate, 8 high) and blocked five install scripts outside the allowlist. No audit fix or script approval was applied.
- Final `npm test`: passed — API 50, browser Playwright 12, web 17, worker 13, monitoring 17, storage 2 and visual-comparison 9 (120 total). The domain page suite includes refresh/manual-save plus loading and API-failure state assertions.
- Final `npm run test:integration`: passed — storage 1, database 1 and API 26 (28 total). `sitesentinel_test` already had all 12 migrations applied; the migration command reported no pending migrations. The domain integration test verifies workspace scoping, manual history/audit, renewal cancellation, reminder deduplication and milestone removal/restoration. API queue providers are mocked.
- Final `npm run lint`, `npm run typecheck`, `npm run build`, Prisma validation and `git diff --check`: passed. Production build includes `/domain-ssl`.
- Test Compose config passed using `.env.test`. Development/capture and production/capture config checks passed with temporary validation-only environment values because this checkout has no local `.env`; no containers were started or changed by these config checks. No database was reset, no persistent volume was removed and no application data was deleted.
- Not exercised: live IANA/RDAP or WHOIS calls, real registry DNS/connection timeouts, or a real BullMQ worker processing against Redis/PostgreSQL. RDAP/WHOIS behavior uses synthetic fixtures; API integration mocks the queue and worker tests mock Prisma. Daily scheduling and notification delivery remain planned work outside Phase 10.

## Phase 11 completion record (2026-12-23)

### Completed functionality

- Added a Node.js TLS certificate inspector for authorized HTTPS hostnames. It uses SNI for DNS names, Node's normal trust store and hostname verification, bounded connection time, the existing public-destination validator and pinned DNS results. It records issuer, subject, serial, SANs, validity dates, days remaining at check time, SHA-256 fingerprint, TLS protocol, verification status and error details.
- Failed certificate validation is inspected with a separate diagnostic TLS handshake that sends no HTTP/application data. Trusted checks remain `rejectUnauthorized: true`; the diagnostic path does not change global or normal request verification.
- Added certificate statuses `VALID`, `EXPIRING_SOON`, `EXPIRED`, `NOT_YET_VALID`, `HOSTNAME_MISMATCH`, `UNTRUSTED`, `CONNECTION_FAILED` and `UNKNOWN`. Expiry milestones are prepared at 60, 30, 14, 7 and 1 day plus expiry; changed certificate expiration dates cancel superseded reminder events. Each logical job can create one history row, and duplicate delivery is idempotent.
- Added dedicated `certificate-monitoring` BullMQ queue, worker, recovery path and authorized manual inspection API. Recurring daily checks remain prepared for Phase 12.
- Expanded `/domain-ssl` with a separate SSL/TLS section showing certificate state, issuer/subject, validity, remaining days, fingerprint, SANs, protocol, verification details, last check, expandable history and a working refresh action. Domain registration remains a visually distinct section.

### Database, API and environment changes

- Added forward-only migration `20261223180000_phase11_certificate_monitoring`. It maps legacy certificate `check_status` values into certificate-specific statuses, records certificate metadata and point-in-time days remaining, adds unique `(monitoringJobId, websiteId)` history protection and creates deduplicated `certificate_reminder_events` linked to Website with cascade deletion.
- Added authenticated `GET /api/v1/certificate-expiration`, `GET /api/v1/websites/:websiteId/certificate-checks`, `GET /api/v1/certificate-check-jobs/:jobId` and `POST /api/v1/websites/:websiteId/certificate-checks`. Reads are membership scoped; manual checks require a non-viewer, recorded written authorization, active website, enabled certificate monitoring and a validated HTTPS destination.
- No new environment variables or Docker services. Existing Redis and outbound URL validation are reused.

### Verification results

- `npm run test:integration`: passed — storage 1/1, database 1/1 and API 27/27 (29 integration tests total). The guarded migration was applied to `sitesentinel_test`; no reset or volume removal was used. API queue providers were mocked.
- `npm test --workspace=@sitesentinel/worker`: passed — 24 tests, including real local TLS servers with test-only certificate fixtures and processor coverage for expiry reminders, renewal, duplicate delivery and revoked authorization.
- `npm test --workspace=@sitesentinel/web`: passed — 18 tests, including certificate display and manual refresh polling.
- `npm test --workspace=@sitesentinel/api`: passed — 50 tests.
- API and worker lint passed. Workspace typechecks passed for API, worker and web after regenerating and building Prisma Client.
- Prisma format, generation and database build passed. The guarded migration ran against the isolated test database with the expected `*_test` name.
- Final `npm ci --cache /tmp/sitesentinel-phase11-npm-cache`: passed, installing 1,249 packages. npm reported 27 audit findings (19 moderate, 8 high) and blocked five optional install scripts outside the allowlist; no audit fixes or script approvals were applied.
- Final root `npm test`: passed — API 50, browser 12, web 18, worker 24, monitoring 17, storage 2 and visual-comparison 9 (132 tests total).
- Final root `npm run lint`, `npm run typecheck` and `npm run build`: passed across workspaces. The production build includes `/domain-ssl`.
- Final `npm exec --workspace=@sitesentinel/database prisma validate` and `npm run db:migrate:test`: passed. `sitesentinel_test` has 13 forward migrations and none pending. Development, test and production/capture Compose configurations passed `docker compose config --quiet`.
- `git diff --check` passed. No development, staging or production database was migrated, no application data or Docker volume was deleted, and no deployment was performed.

### Known limits

- Certificate checks are manual in Phase 11; the dedicated queue and recovery logic are ready for daily scheduling in Phase 12.
- Reminder rows are prepared for a notification consumer; no email/chat delivery was added in this phase.
- Certificate fixtures and API data were verified locally. Live public certificate checks and worker execution against Redis/PostgreSQL were not run. No development, staging or production database was migrated.

### Independent Phase 11 verification (2026-12-23)

Re-read the Phase 11 requirements and inspected the TLS inspector, worker processor/runtime, certificate API, UI, Prisma schema/migration, fixtures and tests. Fixed one UI boundary defect: a certificate whose status was `EXPIRED` but whose rounded `daysRemaining` was `0` displayed “0 days”; it now displays “Expired”. Added a regression test and direct inspector coverage for `EXPIRING_SOON` and `NOT_YET_VALID`.

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| TLS inspection returns hostname, issuer, subject, validity dates, remaining days, fingerprint, SANs, TLS protocol, verification state and error | Verified | `apps/worker/src/certificate-inspector.ts` extracts the requested peer fields. Local TLS tests assert issuer, subject, validity, fingerprint, SANs and protocol; API integration verifies persisted metadata and computed remaining days. |
| SNI, hostname verification and outbound destination protections | Verified | Inspector uses SNI for DNS names, `checkServerIdentity`, `validatePublicHttpUrl` and `createPinnedLookup`. A default inspector test confirms loopback rejection before socket access. Valid/mismatch local TLS fixtures exercise hostname verification. |
| All eight certificate statuses; diagnostic inspection remains isolated | Verified | Worker TLS tests cover `VALID`, `EXPIRING_SOON`, `EXPIRED`, `NOT_YET_VALID`, `HOSTNAME_MISMATCH`, `UNTRUSTED` and `CONNECTION_FAILED`; the API integration test verifies the initial `UNKNOWN` state. Inspector code also returns `UNKNOWN` when validity metadata is absent. Trusted sockets use `rejectUnauthorized: true`; only a separate diagnostic handshake uses `false`, sends no application data and leaves global TLS defaults unchanged. |
| Expiry milestones and renewal tracking | Verified | Processor tests assert 60/30/14/7/1-day and expired event preparation, deduplication, cancellation of superseded events after renewal, duplicate job delivery and already-expired handling. Prisma has the unique website/hostname/expiry/milestone key. |
| `/domain-ssl` certificate display, history, refresh, loading/error handling and distinction from domain registration | Verified | UI component tests check TLS details, opening/closing certificate history, refresh POST/job polling and the `EXPIRED` at zero-days correction. Dashboard tests cover loading and API failure states. Production build emitted `/domain-ssl`; the certificate panel has a separate indigo SSL/TLS section. |
| Authenticated API, ownership and manual worker flow | Verified; live queue processing not exercised | API integration checks anonymous `401`, viewer `403`, cross-workspace history/job `404`, duplicate active request `409`, authorized `202` enqueue and persisted result retrieval. Controller has Swagger operation/response docs. API integration mocks the BullMQ provider. |
| Database relationships and migration | Verified | Prisma validation passed; the test database reported 13 migrations and no pending migrations. Integration tests used `sitesentinel_test`. `CertificateCheck` cascades with Website, sets an optional job reference null on job deletion, and uniquely indexes `(monitoringJobId, websiteId)`; reminders cascade with Website and have a dedupe unique key. |
| Required TLS fixtures and regression coverage | Verified | Worker tests use local TLS services for trusted valid, expired, self-signed, mismatched and unavailable services. Processor tests cover renewal and reminders. Root unit/browser tests passed: API 50, browser 12, web 19, worker 25, monitoring 17, storage 2 and visual-comparison 9 (134 total). |
| Previously completed functionality | Verified | The same full test suite passed, plus `npm run test:integration`: storage 1/1, database 1/1 and API 27/27 (29 total). The API integration suite includes prior workspace, website, storage, uptime and domain flows. |
| Clean install, lint, typecheck, production build, Prisma and Docker configuration | Verified | `npm ci --cache /tmp/sitesentinel-phase11-npm-cache` installed 1,249 packages; npm reported 27 audit findings and blocked five install scripts, which were not approved. Root lint, typecheck and build passed; Prisma validation passed; test, development/capture and production/capture Compose `config --quiet` checks passed; `git diff --check` passed. Test Postgres, Redis and object storage containers were healthy. |

Not tested: a live public certificate endpoint, live DNS rebinding conditions, or a real certificate worker consuming BullMQ jobs against Redis and PostgreSQL. API queue integration is mocked; the worker uses local fixtures and mocked Prisma. Daily recurrence and notification delivery remain outside Phase 11 and are planned for later work. No existing data was deleted, no database was reset, and no persistent Docker volume was removed.

## Phase 12 completion record (2026-12-23)

### Completed functionality

- Added persistent BullMQ v6 job schedulers for visual capture per enabled page/viewport, uptime and keyword per enabled page, and domain/TLS checks per enabled website. Scheduler reconciliation uses website timezone settings, captures an immutable configuration snapshot and hash, updates interval changes, removes obsolete Redis schedules, and increments a database generation when monitoring is paused or resumed. Startup and periodic reconciliation restore schedules after application restarts.
- Scheduled queue events are converted into database-backed logical `MonitoringJob` records with deterministic `(queueName, dedupeKey)` uniqueness. The dispatcher rechecks website authorization, page/configuration state, schedule generation, maintenance and lateness before work; stale work is skipped, old occurrences are marked `MISSED`, and deleted schedules are ignored. Retry delivery reuses the same logical monitoring job and the existing check/screenshot/comparison uniqueness protections.
- Split visual work into a dedicated screenshot-capture queue and a separate deterministic per-viewport visual-comparison queue. The capture job waits for the idempotent comparison result; a retry reuses completed comparison work or requeues a failed comparison. The downstream comparison-event queue handles delivery event preparation.
- Integrated worker consumers for visual capture, visual comparison, comparison events, uptime, domain expiry, TLS certificates, notification delivery, storage cleanup and monitoring-history cleanup. Visual/comparison/uptime/domain/TLS concurrency defaults are 1/2/10/2/5; a Redis lease gate limits all concurrent checks per website (default 1). `WORKER_ID`, queue concurrency and per-site gate settings are exposed in `.env.example`.
- Added bounded three-attempt exponential queue retries, per-operation request/capture timeouts, stalled-job detection, final failure persistence, durable pending/stale-running reconciliation, worker identity and structured job lifecycle logs. Workers close cleanly on shutdown. Failed monitoring jobs can be retried by authorized workspace writers through the history API.
- Added `/history` with loading/error/empty states, website/page, status, scheduled/last/next check, duration, attempt/worker and sanitized failure details, type/status/search filters, pagination and functional retry actions. `GET /api/v1/monitoring-jobs` is workspace scoped; `POST /api/v1/monitoring-jobs/:jobId/retry` rejects viewers and non-failed/stale jobs.
- Persistent daily schedulers invoke the existing screenshot/orphan and monitoring-history cleanup services. Cleanup runs persist type, dedupe key, schedule/start/end, duration, attempt, worker, outcome, records processed and reclaimed bytes. Screenshot objects linked to any baseline remain protected.
- Notification event/delivery queue plumbing and a periodic due-delivery sweep are present. Because no notification-channel configuration/decryption or provider sender exists in this repository, enabled channel deliveries are explicitly marked `FAILED` with `DELIVERY_TRANSPORT_UNAVAILABLE`; they are never reported as sent. Provider delivery remains incomplete.

### Database, API and environment changes

- Added forward-only migration `20261223200000_phase12_scheduling_background_processing`. It adds schedule and background-job enums, persisted `monitoring_schedules`, monitoring job schedule/worker/retry links and dedupe indexes, and `background_job_runs` with cleanup measurements. Website/page/viewport schedule targets cascade on deletion; historical jobs can outlive a schedule.
- Added the authenticated, documented monitoring-history list and retry endpoints. Existing cleanup API is called only through HMAC-authenticated internal worker routes.
- Added `WORKER_ID`, `VISUAL_CAPTURE_CONCURRENCY`, `VISUAL_COMPARISON_CONCURRENCY`, `UPTIME_CHECK_CONCURRENCY`, `DOMAIN_CHECK_CONCURRENCY`, `TLS_CHECK_CONCURRENCY`, `PER_SITE_CONCURRENCY`, `SITE_CONCURRENCY_WAIT_MS` and `SITE_CONCURRENCY_LEASE_MS` to `.env.example`.
- `npm run db:migrate:test` confirmed all 14 forward migrations are applied to the guarded `sitesentinel_test` database, with none pending. No development, staging or production database was migrated.

### Requirement-by-requirement verification

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| BullMQ queues for visual capture/comparison, uptime, domain, TLS, notification, storage cleanup and history cleanup | Verified for queue/worker plumbing; notification transport incomplete | `apps/worker/src/worker.runtime.ts` creates the eight requested operation queues plus a downstream comparison-event queue. `visual-comparison-queue.client.spec.ts` verifies deterministic job IDs and reuse/retry behavior; worker tests verify terminal stalled-job failure persistence. Notification delivery has no configured sender and fails with `DELIVERY_TRANSPORT_UNAVAILABLE`. |
| Persistent per-site/page/viewport schedules, timezone, interval edits and app restart | Verified | `monitoring-scheduler.spec.ts` asserts viewport/page/site schedules, Asia/Karachi timezone, supported interval patterns, pause removal and resume generation. A real isolated BullMQ scheduler was checked across a test Redis restart and its next job executed afterward. |
| Pause/resume, maintenance, deleted website, stale queued job and missed-check handling | Verified by worker tests | `scheduled-monitoring-dispatcher.spec.ts` covers deterministic once-only dispatch, paused and overdue checks, old generations, maintenance skips and deleted schedules. The dispatcher re-reads the current website/page authorization before processing. |
| Deterministic identifiers, database idempotency, bounded retries, failure classification, manual retry and stalled recovery | Verified in code and automated tests | `MonitoringJob` has a unique queue/dedupe key and retry sequence; queue attempts are capped at three with exponential backoff. Worker tests cover a terminal stalled job; API service tests cover retry enqueue, writer authorization and failed-only state checks. A real test Redis smoke killed an active temporary worker and confirmed a replacement BullMQ worker completed the stalled job. |
| Concurrency defaults and per-site restrictions | Verified | `WorkerRuntime` reads defaults visual 1, visual comparison 2, uptime 10, domain 2, TLS 5. `website-concurrency-gate.spec.ts` verifies lease acquisition/release and rejects work when slots remain occupied. |
| Persisted monitoring history states, timing, attempts, error and worker | Verified | Prisma `MonitoringJob` fields and `MonitoringJobStatus` include the requested persisted metadata/states. Processors and dispatcher update lifecycle fields; history service tests assert pagination, workspace scoping, next schedule and retry data. |
| History frontend, loading/error, filtering, pagination and retry | Verified by tests and production build | `/history` was emitted by `npm run build`. Component tests cover API display/filter/retry behavior; it renders last/next scheduled check, duration, error, attempts and worker and includes loading, failure and empty states. |
| Scheduled retention, baseline protection, cleanup outcome and reclaimed bytes | Verified in cleanup integration and implementation | `storage.integration-spec.ts` verifies expired ordinary/difference objects and old terminal job history are pruned idempotently while baseline files remain. `BackgroundJobRun` records cleanup results and reclaimed bytes. Daily cleanup schedules are configured in `WorkerRuntime`. |
| Schema relationships and forward migration | Verified | `prisma validate` passed; guarded test migration deploy found 14 migrations and no pending migrations. `MonitoringSchedule` cascades with website/page/viewport, and job history uses nullable schedule linkage. No database reset was run. |
| Previously completed functionality | Verified by full regression suites | Root unit/browser tests passed after `npm ci`: API 54, browser 12, web 22, worker 45, monitoring 17, storage 2 and visual-comparison 9 (161 total). Integration passed: storage 1, database 1 and API 27 (29 total). |
| Clean install, lint, types, production build and Docker configuration | Verified | `npm ci --cache /tmp/sitesentinel-phase12-npm-cache`, root `npm run lint`, `npm run typecheck`, `npm run build`, test/development/production `docker compose config --quiet`, `prisma validate` and `git diff --check` passed. Build output includes `/history`. npm reported 27 audit findings (19 moderate, 8 high) and blocked five install scripts outside the repository allowlist; no audit fix or script approval was applied. |

### Not tested and remaining limitations

- A complete SiteSentinel worker process executing a scheduled monitoring job against Redis and PostgreSQL was not exercised end to end. Dispatcher/processor tests use mocked Prisma; real Redis smoke checks used isolated temporary queues. The replacement-worker smoke did exercise BullMQ stalled recovery after a worker process was killed.
- The monitoring-history API endpoint was verified by service tests and UI tests with stubbed HTTP responses, not a dedicated HTTP integration test against PostgreSQL. The internal cleanup worker HMAC endpoint was not exercised through the full worker-to-API network path; the retention service itself was integration tested.
- Provider delivery (email/chat/webhook) cannot run until channel configuration, decryption and provider sender services are implemented. As a result, the notification queue is operational as a queue but not as a delivery feature.
- Docker checks validated configuration only; no application stack was restarted or deployed. Redis restart and worker restart smokes used isolated test queues. No application data was deleted, no database was reset, no persistent volume was removed, and existing Phase 8–11 worktree changes were preserved.

## Phase 13 completion record (2026-12-23)

### Completed functionality

- Added a centralized incident model for `WEBSITE_DOWN`, `KEYWORD_MISSING`, `VISUAL_CHANGE`, `SCREENSHOT_SIZE_MISMATCH`, `DOMAIN_EXPIRING`, `DOMAIN_EXPIRED`, `SSL_EXPIRING`, `SSL_EXPIRED` and `SSL_INVALID`, with `OPEN`, `ACKNOWLEDGED` and `RESOLVED` states and `INFO`, `LOW`, `MEDIUM`, `HIGH` and `CRITICAL` severities. Legacy enum values remain readable for historical records.
- Integrated incident creation and recovery into uptime/keyword, visual comparison, domain expiry and TLS certificate processing. Confirmed uptime outages require three independent failed checks; internal request/configuration and monitoring infrastructure failures do not create website incidents. Visual comparison failures above configured thresholds and screenshot dimension mismatches carry comparison evidence.
- Added transaction-scoped advisory locks, a partial unique active-incident index and globally unique event keys. Repeated events update occurrence/failure counts and last detection; repeated logical deliveries do not add duplicate timeline/outbox events. Monitoring records, incident transitions and evidence links are written in the same database transaction.
- Added system and user timeline events for opening, repeated detections, recovery, reminders, acknowledgement and manual resolution. New, recovered and reminder events are stored in a transactional notification outbox. Baseline approval resolves matching visual and size incidents; website recovery, keyword return, domain renewal/changed expiry and certificate recovery/renewal resolve their conditions.
- Added member-scoped `GET /api/v1/incidents` and `GET /api/v1/incidents/:incidentId`, plus writer-only acknowledge and resolve actions. The list supports severity, status, website and text filters with pagination. Detail responses include authorized, signed screenshot links and related monitoring jobs, comparisons, screenshots, uptime, domain and certificate records.
- Added `/incidents` and `/incidents/[id]` with filters, search, pagination, loading/error/empty states, timeline, evidence and functional acknowledge/resolve actions with optional notes.
- Added a worker outbox sweep that deterministically publishes durable outbox events to the notification queue, reuses/retries failed queue jobs and records idempotent channel-delivery rows. The existing repository still has no configured notification provider transport; attempted deliveries remain explicitly failed rather than being reported as sent.

### Database, API and environment changes

- Added forward-only migration `20261223220000_phase13_incident_management` with incident types/severity and timeline enums, incident condition/version and actor fields, a partial active-condition uniqueness index, timeline evidence foreign keys and `notification_outbox_events` plus channel-delivery idempotency linkage. Existing historical enum values are retained.
- Added the `@sitesentinel/monitoring` incident transaction helper and integrations in API baseline approval and worker uptime, visual, domain and certificate processors. Swagger documents the authenticated incident endpoints.
- No new environment variables or Docker services were introduced. The migration is applied to the guarded `sitesentinel_test` database only; no development, staging or production database was migrated.

### Requirement-by-requirement verification

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| Incident types, states and severities | Verified | Prisma enums in `packages/database/prisma/schema.prisma` include all requested values. Migration keeps legacy `UPTIME`, `VISUAL`, `DOMAIN`, `CERTIFICATE` and `WARNING` values for existing records. |
| Automatic incidents from all monitoring modules | Verified | `uptime-check.processor.ts` opens confirmed outage and keyword conditions; `visual-capture.processor.ts` opens threshold and size incidents; `domain-check.processor.ts` and `certificate-check.processor.ts` open expiry/validation conditions. Worker tests assert these paths. |
| Separate internal monitoring failures from website incidents | Verified | Uptime incident checks filter to confirmed HTTP/network failure classes and exclude policy/internal request failures. Certificate connection failures and unknown results do not open SSL incidents. Worker tests cover keyword return and internal uptime failure separation. |
| Concurrent deduplication, counts and last detection | Verified | `packages/monitoring/src/incidents.ts` takes a PostgreSQL transaction advisory lock, deduplicates event keys and updates active incident counts. The migration adds a partial unique index for active dedupe keys. Monitoring unit tests cover duplicate and concurrent events; database integration tests exercise the active uniqueness constraint. |
| Automatic resolution and compatible baseline approval | Verified | Uptime and keyword recovery, visual recovery, domain expiry changes/renewal, TLS renewal/validation recovery and baseline approval call incident resolution inside their result transactions. Worker and baseline tests cover transitions. |
| Timeline, notes, acknowledgement and resolution | Verified | `IncidentTimelineEvent` links actor, job and monitoring evidence. API service tests cover acknowledge, manual resolution, notes, writer/viewer access and repeated-action conflict; the incident HTTP integration test exercises list/detail/actions and persisted outbox events. |
| List/detail frontend, filters, ownership, screenshot access and loading/error states | Verified | API service scopes reads to workspace membership, gates writes by role and signs screenshots through the existing private storage service. Web tests cover `/incidents` filters/loading/error and detail actions/evidence states. Production build emitted both incident routes. |
| Durable creation/recovery/reminder notifications | Verified with transport limitation | Incident creation, recovery and reminder outbox writes share their source database transaction; outbox rows have unique dedupe keys. Worker runtime tests cover deterministic queue publication and duplicate handling. External email/chat/webhook delivery is unavailable because there is no provider transport in the repository. |
| Migration and data relationships | Verified | `prisma validate` passed; `npm run db:migrate:test` found 15 applied migrations and none pending in `sitesentinel_test`. Database integration passed incident partial uniqueness and timeline/outbox relationship checks. No database reset was run. |
| Current and previously completed functionality | Verified | Final `npm test` passed: API 60, browser 12, web 27, worker 51, monitoring 21, storage 2 and visual-comparison 9 (182 total). `npm run test:integration` passed: storage 1, database 2 and API 28 (31 total). |
| Install, lint, typecheck, build and Docker configuration | Verified | `npm ci --cache /tmp/sitesentinel-phase13-npm-cache`, root lint, typecheck and production build passed. Prisma validation and development/test/production Compose `config --quiet` checks passed. `git diff --check` passed after this record was appended. |

### Not tested and remaining limitations

- No live notification channel was sent: the repository lacks provider transport and channel credential configuration. Outbox rows and queue/delivery preparation are durable, but user-facing provider delivery is not complete.
- The full SiteSentinel outbox worker was not exercised end to end against a live Redis/PostgreSQL application stack in this phase. Incident worker processor tests use mocked Prisma; API integration uses the guarded test PostgreSQL database. BullMQ/outbox publication behavior is unit tested.
- Docker Compose configurations were validated only; no containers were started or changed during this phase. No production service, live website, external monitoring endpoint or production database was contacted.
- `npm ci` reported 27 audit findings (19 moderate, 8 high) and blocked five install scripts outside the repository allowlist; no audit fixes or script approvals were applied.

### Independent Phase 13 verification (2026-12-23)

Re-read the Phase 13 requirements, repository instructions and applicable Next.js client-component/fetching guides. Inspected the migration and Prisma relations, incident helper, all monitoring hooks, notification outbox worker, baseline approval, authenticated API, signed screenshot access, UI routes and tests. Fixed two issues found during this audit: failed initial incident-list loads no longer show a contradictory empty state and now offer a working retry, and acknowledge/resolve Swagger responses now document `409 Conflict`. Added tests for visual-size incident recovery, compatible-baseline resolution, private screenshot URL scoping, owner access to incident details and incident-list retry.

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| Incident type, state and severity coverage | Verified | Prisma schema and forward migration include the nine requested incident types, three states and five severity levels while preserving historical enum values. `prisma validate` passed. |
| Automatic incidents for uptime and keywords | Verified | `UptimeCheckProcessor` opens a website outage after three distinct confirmed failed checks and opens keyword incidents independently of HTTP status. Worker tests cover third-failure creation, continued occurrences, recovery, keyword failure/return, maintenance suppression, internal request error separation and duplicate delivery. |
| Automatic visual and size incidents | Verified | `VisualCaptureProcessor` uses the configured alert threshold and creates size incidents for `SIZE_MISMATCH`. Worker tests cover threshold incidents plus size-mismatch creation and recovery when dimensions become compatible. |
| Automatic domain and TLS incidents | Verified | Domain worker tests cover expiry incident creation and renewal resolution; certificate worker tests cover expiring/expired/untrusted incident creation and resolution after renewal. Connection/unknown certificate failures do not create confirmed SSL incidents. |
| Internal infrastructure failures stay separate | Verified | Uptime’s confirmed failure predicate excludes `REQUEST_ERROR` and other local/policy failures; the worker test asserts these do not open `WEBSITE_DOWN`. TLS `CONNECTION_FAILED` and `UNKNOWN` are not mapped to `SSL_INVALID`. |
| Deduplication, counts and last detection under retries/concurrency | Verified | `openOrRecordIncident` uses a transaction advisory lock, unique logical event keys and active dedupe lookup; the migration adds a partial unique active-condition index. Monitoring tests run 20 distinct concurrent events and eight same-key retries; database integration concurrently attempts six active inserts and confirms one succeeds. |
| Automatic resolution and baseline approval | Verified | Worker tests exercise uptime, keyword, domain, TLS and visual size recovery. Baseline service test seeds matching visual/size incidents and a different-config incident; approval resolves only the matching pair and writes timeline/outbox rows. |
| Timeline and manual acknowledgement/resolution | Verified | API service tests assert actor/note timeline rows, audit records, recovery outbox event, viewer denial and repeat-ack conflict. The API integration test exercises authenticated acknowledge/resolve through HTTP and checks resulting timeline/status/outbox persistence. |
| `/incidents`, `/incidents/[id]`, filters and failure/loading states | Verified | Web tests cover list filters, detail actions, loading, empty state, failed requests and retry. The error case asserts “No incidents found” is absent. `npm run build` emitted both incident routes. |
| Backend endpoint integration, ownership and authorization | Verified | Integration test verifies unauthenticated list is `401`, owner list and detail are `200`, cross-workspace detail is `404`, viewer acknowledge is `403`, and owner acknowledge/resolve return `202`. Swagger documents the routes and conflict responses. |
| Related screenshots remain private and workspace-scoped | Verified in service path and test | Incident detail resolves evidence links only through `ScreenshotStorageService.downloadUrl(user, incident.websiteId, screenshotId)`. A new service test asserts the website-scoped signed URL call; cross-workspace incident access is covered by the HTTP integration test. The private object store itself was not exercised by the incident detail test. |
| Durable create/recovery/reminder notification events | Verified with delivery limitation | Incident helper writes unique outbox events transactionally; runtime uses deterministic outbox/delivery job IDs and idempotent channel-delivery rows. Unit tests verify duplicate handling; HTTP integration verifies persisted recovery outbox. No external notification provider exists, so delivery remains explicitly unavailable. |
| Database relationships and forward migration | Verified | Migration `20261223220000_phase13_incident_management` creates timeline/outbox references and delivery dedupe constraints. Prisma validation passed; guarded deploy reported 15 migrations and no pending changes in `sitesentinel_test`. Database integration checked active uniqueness and relation writes. No reset command was run. |
| Regression of earlier phases | Verified | Final `npm test` passed: API 60, browser 12, web 27, worker 51, monitoring 21, storage 2 and visual-comparison 9 (182 tests). `npm run test:integration` passed: storage 1, database 2 and API 28 (31 tests). |
| Clean install, lint, types, build and Docker configs | Verified | `npm ci --cache /tmp/sitesentinel-phase13-independent-verify-npm-cache`, root lint, typecheck, production build, Prisma validation and development/test/production Compose config checks passed. `git diff --check` passed after the audit notes were written. |

Not tested: a complete incident-outbox worker run against a live Redis/PostgreSQL application stack, real email/chat/webhook delivery, and signed object retrieval from live S3-compatible storage through the incident page. Compose checks validated configuration only and did not start or modify containers. No live sites were checked, no production service was contacted, and no development/staging/production database or persistent Docker volume was changed. The clean install reported 27 audit findings (19 moderate, 8 high) and blocked five install scripts outside the repository allowlist; no audit fix or script approval was applied.

## Phase 14 completion record (2026-12-24)

### Completed functionality

- Added an extensible worker notification provider interface and real SMTP, Slack incoming webhook, Discord webhook and generic HTTP webhook adapters. SMTP uses Nodemailer with certificate verification; webhooks are sent with pinned public DNS results and redirects disabled. Slack and Discord payloads include incident type, severity, detection time, monitored values and the dashboard link. Email includes escaped HTML and plain-text templates.
- Completed `/notifications` with workspace-scoped channel creation, editing, website assignment, event preferences, cooldown settings, enable/disable and removal. A test send is queued only after the user presses **Test send**. The page includes delivery history, status filters, attempt/error details and a manual retry action for failed deliveries after channel/configuration checks.
- Connected incident outbox processing to durable channel deliveries for website offline/recovery, visual changes, missing keywords, domain expiry reminders/expiry and expiring/expired/invalid SSL certificates. Delivery creation is idempotent per outbox event and channel; event preferences and website assignment are enforced, repeated matching events are cooldown-suppressed, and delivery queue IDs are deterministic. Temporary failures receive five bounded exponential BullMQ attempts; invalid configuration and destination failures are marked permanent. Per-attempt history stores sanitized codes and response metadata.
- Encrypts SMTP credentials, webhook URLs and generic webhook headers with AES-256-GCM and context-bound authentication. API responses expose configuration summaries only. SMTP and webhook destinations are checked against public address policy, pinned at connection time, and never followed through redirects. Logs contain delivery IDs and sanitized provider/error codes, not tokens, passwords or webhook URLs.
- Added local SMTP-catcher and loopback webhook tests; these use local receivers and test-only validation seams. No real external notification was sent.

### Database, API and environment changes

- Added forward-only migration `20261223230000_phase14_notification_integrations`. It adds notification website assignments, event preferences and cooldown settings; durable delivery dedupe, retry generation and delivery-attempt history; and the event/status values required by the worker. The migration was applied to the guarded `sitesentinel_test` database; `npm run test:integration` found 16 applied migrations and no pending migrations. No reset was run.
- Added authenticated Swagger-documented endpoints: `GET /api/v1/notifications`, channel `POST`/`PATCH`/`DELETE`, explicit `POST /api/v1/notifications/channels/:id/test`, paginated `GET /api/v1/notifications/deliveries`, and authorized `POST /api/v1/notifications/deliveries/:deliveryId/retry`. Workspace membership scopes reads, and viewers cannot manage, test or retry channels.
- Added `NOTIFICATION_ENCRYPTION_KEY` and `NOTIFICATION_DELIVERY_CONCURRENCY` (default 5) to environment examples. Generate a unique 32-byte key with `openssl rand -hex 32`, keep it outside source control, and configure the same key for API and worker. README documents provider setup, local Mailpit, key handling, network restrictions and intentional live-delivery verification.

### Requirement-by-requirement evidence

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| Reusable providers for SMTP, Slack, Discord and generic webhooks | Verified | `apps/worker/src/notifications/notification-provider.ts` implements the interface and four adapters. `notification-provider.spec.ts` tests a local SMTP catcher, controlled webhook receiver, temporary HTTP status handling, destination rejection, redirect rejection and Slack/Discord content. |
| Channel settings, website assignments, event preferences and explicit test send | Verified | `NotificationsService` and authenticated controller implement CRUD, membership/role checks, assignment validation and explicit test enqueue. `notifications.integration-spec.ts` verifies create/update, secret masking, website assignment, workspace isolation, viewer denial, test-send history, owner manual retry, generic-header preservation and channel deletion retaining history as `SKIPPED`. Web tests cover explicit test sends, secret removal and settings load behavior. |
| Incident event messages and durable delivery creation | Verified | `WorkerRuntime.consumeOutboxEvent` transactionally filters enabled channels by website and event preference, creates idempotent delivery rows, applies cooldown suppression and uses deterministic queue IDs. `worker-runtime.spec.ts` covers outbox delivery selection, duplicate processing and cooldown suppression. |
| Required content and email formats | Verified | Text/HTML renderers include website, URL, incident, severity, timestamp, monitored values and dashboard link; HTML values are escaped. SMTP-catcher tests inspect multipart email and visual difference values. Slack/Discord tests assert incident type, visual difference, dashboard link and mention suppression. |
| Encryption, masking, SSRF protection and secret-safe logging | Verified | AES-GCM helper tests cover encryption/context failures; API integration confirms ciphertext does not contain a webhook token and API JSON omits the complete URL. Provider tests reject private destinations and redirects; requests use pinned addresses and verified TLS. Processor tests assert sanitized delivery fields. |
| Retry policy, timeout, classification, dedupe and delivery history | Verified | Queue configuration uses five attempts with exponential backoff; processor tests verify retryable `503`, timeout classification, permanent destination failures, sent-attempt records, channel-removal skips and sanitized codes. Prisma delivery and attempt relations preserve attempts across retry generations. API retry uses conditional `FAILED` transition and writer authorization. |
| Delivery history frontend and production route | Verified | `apps/web/src/components/notifications/notifications-page.tsx` renders status, channel, website, attempts and failure detail with filters and retry controls. Manual retries ask for confirmation that a provider may send a duplicate; component tests cover acceptance, cancellation, load failure/recovery, preserving generic webhook headers and clearing SMTP credentials. `npm run build` emitted `/notifications`. |
| Database, API docs and environment integration | Verified | `prisma validate` passed. Guarded test migration deploy found 16 migrations and none pending; API integration passed 29 tests, including authenticated manual retry and viewer denial. Swagger decorators cover the new endpoints, production environment tests require HTTPS for dashboard links, and environment examples contain the shared encryption key setting. |
| Regression and repository checks | Verified | `npm test` passed 210 tests, including 12 browser tests; `npm run test:integration` passed 32 tests (storage 1, database 2, API 29). Root lint, typecheck and production build passed. Development, test and production Docker Compose `config --quiet` checks and `git diff --check` passed. `npm ci --cache /tmp/sitesentinel-phase14-verify-npm-cache` passed. |

### Not tested and remaining limitations

- No real email, Slack, Discord or generic webhook destination was contacted. Final live verification requires operator-owned credentials and an intentional **Test send** from `/notifications`; the README describes this step.
- A complete application worker sending a notification end to end through the deployed Redis, PostgreSQL and a live provider was not exercised. Provider adapters use local SMTP/webhook receivers; API integration replaces the queue with a test double, and worker outbox/delivery tests use controlled mocks. Mailpit was not manually inspected for a notification.
- Provider delivery is at-least-once: if a remote provider accepts a message but the acknowledgement is lost, a later retry can send a duplicate. The local tests cannot establish a provider's idempotency behavior; operators should consider this when manually retrying ambiguous failures.
- Compose checks validated development, test and production configuration only; application containers were not started, stopped or deployed. Integration tests used the existing guarded test database and its test services only. No production credentials or live services were changed.
- Clean installation reported 27 npm audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the repository allowlist; no audit fixes or script approvals were applied. Lint passed; the web ESLint run printed a non-fatal upstream `jsx-ast-utils` diagnostic about a TypeScript non-null expression.

### Independent Phase 14 verification (2026-12-24)

Re-read the Phase 14 request and inspected the notification schema/migration, controller and service, channel UI, incident outbox worker, provider adapters, delivery processor, tests and Compose configuration. Fixed the issues found during this pass: edits no longer clear hidden generic webhook headers; saved SMTP credentials can be explicitly removed; API config validation rejects SMTP/webhook ports the worker will refuse; production dashboard origins must use HTTPS; and queued deliveries are marked `SKIPPED / CHANNEL_REMOVED` on channel removal, with worker-side cleanup for stale orphan deliveries. Added tests for each case, provider timeout handling, and frontend load failure/recovery. Manual retries now require explicit confirmation because remote acceptance can be ambiguous.

| Verification area | Result | Actual evidence |
| --- | --- | --- |
| Email, Slack, Discord and generic webhook providers | Verified in local tests | `notification-provider.spec.ts` sends multipart email to a local SMTP catcher and payloads to a loopback webhook receiver; it asserts incident data, monitored values, temporary HTTP failure classification, redirect rejection and no private destination. |
| Channel CRUD, assignment, event preferences and test send | Verified through HTTP integration and UI tests | API integration creates and updates channels, assigns a website, checks owner/viewer/outsider behavior, confirms event preferences and delivery history, and verifies the explicit test endpoint. Component tests cover create/edit forms, secret masking and explicit sends. |
| All requested event types and event routing | Verified in code and worker tests | `eventTypeForIncident` maps offline/recovery, visual, keyword, domain and SSL incidents; `WorkerRuntime.consumeOutboxEvent` applies website and event filters. Worker runtime tests cover idempotent processing and cooldown suppression. |
| Message content and private screenshot handling | Verified in renderers and local receiver tests | Text/HTML templates include website, URL, incident type, severity, timestamp, monitoring values and dashboard link; HTML is escaped. Slack/Discord tests assert incident values and dashboard links. No notification payload contains a screenshot or public screenshot URL. |
| Delivery retries, timeout, dedupe, cooldown and failure review | Verified in worker/API tests | Processor tests cover temporary `503`, a 20-second delivery timeout, permanent destination rejection, successful attempts and removed-channel skips. Runtime tests cover cooldown and duplicate suppression. API service tests cover the conditional failed-only manual retry guard; UI asks users to confirm duplicate risk. |
| Encryption, masking and outbound security | Verified in unit/integration tests | Secret helper tests cover authenticated encryption/context. API integration checks ciphertext and JSON do not expose webhook tokens; generic header update integration decrypts the saved ciphertext and confirms headers remain. Provider code pins public DNS, checks every SMTP resolution, verifies TLS, applies public HTTP policy and disables redirects. |
| Database relations and migration | Verified | Forward migration `20261223230000_phase14_notification_integrations` adds website assignment and delivery-attempt relations; channel deletion sets historical delivery channel references null. `prisma validate` passes, and guarded migration deploy reports 16 migrations with none pending. Integration confirms removed channel deliveries remain as skipped history. |
| Authentication, ownership, error/loading states and retries | Verified | API integration checks unauthenticated `401`, outsider scoping, viewer `403` and writer actions. Web tests verify loading, sanitized API failure, recovery retry, explicit test send and cancelled/accepted manual retries. |
| Previous functionality and overall quality checks | Verified | Full `npm test` passed 210 tests (API 68, browser 12, web 33, worker 62, monitoring 24, storage 2, visual comparison 9). Integration passed 32 tests. Clean `npm ci`, lint, typecheck, production build, Prisma validation, Compose checks and `git diff --check` passed. Test Compose PostgreSQL, Redis and object storage were already healthy; no containers were started or stopped. |

Not exercised: an application worker sending a notification through Redis/PostgreSQL to a live external provider. Provider tests use local receivers and API integration replaces the delivery queue with a test double. No live notification was sent. Delivery is at-least-once, so ambiguous provider acknowledgements can result in duplicates if retried. Compose validation and `ps` were read-only; persistent services and application data were not changed.

## Phase 15 completion record (2026-12-24)

### Completed functionality

- Replaced the dashboard placeholder with workspace-scoped database analytics for registered and actively monitored websites, current online/offline/unknown totals, open incidents, pending visual reviews, known near-term domain/TLS expirations, average HTTP response time and sample-based uptime.
- Added five real Recharts panels for response time, uptime, visual differences, incident frequency and expiry horizon. Date ranges are 24 hours, 7 days, 30 days and 90 days. Empty and missed buckets remain unavailable instead of being drawn as zero.
- Added a website overview table with search, status filters, sortable columns, pagination, website/settings actions and 60-second refresh polling. Users can refresh manually; loading skeletons, empty results and API error/retry states are present.
- Added six recent-activity feeds: visual changes, incidents (including resolved incidents), recoveries, pending baseline approvals, upcoming domain/TLS expirations and failed/missed monitoring jobs.
- Completed website details with Overview, Pages, Visual monitoring, Uptime, Domain and SSL, Incidents, History and Settings tabs. Detail analytics and existing monitoring panels use the authenticated API; website-specific domain, certificate and monitoring-history views accept the website filter.
- Added dedicated authenticated endpoints: `GET /api/v1/analytics/dashboard`, `GET /api/v1/analytics/websites` and `GET /api/v1/analytics/websites/:websiteId`. Membership is checked in every query; result summaries use aggregates and bounded selects rather than returning screenshot histories.
- Documented the calculation definitions in API responses and UI copy: uptime is the successful-check ratio over successful, failed and error checks; maintenance and missed/unrecorded checks are excluded; average response time is the mean of recorded response values; known expiry is “soon” when it is strictly in the future and within 30 days. Per-bucket values use UTC, with null for buckets without eligible measurements.
- Added the forward-only migration `20261224090000_phase15_analytics_indexes` for the website/enabled/next-run scheduling index used by dashboard next-check summaries. Existing monitoring history indexes support the check and incident aggregates. No new environment variables were added.

### Requirement-by-requirement verification

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| Dashboard summary and analytics calculations | Verified against PostgreSQL fixtures | `apps/api/test/integration/analytics.integration-spec.ts` verifies a user with no websites, then a workspace with successful, failed and maintenance checks, known domain/TLS expiry dates, and a no-history website. Expected totals include 50% uptime from two eligible checks, 180 ms average response, one down site, one unknown site and one domain/one certificate expiring soon. |
| Website table, search, filter, sort and pagination | Verified | The API integration test filters down sites, sorts by uptime, searches by website name, and requests a page beyond the result set while asserting accurate totals. The dashboard test verifies the table and authenticated analytics requests; table controls call the paginated endpoint. |
| Five charts and date ranges | Verified in API/UI tests and build | Integration checks sample-based history and available range validation. `dashboard-page.test.tsx` checks charts and selecting 24 hours. `npm run build` emitted the dynamic dashboard and `/websites/[id]` routes. Charts use UTC buckets and null values for empty samples. |
| Recent activity | Verified | Activity queries are workspace-scoped and return bounded records for changes, all recent incident states, recoveries, pending baselines, expirations and failed/missed jobs. Integration seeds a resolved incident and verifies it appears in the recent incidents feed. |
| Website detail tabs and real API connections | Verified in component tests/build | `website-detail.test.tsx` visits all eight tabs and verifies website analytics, incident filters and real detail-panel wiring. The web build emitted `/websites/[id]`; page, monitoring, domain/TLS and history panels use existing authenticated API services. |
| Authorization, ownership and endpoint behavior | Verified through HTTP integration | Analytics integration checks anonymous `401`, another user sees zero workspace data, an inaccessible detail returns `404`, and invalid range input returns `400`. Controller methods receive the authenticated session user and service queries scope by workspace membership. |
| Efficient queries, pagination and screenshot-history limits | Verified by implementation/schema inspection and integration | Summary and trend data use database counts/aggregates and SQL date bucketing; website rows use a single lateral-join overview query with limit/offset and total count. Activity queries select bounded fields and no screenshot contents. The migration adds an index for active website schedules. |
| Loading, error, empty, refresh and responsive states | Verified in component tests/build | Dashboard component tests cover loaded/empty data, initial error and retry, range change and chart rendering. Layouts include responsive grids and horizontally scrollable table. API failures preserve last loaded data when possible. |
| Previous monitoring functionality | Verified by full workspace suites | Existing domain-expiration refresh/manual-date and TLS views are covered by the web suite. A regression in the domain panel's refresh result key was found and fixed so website-scoped reloads retain the correct state. |
| Clean install and repository checks | Verified | `npm ci --cache /tmp/sitesentinel-phase15-npm-cache`, root lint, root typecheck, root unit/UI tests, full integration, production build, Prisma validation, development/test/production Compose configuration checks and `git diff --check` passed. |

### Test and build results

- `npm test`: passed API 68, browser 12, web 35, worker 62, monitoring 24, storage 2 and visual-comparison 9 tests (212 total).
- `npm run test:integration`: passed storage 1, database 2 and API 31 tests (34 total). Guarded migration deploy found 17 migrations in `sitesentinel_test` and no pending migrations. The analytics-specific suite also passed 2 tests after the final activity-feed change.
- `npm run lint` and `npm run typecheck`: passed across available workspaces. Web lint printed a non-fatal upstream `jsx-ast-utils` diagnostic about a TypeScript non-null expression.
- `npm run build`: passed for the API, browser, web, worker and shared packages; Next.js emitted `/websites/[id]` and all dashboard-related routes.
- `prisma validate`: passed. Development, test and production Compose `config --quiet` checks passed using the example environment files. No containers were started or stopped.
- `npm ci` installed 1,249 packages. npm reported 27 audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the repository allowlist; no scripts were approved and no audit fixes were applied.

### Not tested and remaining limitations

- Analytics were exercised against the guarded test PostgreSQL database, not production data. No live website checks, production database access or external monitoring service was used.
- A complete authenticated dashboard session against a running production-like API/worker stack was not manually exercised. Frontend behavior was covered through component/browser tests and the production build; API behavior was covered through authenticated HTTP integration tests.
- The dashboard polls every 60 seconds. Chart aggregation is over existing stored check records, not interpolated availability between checks. Maintenance and missed checks are excluded from the uptime denominator, so displayed uptime is sample-based rather than elapsed-time availability.
- Compose validation checked configuration only; it did not start, stop or alter services or persistent volumes. No database reset or persistent data deletion was performed.

### Independent Phase 15 verification (2026-12-24)

Re-read the Phase 15 request and inspected the dashboard, website tabs, analytics controller/service/DTOs, database migration and integration/UI tests. Fixed two analytics correctness defects found in this audit: paused and archived websites were counted as unknown even though the overview exposes them as separate states, and future-dated monitoring records could affect range totals and current/expiry summaries. Added active-state and request-time bounds, fixtures for paused/archived and future check records, and UI tests for search, status filtering, sorting, pagination and manual refresh. The earlier domain panel reload-key correction remains covered by regression tests.

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| Summary counts: total, actively monitored, online, offline, unknown, incidents, visual changes and expirations | Verified against PostgreSQL fixtures | `analytics.integration-spec.ts` seeds an active down site, an active site with no checks, paused and archived sites, a resolved incident, a changed visual comparison, a pending baseline and domain/TLS dates. It verifies the pending visual count and that paused/archived sites are excluded from the active-site unknown count. HTTP fixtures also verify the successful/failed/maintenance sample calculation. |
| Average response and overall uptime definitions | Verified, including future-dated history | The fixture has success, HTTP 500, maintenance and future success checks. Expected average is 180 ms and uptime is 50% over two eligible samples; the future success and maintenance sample are excluded. The service bounds the aggregation by both range start and request time. |
| Website overview fields, sorting, search, filtering, pagination and actions | Verified | API integration checks status/uptime sorting, search, status filters, an out-of-range page, latest visual percentage, last check and next schedule. Dashboard component tests exercise search, status filter, column sort, next-page and manual refresh; rendered rows expose Open and Settings links. |
| Response, uptime, visual, incident and expiration charts; date ranges | Verified in implementation and tests | The dashboard uses five Recharts charts with 24-hour, 7-day, 30-day and 90-day ranges. API range validation and history calculations, including the synthetic 2.5% visual difference, are integration tested; UI tests verify chart rendering and switching to 24 hours. Empty buckets are null/zero-count rather than fabricated measurements. |
| Recent changes, incidents, recoveries, approvals, expirations and monitoring failures | Verified | The service returns bounded, membership-scoped records for all six feeds. Resolved incidents are included as recent incident activity; the integration fixture asserts a resolved incident is present. Queries select summary fields and never return screenshot histories. |
| Website detail tabs and API integration | Verified | `website-detail.test.tsx` visits Overview, Pages, Visual monitoring, Uptime, Domain and SSL, Incidents, History and Settings, asserting each panel or route. API integration verifies website analytics, incident filtering and inaccessible-site `404`. Build emitted `/websites/[id]`. |
| Authentication, workspace ownership and endpoint validation | Verified | Analytics HTTP integration confirms anonymous `401`, zero data for an unrelated user's workspace, inaccessible detail `404`, invalid range `400`, and member-scoped dashboard/list data. DTO validation constrains range, status, sort, pagination and search length. |
| Database relationships, migration and performance | Verified | `prisma validate` passed. The forward migration adds the schedule lookup index; dashboard analytics use SQL aggregation, bounded recent selects and a paginated lateral-join overview query. Test migration deploy found 17 migrations and no pending migrations in `sitesentinel_test`. No relationship or data migration was required for analytics. |
| Loading, empty, error, refresh and responsive states | Verified | Dashboard tests cover load, data, retry after initial API failure, date range changes and manual refresh; empty chart/activity states render explicitly. Website details show loading and analytics error retry states. Responsive grids and table scrolling are in the components. |
| Previous monitoring functionality | Verified | The full web suite passes, including domain manual-date/refresh and TLS view tests. The domain refresh state-key fix is covered. Full workspace integration also passes after the final analytics changes. |
| Install, lint, types, tests, build and Docker validation | Verified | `npm ci`, root lint/typecheck, all unit/UI/browser tests, full integration, production build, Prisma validation, three Compose configuration checks and `git diff --check` passed. Compose checks used example env files and did not start containers. |

Final independent test results: `npm test` passed 213 tests (API 68, browser 12, web 36, worker 62, monitoring 24, storage 2, visual-comparison 9). `npm run test:integration` passed 34 tests (storage 1, database 2, API 31); API integration emits a non-failing `pg` deprecation warning about concurrent `client.query()` use. Lint passed with the known non-fatal upstream `jsx-ast-utils` diagnostic. The clean install reported 27 audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the repository allowlist; none were approved and no audit fixes were applied.

Not tested: production data, live external websites, or a complete dashboard session against a running production-like API/worker deployment. Docker configuration was validated only; no container was started or stopped. The existing test database was migrated through the project's guarded deploy command, with no reset. No persistent volume, application data or unrelated Git change was deleted or discarded.

### Phase 16 — Administration dashboard and system management (2026-12-24)

Implemented `/admin` as a live, role-protected operations dashboard with Overview, Users, Websites, Queues, Storage and Audit views. All API routes use the existing authenticated session plus `ADMIN` role guard; the server page also checks role before rendering, while the API remains the authorization boundary.

| Area | Implementation |
| --- | --- |
| Platform and dependency health | Dashboard reports user/site counts, eligible enabled monitoring schedules, completed/failed/executed monitoring jobs, retry attempts, open incidents, screenshot/baseline storage, all configured BullMQ queue counts, database and Redis checks, worker heartbeat state and browser service health. Recent storage cleanup runs and retention settings are included. |
| User management | Search/pagination and account statistics; suspend/reactivate, role changes, enforced website/page/schedule caps and active session revocation. Suspension revokes sessions in the same transaction. A PostgreSQL advisory lock and serializable transaction protect against concurrently suspending or demoting the final active administrator. |
| Website management | Search/pagination, status and enabled-schedule summaries, owner, page count, recent monitoring usage, screenshot count/storage and storage quota. Admins can pause/resume monitoring and set a quota. Resuming requires an existing ownership or written-authorization acknowledgement. Archived websites cannot be resumed through monitoring controls. URLs are sanitized to omit query strings and fragments. |
| Queue management | Shows counts without exposing BullMQ administration APIs. Failed monitoring jobs and notification deliveries are searchable and paginated. Monitoring retries verify the queue/type and current website, page and configuration state; notification retries verify the current channel configuration and warn about possible duplicate delivery. Internal retention tasks retain their bounded BullMQ retry policy and appear in cleanup history. |
| Storage | Displays screenshot counts and byte totals by website and actual screenshot creator, including system/unassigned rows, baseline storage, retention configuration and recent cleanup outcomes. Byte totals remain decimal strings to preserve `BigInt` precision. |
| Audit | Searchable, paginated, redacted audit feed. Successful and failed authentication, role/status/limit/session actions, website lifecycle and monitoring changes, notification-channel changes, baseline actions and prior administrative events are recorded without secrets or request bodies. |

Added API endpoints under `/admin`: `GET dashboard`, `GET users`, `PATCH users/:userId/status`, `PATCH users/:userId/role`, `PATCH users/:userId/limits`, `POST users/:userId/revoke-sessions`, `GET websites`, `PATCH websites/:websiteId/status`, `PATCH websites/:websiteId/limits`, `GET jobs/failed`, `POST jobs/:jobId/retry`, `GET notification-deliveries/failed`, `POST notification-deliveries/:deliveryId/retry` and `GET audit-logs`. Endpoint descriptions, request DTO schemas and the administrator cookie security scheme are documented in Swagger decorators.

Added user limit columns (`maxWebsites`, `maxPagesPerWebsite`, `maxActiveSchedules`) with defaults 20, 50 and 100, plus audit indexes, in forward-only migration `20261224100000_phase16_admin_management`. Website storage quotas reuse the existing field. Existing service paths enforce the user limits. No environment variables were added; dashboard health and retention reporting reuse configured service and retention settings. Worker liveness uses a short-lived Redis heartbeat key and is cleared during graceful shutdown.

| Verification | Result and evidence |
| --- | --- |
| Admin API authorization and workflows | Passed `apps/api/test/integration/admin.integration-spec.ts`: unauthorized access, account search/statistics, configured limits, session revocation, suspend/reactivate, role changes, website suspension/quota, URL redaction, failed monitoring/notification review and retry, audit lookup and dashboard aggregates are exercised. Concurrent final-admin suspension leaves exactly one active admin; an archived website remains archived after a rejected resume request. |
| Admin UI | Passed `apps/web/src/components/admin/admin-dashboard.test.tsx` (10 tests): summary/error rendering, user role/limit/suspension/session controls, website suspend/quota/archive controls, monitoring/notification retries, storage attribution and audit search/pagination. The production build emitted `/admin`. |
| Worker health | Passed worker runtime heartbeat tests for publication and graceful cleanup. |
| Full unit/UI/browser suite | `npm test` passed 230 tests: API 74, browser 12, web 46, worker 63, monitoring 24, storage 2 and visual-comparison 9. |
| Integration | `npm run test:integration` passed 40 tests: storage 1, database 2 and API 37. The guarded migration deploy targeted only `sitesentinel_test`, found 18 migrations and reported no pending migrations. No database reset was run. |
| Static and production checks | Root lint and typecheck passed; `npm run build` passed; Prisma schema validation and `git diff --check` passed. Web lint printed the existing non-fatal `jsx-ast-utils` diagnostic. |
| Docker | Development, test and production Compose configurations passed `docker compose config --quiet`. Services were not started, stopped or deployed. |
| Dependency install | `npm ci --cache /tmp/sitesentinel-phase16-npm-cache` completed (1,249 packages). npm reported 27 audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the repository allowlist; no audit fixes or script approvals were applied. |

Not tested: operations against production accounts/data, real provider infrastructure, or a complete running production-like deployment with real Redis, browser service, PostgreSQL and workers. Administrator API and UI behavior is covered by integration/component tests and a production build; no live service was modified. Internal retention jobs use their configured bounded automatic retries and are visible in cleanup history, but do not expose a separate manual retry action. No application data, persistent volumes or unrelated worktree changes were removed.

### Independent Phase 16 verification (2026-12-24)

Re-read the original Phase 16 request and repository/scoped instructions. Inspected the admin controller/service/DTOs, global session and role guards, role-protected page, dashboard controls, worker heartbeat, audit call sites, Prisma schema and migration, and API/UI tests. Fixed defects found: storage by user now groups by each screenshot's `createdById`; active configuration counts now exclude paused/unauthorized websites and disabled pages; the dashboard shows the completed-plus-failed executed-job total; failed login attempts create redacted audit events; archived websites cannot be reactivated from monitoring controls; a nonfunctional Open incidents metric is no longer rendered as a button; and administrators can review/retry failed notification deliveries through the validated notification service. Added explicit Swagger DTO schemas and coverage for user caps and the admin forms.

| Original requirement | Result | Actual evidence |
| --- | --- | --- |
| Admin dashboard metrics and service health | Verified | `admin.integration-spec.ts` creates a live authorized site, enabled schedule, disabled-page schedule, completed and failed monitoring jobs. It verifies eligible schedule totals and `executedMonitoringJobs = completedMonitoringJobs + failedMonitoringJobs`. `AdminService.dashboard()` gathers all nine queue counts, storage/baseline totals, active incidents and DB/Redis/worker/browser status. `admin.service.spec.ts` checks that DB failure returns a 503 instead of fabricated counts. |
| User search, statistics, status, roles, limits and session revocation | Verified | The admin API integration tests exercise search/statistics, limit updates, role changes, suspend/reactivate, explicit session revocation and suspension-driven revocation. The website integration suite verifies configured website/page/schedule caps reject over-limit operations. A concurrent last-admin suspension test confirms one active admin remains. The admin UI tests submit role, limit, suspension and session-revocation actions. |
| Website metadata, monitoring suspension and configured limits | Verified | Admin integration verifies website search, owner/status/usage output, query-string removal, storage quota change and pause. An archived website resume is rejected with `409` and remains archived. Component tests exercise pause/quota controls and ensure archived sites have no resume action. |
| Queue sizes, retries, worker status and restricted administration | Partially verified | API integration confirms all queue summaries are returned and Redis is reachable. Monitoring retries go through `MonitoringJobsService.retryAsAdmin`; failed notification deliveries are searchable and retry through channel validation, with payloads/secrets omitted. UI tests cover both confirmed retry actions. Worker runtime tests cover heartbeat publication and graceful cleanup. Internal retention failures are visible in cleanup history and use BullMQ's bounded automatic retries, but have no separate admin manual-retry action. No raw BullMQ job-management API is exposed. |
| Screenshot/storage totals, per-user/site use, baselines and retention | Verified | The API fixture stores screenshots for two different users on one shared site and checks that `/admin/dashboard` attributes bytes/counts to each screenshot creator, not the website owner. It also reports per-website totals; implementation returns baseline bytes/count, retention settings and cleanup history. |
| Authentication and administrative audit events | Verified in implementation and focused tests | The API test creates an invalid-login event and confirms the audit response includes `AUTH_LOGIN_FAILED` but no IP field or password. `auth.service.ts`, `websites.service.ts`, `notifications.service.ts`, `baselines.service.ts` and `admin.service.ts` record the requested authentication, website/configuration, channel, baseline and admin action types. The endpoint omits arbitrary details, IP addresses and user-agent values; audit search/pagination is exercised in the API and UI tests. |
| Backend authorization, privacy and ownership | Verified | `AdminController` applies `SessionGuard` globally and a class-level `RolesGuard`/`ADMIN` requirement on every `/admin` method; `/admin` also performs a server-side role check. Integration tests assert anonymous `401`, non-admin `403`, session invalidation after revoke/suspension and safe website URL output. Website resume requires stored authorization acknowledgement. |
| Frontend/backend integration, actions, loading and errors | Verified | Ten admin component tests cover summary and API error rendering, user role/limit/status/session controls, website monitoring/quota/archive controls, both retry flows, storage attribution and audit search/pagination. API integration exercises the corresponding endpoints. The page uses loading status messages, empty states, error alerts and responsive scrolling tables. |
| Schema, migration and database relationships | Verified | The Phase 16 forward migration adds three user limit columns with defaults and audit indexes; Prisma schema maps those fields and model relations. `npx prisma validate --config packages/database/prisma.config.ts` passed. Guarded test migration deploy found 18 migrations and no pending changes in `sitesentinel_test`; no reset or production migration was run. |
| Previous functionality and required checks | Verified | The full workspace suites pass after clean install. Docker development/test/production `config --quiet` checks passed without starting containers. See final check results below. |

Final independent check results: `npm ci --cache /tmp/sitesentinel-phase16-verify-npm-cache` installed 1,249 packages; `npm test` passed 230 tests (API 74, browser 12, web 46, worker 63, monitoring 24, storage 2, visual comparison 9); `npm run test:integration` passed 40 tests (storage 1, database 2, API 37); `npm run lint`, `npm run typecheck`, `npm run build`, Prisma validation, all three Compose config checks and `git diff --check` passed. Web lint printed the non-fatal upstream `jsx-ast-utils` diagnostic. npm reported 27 audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the allowlist; no scripts were approved and no dependency audit fixes were applied.

Could not test: a real browser service/worker deployment or production database; Docker configuration was rendered but containers were not started. Notification retry integration used a queue test double, so no external provider was contacted. A real database outage was represented by a rejected query in a unit test, not by stopping a database. Internal retention jobs do not have manual admin retries; their automatic retries and recorded cleanup history are covered by the existing worker tests and dashboard implementation. No production credentials, live services, persistent volumes or unrelated worktree changes were modified or deleted.

### Phase 17 — User settings and application preferences (2026-12-24)

Implemented a complete authenticated `/settings` experience and a public single-use email confirmation page at `/verify-email`. Profile reads include account creation and email verification information. Users can update their name, request an email change after entering their current password, change their password with current-password verification, inspect active sessions, revoke one session or sign out everywhere. New email addresses remain pending until the expiring confirmation token is consumed; the token is stored hashed, rate limited, and successful confirmation revokes existing sessions.

Added persisted per-user defaults for visual and uptime intervals, built-in viewports, visual alert threshold, timezone, screenshot options, default notification channels, event preferences, cooldown, recovery notifications, domain/TLS expiry milestones, theme and sidebar state. Defaults are copied only while creating a website; existing website/page configurations are not rewritten. Default notification channels are copied into website assignments with event, cooldown and recovery overrides, and the notification worker consumes these overrides. The shell applies light, dark or system appearance and persists sidebar changes.

Settings report the user's created website count, configured limits, screenshot count and bytes used/quota. Account deletion requires the current password and exact `DELETE MY ACCOUNT` confirmation. A database advisory lock protects the final active administrator. Shared workspaces require another owner before deletion; a personal workspace is removed with its website-owned screenshot objects locked and cleaned through the existing storage service. Deletion and security-sensitive changes create redacted audit records.

Added authenticated API endpoints: `GET /settings`, `GET /settings/preferences`, `PATCH /settings/profile`, `PATCH /settings/preferences`, `PATCH /settings/password`, `GET /settings/sessions`, `DELETE /settings/sessions/:sessionId`, and `DELETE /settings/account`. `POST /settings/email/verify` is intentionally public and accepts only the opaque bearer token delivered to the requested email. New request DTOs and endpoint summaries are documented in Swagger. No new environment variables were added; email verification uses the existing SMTP, `SESSION_SECRET` and `WEB_ORIGIN` configuration.

The forward-only migration `20261224110000_phase17_user_settings` adds `UserSettings`, user/channel preference relations, pending-email verification fields, website certificate reminder defaults and website/channel preference overrides. Prisma validation passed, and the guarded migration deploy reports no pending migrations on `sitesentinel_test` (19 migrations total). No database reset or production migration was run.

| Requirement | Result | Actual evidence |
| --- | --- | --- |
| Profile, secure email verification and password changes | Verified in API integration | `apps/api/test/integration/settings.integration-spec.ts` checks current-password reauthentication, pending email, hashed/expiring single-use token, successful confirmation and session revocation. The same suite verifies password changes and session invalidation. The settings UI tests cover the reauthenticated email form. |
| Session listing, activity and revocation | Verified | API integration checks session creation/activity fields, revokes only a session owned by the signed-in user and exercises password-change revocation. The settings page exposes per-session revoke and sign-out-all controls; `settings-page.test.tsx` exercises session actions. |
| Monitoring, notification and appearance defaults | Verified in API and UI tests | Integration saves monitoring and notification defaults, creates a website, asserts the defaults were copied, and confirms existing website configurations remain unchanged. It checks channel-specific overrides. `settings-page.test.tsx` saves preferences and observes immediate theme update. |
| Account statistics and limits | Verified in API integration | Settings integration checks user-created website count, website/page/schedule limits and screenshot storage counts/byte totals returned by `GET /settings`. |
| Confirmed account deletion, ownership and final-admin protection | Verified with an identified storage test gap | Service tests reject wrong current passwords and deletion of the final active administrator. Integration checks the typed confirmation, shared-workspace ownership guard and deletion of a confirmed personal account with its sessions/workspace. Screenshot object cleanup with real stored files was not exercised against S3. |
| Authorization, errors and loading behavior | Verified | Settings endpoints use the existing session guard, and the integration suite checks anonymous denial plus confirmation/session ownership behavior. Component tests cover settings load/update actions and typed deletion confirmation; UI includes loading, failure and success feedback. |
| Existing functionality and repository quality | Verified | After clean dependency installation, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run build`, Prisma validation, Compose configuration checks and `git diff --check` passed. Workspace totals are recorded below. |

### Phase 17 verification results

- `npm ci --cache /tmp/sitesentinel-phase17-npm-cache` installed 1,249 packages. A first `npm ci` attempt failed because the shared npm cache hit an `EEXIST`/`EACCES` conflict; the isolated-cache retry completed successfully. npm reported 27 audit findings (19 moderate and 8 high) and blocked five lifecycle scripts not covered by the repository's allowlist. No scripts were approved and no dependency audit fixes were applied.
- `npm test`: passed 238 tests — API 76, browser 12, web 49, worker 66, monitoring 24, storage 2 and visual comparison 9.
- `npm run test:integration`: passed 45 tests — storage 1, database 2 and API 42. The guarded migration command confirmed all 19 migrations were already applied to `sitesentinel_test`. API integration emitted a non-failing `pg` deprecation warning about concurrent `client.query()` use.
- `npm run lint` and `npm run typecheck` passed. Web lint printed a non-fatal upstream `jsx-ast-utils` diagnostic about a TypeScript non-null expression.
- `npm run build` and `npx prisma validate --config packages/database/prisma.config.ts` passed. Development/capture, test and production Compose configuration checks passed using validation-only environment values; containers were not started.
- `git diff --check` passed. Existing unrelated Phase 8–16 worktree changes were preserved.

Not tested: actual SMTP delivery to a real mailbox, production user data, or a complete running production-like deployment. Tests use a mock mail service; screenshot cleanup was exercised only with an empty personal workspace, not actual S3 objects. Docker Compose was validated without starting services. No live provider, production service, persistent volume or production database was modified.

### Independent Phase 17 verification (2026-12-24)

Re-read the original Phase 17 request and both repository instructions. Inspected the settings controller/service/DTO/module, session and origin guards, email templates and rate limits, website creation defaults, notification outbox overrides, settings and verification pages, AppShell theme/sidebar behavior, Prisma relationships/migration and API/UI tests. Fixed three defects: account deletion now checks ownership across every owned workspace and active screenshot reservations across all personal websites before touching screenshot objects; the UI prevents selecting zero viewports; and selected disabled notification channels can be removed from future defaults. Added regression coverage for those cases, expired email links, retryable settings load failure, the `GET /settings/preferences` endpoint, and revocation of the current session.

| Original Phase 17 requirement | Result | Actual evidence |
| --- | --- | --- |
| View and update profile; show account creation information | Verified | `GET /settings` returns profile fields, role, creation time and email verification state. `settings-page.tsx` renders those fields and submits full-name changes; the settings integration suite verifies profile and pending-email responses. |
| Email change requires reauthentication and secure verification | Verified | `SettingsService.updateProfile` requires the current password, checks collisions, hashes a 30-minute token and rate limits requests. `verifyEmailChange` consumes it once and revokes existing sessions. `settings.integration-spec.ts` verifies wrong-password denial, hashed token storage, successful single use and expired-token rejection. The mailer points to `/verify-email`; the page posts the token and removes it from browser history. Real SMTP delivery was not tested. |
| Password change requires reauthentication | Verified | The API checks current password, password policy and confirmation, then revokes other sessions. Integration checks wrong-password denial, old-password rejection and successful login with the new password. |
| List sessions with creation/last activity; revoke one or all | Verified | Settings integration verifies session timestamps, outsider access returns `404`, other-session revocation, current-session cookie clearing and rejection after current-session revocation. Existing authentication integration checks `/auth/logout-all`; AppShell/settings UI tests exercise sign-out-all controls. |
| Visual and uptime intervals, viewports and visual threshold defaults | Verified | Settings integration persists these values and creates a site to verify the new page configuration. It also confirms the pre-existing website remains unchanged. The UI regression test verifies at least one viewport remains selected. |
| Timezone and screenshot capture defaults | Verified | Integration verifies timezone, full-page, wait condition and timeout values on a newly created website. `WebsitesService.create` reads preferences only during creation. |
| Default notification channels, events, cooldown, recovery and expiry reminders | Verified | Integration persists the settings, creates a website and verifies its per-channel override row and domain/TLS reminder arrays. Worker runtime tests exercise event/cooldown overrides and recovery suppression. The settings UI regression test verifies a disabled selected channel can be deselected and an unselected disabled channel cannot be added. |
| Light, dark and system appearance; persistent sidebar | Verified in API/UI code and preference tests | `UserSettings` persists `theme` and `sidebarCollapsed`; integration checks saved theme/sidebar values, the settings component dispatches the update event, and AppShell reads/saves sidebar preferences and applies the system color-scheme query. A full browser reload test for theme/sidebar persistence was not run. |
| Website count, monitoring limits and storage use/quota | Verified | `GET /settings` aggregates created websites and live screenshot bytes/count and returns configured website/page/schedule limits and total website quota. Integration asserts account counts and byte fields. |
| Confirmed account deletion, reauthentication, final-admin protection and ownership cleanup | Partially verified | API integration checks invalid confirmation/current password, shared-workspace ownership guard and a successful personal account/workspace deletion. Service tests protect the final active administrator and verify all workspace ownership is checked before screenshot cleanup begins. The storage service refuses deletion while an active reservation exists. Actual S3 deletion, retained screenshot history, and storage failure recovery were not exercised. |
| API authentication, ownership, loading/error handling and frontend integration | Verified with stated browser limitation | All settings endpoints except the bearer-token email confirmation use the existing session guard; email verification has rate limiting. Integration checks anonymous denial for settings/preferences and session ownership. UI tests cover profile, session, preference, confirmation, loading, API error and retry behavior; the production build emits `/settings` and `/verify-email`. No manually operated live browser session was used. |
| Database relationships and forward migration | Verified | Prisma schema has cascading user settings/channel relations, unique pending-email/token indexes, website reminder arrays and bounded assignment overrides. `npx prisma validate` passes; the guarded test deploy reports 19 migrations and no pending changes on `sitesentinel_test`. No reset, production migration or volume operation occurred. |
| Relevant regressions and repository checks | Verified | Full workspace suites, full integration, lint, typecheck, production build, all Compose config checks and `git diff --check` passed after the fixes. Existing Phase 8–16 worktree changes were preserved. |

Final independent check results: the isolated-cache `npm ci` installed 1,249 packages; lint and typecheck passed; `npm test` passed 242 tests (API 78, browser 12, web 51, worker 66, monitoring 24, storage 2 and visual-comparison 9); `npm run test:integration` passed 46 tests (storage 1, database 2, API 43), and the settings-only integration suite passed again after the final endpoint/session assertions (6 tests). Production build, Prisma validation, development/capture, test and production Compose `config --quiet` checks and `git diff --check` passed. Lint emitted the non-fatal upstream `jsx-ast-utils` diagnostic. The clean install reported 27 npm audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the allowlist; no audit fixes or script approvals were applied.

Not tested: real SMTP delivery, real S3 screenshot-object deletion/failure recovery, a running production-like stack, or visual theme/sidebar persistence through a full browser reload. Compose was rendered only; services were not started. Checks used the guarded test database only. No production services, application data, persistent volumes or unrelated Git changes were altered or discarded.

### Phase 18 — Defensive security review and application hardening (2026-12-24)

Reviewed the authentication/session model, ownership-scoped APIs, outbound HTTP/TLS/RDAP/WHOIS/webhook paths, browser proxy and Compose isolation, API limits, storage access and resource quotas. No security probes were sent to monitored websites. No Prisma schema change was necessary for this phase.

Implemented:

- Added a Redis-backed API request limit (`API_RATE_LIMIT_REQUESTS`, `API_RATE_LIMIT_WINDOW_MS`) with hashed client identifiers, `Retry-After`, health/OPTIONS exemptions and fail-closed behavior. Added shared per-user limits for manual monitoring checks and test notification delivery (`MANUAL_CHECK_MAX_PER_WINDOW`, `MANUAL_CHECK_WINDOW_MS`). Added a configurable minimum active monitoring interval (`MIN_MONITORING_INTERVAL_MINUTES`) to website and user-default validation.
- Enforced 24-hour idle session expiry alongside the existing seven-day absolute lifetime. Production session cookies use the `__Host-` prefix with Secure, HttpOnly, SameSite=Lax and root path. The app has no refresh-token endpoint; existing session revocation applies to logout, password/email changes, account suspension and explicit session actions.
- Added API response security headers, explicit 100 KiB JSON/form body limits and a separate 21 MiB internal raw screenshot cap. Production no longer mounts Swagger UI.
- Hardened the egress proxy runtime to UID 1000. Existing capture isolation already uses a dedicated proxy/network, browser iptables egress deny rules, Chromium sandboxing, a restricted seccomp profile, dropped capabilities, read-only root filesystems and resource limits. Existing services retain URL/DNS pinning, redirect validation, storage ownership checks and short-lived signed image links.
- Closed the authentication-mail SMTP gap found during independent verification: password-reset and email-change mail validates and pins the SMTP destination to a public resolved address in production, preserves the DNS hostname for TLS verification, and permits only the explicit `localhost:1025` Mailpit endpoint in non-production environments.
- Added cross-user integration regression coverage for websites, visual history, monitoring jobs, baselines and visual comparisons. Added focused tests for headers, docs exposure, rate-limit behavior, cookie naming, interval bounds and idle expiry. Made the integration harness use isolated client IPs and a test-only high API-wide request budget; focused rate-limit tests continue to exercise the configured limits. Fixed the integration interval fixture to comply with the five-minute default and aligned its comparison-list assertion with the endpoint response contract.
- Added [security architecture](security-architecture.md), [threat model](threat-model.md), [OWASP checklist](owasp-checklist.md), [secrets guide](secrets-management.md), [production checklist](production-security-checklist.md) and [incident response guide](incident-response.md); linked the documents from the README.
- Added `API_RATE_LIMIT_REQUESTS=600`, `API_RATE_LIMIT_WINDOW_MS=60000`, `MANUAL_CHECK_MAX_PER_WINDOW=5`, `MANUAL_CHECK_WINDOW_MS=60000` and `MIN_MONITORING_INTERVAL_MINUTES=5` to the environment examples and validation. Applied the non-major `@hookform/resolvers` patch selected by the safe audit path; no Prisma downgrade or lifecycle-script approval was applied.

| Phase 18 area | Result | Evidence and limits |
| --- | --- | --- |
| Authentication and sessions | Verified in code and regression tests | Argon2id uses 64 MiB, three iterations and one lane; opaque session secrets are HMAC-hashed at rest. Origin checks, exact credentialed CORS, login/recovery/email limits, one-use expiring recovery links, revocation and administrator protections are present. The idle-timeout and production cookie tests pass. There is no refresh token flow to rotate. Production ingress/TLS cookie behavior was not live-tested. |
| Authorization and ownership | Verified for covered resources | Session/role guards and membership-scoped service queries protect website-owned records. Integration tests exercise cross-user website access, visual history, monitoring-job access/retry, baseline history, comparison detail/list and existing screenshot/incident/notification/session restrictions. Every future endpoint still needs an explicit ownership review. |
| Outbound requests | Application-layer protections inspected; host layer remains open | Browser navigation/subresources use the isolated, scope-checking proxy; Node HTTP(S) clients validate and pin DNS; redirects are checked; WHOIS hosts are fixed; TLS diagnostic inspection sends no application payload; monitoring and authentication SMTP destinations are validated and pinned; webhook requests are pinned and do not follow redirects. Host-level IPv4/IPv6 egress restrictions for API, worker and proxy need deployment verification. No outbound checks against monitored websites were run. |
| Containers and Compose | Rendered configuration verified | Browser and proxy settings include non-root runtime, sandbox/seccomp, resource caps, read-only filesystems and no-new-privileges; no Docker socket or privileged application container was found. Dev/capture, test and production Compose configurations pass `config --quiet` using validation-only placeholder values. Containers were not started, and Linux host/kernel/firewall behavior was not inspected. |
| API hardening | Verified | Security header helper and tests cover CSP, no-store, frame/content-type/referrer/permissions policies and production HSTS. Production Swagger is disabled, request parser limits are explicit, DTOs reject unknown fields, and API/manual throttles fail closed. Existing Swagger remains available outside production. |
| Private storage | Verified in implementation; runtime bucket policy not independently verified | API ownership is checked before issuing a signed screenshot URL; default URL lifetime is 60 seconds with a 300-second hard maximum. Managed object keys, safe cleanup/retention, authenticated encryption of channel credentials and per-website quotas are present. Actual production S3-compatible ACL/policy and deletion behavior were not tested. |
| Resource abuse limits | Verified in code and focused tests | Persisted website/page/schedule limits, configurable interval floor, visual and per-site concurrency, screenshot dimension/byte/time limits, bounded monitoring responses, Redis-backed manual checks and notification cooldowns are present. Capacity still needs representative load testing on the target 4 vCPU/8 GiB VPS. |
| Security documentation | Complete | Six requested documents cover architecture, threat model, OWASP checklist, secrets/rotation, launch checks and incident response. The documents list host, production, backup and independent-review work that remains. |
| Database and migrations | Verified | No Phase 18 database schema change was needed. Prisma validation passed; the guarded test deploy reports 19 existing migrations and no pending migrations in `sitesentinel_test`. No reset or production migration was run. |

Verification results:

- `npm ci --cache /tmp/sitesentinel-phase18-npm-ci-cache` passed and installed 1,249 packages. npm blocked lifecycle scripts for five packages outside the repository allowlist; they were not approved.
- `npm run lint` and `npm run typecheck` passed. Web lint printed its existing non-fatal `jsx-ast-utils` `TSNonNullExpression` diagnostic.
- `npm test` passed 253 tests after the independent SMTP fix: API 89, browser 12, web 51, worker 66, monitoring 24, storage 2 and visual comparison 9.
- `npm run test:integration` passed 47 tests: storage 1, database 2 and API 44 across eight API integration suites. The settings integration suite also passed alone (6 tests). The test migration guard confirmed all 19 migrations were already applied. A non-failing `pg` warning about overlapping `client.query()` remains.
- `npm run build`, `npx prisma validate --config packages/database/prisma.config.ts`, all three development/capture, test and production Compose `config --quiet` checks, and `git diff --check` passed.
- The clean install reported 27 audit findings (19 moderate, 8 high); a follow-up `npm audit --json` reported 28 (20 moderate, 8 high), including high advisories in Prisma's pinned `effect`/`mysql2` CLI dependency tree and the jsdom/parse5 test dependency tree. npm's offered Prisma fix is a breaking downgrade from Prisma 7 to 6, so it was not applied. The vulnerable mysql2 package is part of Prisma's CLI dependency tree; this application uses PostgreSQL. The audit snapshot difference was retained rather than represented as a fixed count.

Not tested: independent penetration testing of SiteSentinel, live production proxy/firewall/container behavior, real notification delivery, production private-bucket policy, backup restore, host egress enforcement, and capacity/load behavior. No production account, database, service, volume or monitored website was touched. Existing unrelated worktree changes were preserved.

### Independent Phase 18 verification (2026-12-24)

Re-read the Phase 18 request and repository/scoped instructions, then reviewed the auth/session guards, rate-limit and API hardening modules, every discovered outbound network call, the browser proxy and entrypoint, Compose overlays, resource/storage services, regression tests and security documents. The existing worktree contains substantial earlier-phase work; it was preserved.

Found and fixed one Phase 18 defect: `MailService` used the environment-configured SMTP hostname directly for password reset and email-change messages. It now validates production host resolution through the shared public-target policy, connects to a resolved public IP, keeps the DNS name for TLS verification and permits only localhost port 1025 for non-production Mailpit. Added resolver tests for pinning, invalid destinations and the development exception. No real SMTP message was sent.

| Original Phase 18 requirement | Result | Actual evidence |
| --- | --- | --- |
| Argon2id password hashing | Verified | `apps/api/src/auth/auth.security.ts` configures Argon2id with 65,536 KiB memory, three iterations and one lane. `authentication.integration-spec.ts` asserts stored hashes use the Argon2id format; the full API suite passed. |
| Secure cookies, expiry, revocation and refresh-token handling | Verified, with live deployment limitation | `AuthController` sets HttpOnly, SameSite=Lax and root path; production uses Secure and the `__Host-` prefix. `AuthService` enforces seven-day absolute and 24-hour idle lifetimes and records idle revocation. Integration tests cover login, logout, session revocation, password/email changes and idle expiry. There is no refresh-token endpoint, so there is no rotation flow. Production TLS/proxy behavior was not exercised. |
| CSRF, login limits, recovery and administrator restrictions | Verified in application and tests | Unsafe cookie requests require an exact Origin; CORS is configured for one credentialed origin. Redis-backed login/reset/email limits and fail-closed behavior are tested. Recovery tokens are hashed, expiring and single-use. Admin APIs apply backend role guards and final-admin protection is covered by integration tests. |
| Ownership for user resources | Verified for tested resource paths | Storage integration checks that another user receives `404` for screenshot metadata/download URL. Website integration checks another user cannot read the site/page history, retry its job, read its baseline history or comparison, and sees no jobs/comparisons in list results. Incident and notification integration suites check outsider visibility and mutation restrictions. Service queries were reviewed for workspace membership scope. |
| Browser, uptime, redirect, domain, TLS and webhook outbound controls | Verified in code and controlled tests | Browser page and subresource requests require an authenticated capture proxy session, are scope-checked, and use pinned public DNS; automatic redirects and WebSockets are blocked. Uptime, RDAP/WHOIS, TLS and webhook implementations use destination checks, limits and redirect policies. Unit and browser egress tests reject private destinations and out-of-scope requests. No monitored customer website was contacted during this verification. |
| Authentication SMTP outbound protection | Fixed and verified | `MailService` now validates public host resolution, pins the SMTP connection to the validated IP and retains the original hostname for TLS checks. Port 1025/loopback is allowed only in non-production. `mail.service.spec.ts` covers public pin result, invalid configuration and the Mailpit exception. No real provider delivery was tested. |
| Private infrastructure and metadata reachability | Application-layer controls verified; host enforcement remains untested | Shared URL validation rejects local, reserved, metadata and mixed public/private DNS results; browser egress allows new sockets only to the proxy and the proxy pins validated public targets. Host firewall rules for API/worker/proxy and effective IPv4/IPv6 behavior must still be confirmed on the VPS. |
| Browser container hardening | Compose/source inspected; runtime not tested | Browser startup installs IPv4/IPv6 output-deny rules before dropping to UID 1000; Chromium sandbox, custom seccomp, no-new-privileges, restricted capabilities, read-only filesystem and CPU/memory/PID bounds are configured. The proxy runs as UID 1000 with all capabilities dropped. No privileged mode or Docker socket mount was found. Compose was rendered only; the Linux host/kernel was not inspected. |
| API headers, validation, CORS, body/rate limits, errors and Swagger | Verified | `main.ts` installs explicit JSON/form and internal-upload limits, strict DTO validation, exact-origin CORS, security headers and production-only HSTS. Production Swagger is not mounted. API/manual limit tests cover 429, Retry-After, Redis failure and hashed identities; storage and SMTP errors are sanitized. |
| Private storage and quotas | Verified in implementation/tests; production bucket policy not verified | Storage integration checks ownership-scoped screenshot access, 60-second signed URL expiry, quota enforcement, deletion behavior and baseline retention using local test storage. Notification settings use authenticated encryption. The real production bucket ACL/policy and signed URL behavior were not tested against a deployed provider. |
| Resource abuse bounds | Verified in implementation and targeted tests | Account website/page/schedule limits, visual/per-site concurrency, minimum active interval, screenshot dimensions/bytes, worker timeouts, response limits, manual-check frequency and notification cooldowns are present. Focused tests cover interval and limiter behavior. A 4 vCPU/8 GiB capacity run was not performed. |
| Security documents and dependency checks | Complete with recorded unresolved findings | All six requested security documents exist and the README links to them. `npm audit --json` reports 28 findings (20 moderate, 8 high); high findings remain in Prisma's pinned CLI dependencies and the jsdom/parse5 test dependency tree. npm's suggested Prisma correction is a breaking downgrade, so it was not applied. |
| Database relationships and migrations | Verified | No Phase 18 schema change was needed. Prisma validation passed, and the guarded migration command found all 19 migrations already applied to `sitesentinel_test`. No reset or production migration was run. |
| Frontend/backend integration, forms, loading and error states | Verified with scope noted | Phase 18 added no new frontend button or form. Existing auth, settings and protected-page flows remain covered by API integration and web component/browser suites; the full production web build passed. No visual UI behavior changed for this phase. |
| Previously completed functionality | Verified by regression suites | The complete workspace unit/component/browser suite and database/storage/API integration suites passed after the SMTP correction. No Phase 19 work was started. |

Final independent check results:

- `npm ci --cache /tmp/sitesentinel-phase18-verify-npm-cache` passed, installed 1,249 packages and printed 27 audit findings (19 moderate, 8 high). Five lifecycle scripts outside the allowlist were blocked and not approved.
- `npm run lint` and `npm run typecheck` passed. Lint printed the non-fatal existing `jsx-ast-utils` diagnostic.
- `npm test` passed 253 tests: API 89, browser 12, web 51, worker 66, monitoring 24, storage 2 and visual comparison 9.
- `npm run test:integration` passed 47 tests: storage 1, database 2 and API 44. The test database was `sitesentinel_test`; the guarded deploy reported no pending migrations. A non-failing `pg` concurrent-query deprecation warning remains.
- `npm run build`, Prisma validation, development/capture, test and production Compose `config --quiet` checks, and `git diff --check` passed. A build-only check of the browser and egress-proxy images was started, then stopped after about six minutes because the pinned Playwright base image was still transferring very slowly with large layers incomplete. Compose services were not started and no volumes were created.
- A follow-up `npm audit --json` reported 28 vulnerabilities (20 moderate and 8 high). The one-count difference from the install audit was retained in the record; no audit auto-fix or breaking Prisma downgrade was used.

Could not test: independent penetration testing of the deployed SiteSentinel instance, live host firewall and container behavior, real SMTP/webhook delivery, production S3 policy, backup restoration or representative load. No application data, production service, persistent volume or monitored website was reset or modified.

### Phase 19 — Complete application UI/UX refinement (2026-12-24)

Refined the frontend shell, visual system and representative page layouts while keeping backend behavior and existing API integrations intact. No database schema, migration, backend architecture or environment-variable changes were made.

Implemented:

- Replaced the global teal/Arial treatment with neutral slate surfaces, a restrained blue accent, consistent system typography, compact radii and subtle borders. Added theme-aware chart colors, focus-visible outlines, reduced-motion support and status colors for both light and dark themes.
- Reworked the authenticated shell with grouped navigation, route breadcrumbs, a collapsible desktop sidebar, a keyboard-contained mobile drawer, account actions, persisted light/dark/system appearance controls and a notifications shortcut. Kept administrator navigation role-gated.
- Refined dashboard summaries, chart colors, activity sections, responsive controls and empty chart states. Empty chart space is shorter on mobile; unavailable measurements remain unavailable rather than showing invented values.
- Improved the comparison workspace tabs, keyboard mode navigation, synchronized zoom/pan, fullscreen exit control, readable image stage and accessible slider. Source screenshots retain their own aspect ratios.
- Moved visual-change, incident and monitoring-history fixed filter columns to the wide breakpoint to prevent tablet/narrow-desktop overflow. Added structured missing-resource feedback to website settings.
- Corrected the user-settings viewport request from `/websites/viewports` to the existing `/viewports` API route. The mismatch had returned a UUID validation error and stopped the settings form from loading. Updated its test.

| Phase 19 area | Result | Evidence and limits |
| --- | --- | --- |
| Application visual system and shell | Implemented and checked | `globals.css`, Tailwind semantic colors and shared buttons now use slate/blue tokens with dark-theme overrides and visible focus. Production screenshots show the shared shell, breadcrumbs, compact grouped navigation, theme menu and account dropdown. |
| Dashboard | Implemented and checked | The dashboard uses database-backed values and shows explicit empty states. Production screenshots were captured at all seven target widths. The verification user had no websites, so values were zero or unavailable by design; no synthetic monitoring statistics were introduced. |
| Website management and details | Implemented and checked | Website creation was screenshot-tested at all seven widths. Website detail tabs are covered by `website-detail.test.tsx`; settings save behavior and the missing-website state are covered by `website-settings.test.tsx`. No owned test website was available for a data-rich details screenshot. |
| Visual changes, baselines, uptime, domain/SSL, incidents, notifications, history and settings | Implemented and checked | Authenticated routes were rendered against the isolated test API and empty test-account data. Filtering layouts were measured at all target widths. The corrected `/viewports` path loads user settings. Forms and actions remain connected to their existing endpoints. After the final styling change, production screenshots and measurements at 360 and 1366 px confirmed all 10 notification event options are visible without nested scrolling or horizontal overflow. |
| Comparison viewer | Implemented and component-tested | `comparison-viewer.test.tsx` covers private before/after images, changed-region boxes, slider, zoom, difference mode, mismatched image dimensions, approval, acknowledgement and another-check actions. A production comparison backed by real screenshots could not be captured because the test account had no comparison records; the invalid-ID state was screenshot-checked instead. |
| Administration | Access control and responsive denial state checked | The non-administrator session received the access-denied page at all target widths. No administrator credential was available, so the privileged dashboard and actions were not exercised in a live browser. |
| Responsive behavior | Verified for route layout | Playwright measured 112 combinations across 16 protected routes at 360, 390, 768, 1024, 1366, 1440 and 1920 px. No document or body horizontal overflow was found. Login, registration, password recovery, password reset and email verification screens were also captured at all seven widths. |
| Navigation, theme and account interactions | Verified | Browser checks exercised mobile drawer open/close with Escape, desktop sidebar collapse/expand, dark-theme selection and application, account menu visibility and confirmed account deletion. AppShell component tests cover theme persistence and keyboard/mobile navigation behavior. All temporary `phase19-*` test users were removed through the UI; a read-only test-database query confirmed none remained. |
| Database/API/authorization | Preserved and regression-checked | No schema or API change was made. Only the incorrect frontend viewport path was corrected. The production browser pass used `sitesentinel_test`, not production data. An unauthenticated/ non-admin route was tested; no actual administrator session or real comparison storage was available. |
| Docker | Configuration validated; services not started | Test Compose config passed. Development/capture and production/capture configs passed when rendered with their matching example environment files. No Docker service was started and no volume was created or removed. |

Final Phase 19 checks:

- `npm ci --cache /tmp/sitesentinel-phase19-npm-cache` passed and installed 1,249 packages. npm reported 27 audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the repository allowlist; no script approvals or audit fixes were applied.
- `npm run lint --workspace @sitesentinel/web`, `npm run typecheck --workspace @sitesentinel/web`, `npm test --workspace @sitesentinel/web -- --runInBand` and `npm run build --workspace @sitesentinel/web` passed. The web suite passed 54 tests in 17 suites. Lint emitted the existing non-fatal `jsx-ast-utils` TSNonNullExpression diagnostic.
- Production Playwright screenshots are in `/tmp/sitesentinel-phase19-production`. The all-route layout sweep found no overflow or uncaught page errors. Console 404s came from deliberate requests for nonexistent dynamic test IDs and rendered the expected unavailable states.
- Development/capture, test and production/capture Compose `config --quiet` checks passed. `git diff --check` passed.

Not tested: data-rich production screenshots for a real authorized website/comparison, privileged administration actions with an administrator account, live external notification delivery, or a deployed production stack. No real monitored website was contacted. No persistent volumes, existing user data, production database or unrelated worktree changes were removed or reset.

### Independent Phase 19 verification (2026-12-24)

Re-read the Phase 19 request and inspected the current frontend, component tests, protected API routes and existing production screenshots. This verification did not start another phase. The only defect found was that dark-theme utility colors used by certificate loading/empty icons and request-error icons were not mapped for dark surfaces; `globals.css` now maps the indigo and red icon colors to readable dark-theme colors. No backend behavior, database schema, migration or environment configuration was changed.

| Phase 19 requirement | Result | Actual evidence and limits |
| --- | --- | --- |
| Application layout: sidebar, responsive navigation, active route, breadcrumbs, account menu, theme and notification indicator | Mostly implemented | `AppShell` and its tests cover grouped/collapsible desktop navigation, mobile drawer, breadcrumbs, account menu, persisted theme and logout-all. The shell exposes the notifications route through a bell shortcut. There is no unread/read notification model or API count, so a live unread badge cannot be provided or verified. |
| Dashboard | Implemented | The dashboard reads analytics and website overview endpoints; component tests cover date ranges, error retry, search, status filters, sorting, pagination and manual refresh. Reviewed `dashboard-1366.png`: empty data is shown as zero/unavailable and no fake monitoring values appear. |
| Website management | Implemented | Wizard, list, detail and settings suites cover authorization acknowledgement, paging, configuration, actions and missing-resource feedback. Settings now uses the API's `/viewports` endpoint. Website controllers obtain the authenticated user, and integration coverage exercises registration, configuration and ownership. |
| Visual comparison viewer | Implemented and component-tested | `comparison-viewer.test.tsx` covers private before/after/difference images, changed-region marks, slider and zoom, mismatched dimensions without distortion, approval, acknowledgement and another check. Reviewed the unavailable-ID production screenshot. A real stored comparison was unavailable, so image controls were not exercised against customer data. |
| Remaining pages and workflows | Implemented with focused coverage | The web suite includes dashboard, baselines/comparisons, domain/SSL, incidents, uptime, notifications, history, settings, admin, auth, website and capture tests (17 suites, 54 tests). Loading, error, retry and empty states are covered in the relevant components. Reviewed the narrow notifications screenshot; all event controls fit without an inner event-list scrollbar. |
| Responsive layout at 360, 390, 768, 1024, 1366, 1440 and 1920 px | Verified | The Phase 19 production Playwright pass measured 112 protected-route/width combinations and captured the auth routes at the same seven widths; it recorded no document/body horizontal overflow or uncaught page errors. This verification re-opened representative dashboard, notifications and unavailable-comparison screenshots. |
| Visible actions, navigation and accessibility | Mostly verified | Component tests exercise shell interactions, refresh/filter/page actions, website wizard flows, notification operations and comparison actions; the Playwright suite passed 12 browser tests. The smoke suite does not manually click every control on every page, and privileged admin actions were not run with a live administrator session. |
| Database relationships, frontend/backend integration and authorization | Verified for unchanged contracts | Prisma schema validation passed. Test migration deployment found 19 migrations and no pending migrations. API integration tests passed 44 cases, including cross-user workspace denial, authenticated website configuration and admin-role checks. Phase 19 changed only the viewport request path from `/websites/viewports` to `/viewports`; no schema or backend endpoint changed. |
| Docker integration | Configuration verified | Development/capture, test and production/capture Compose configurations all passed `config --quiet`. Existing test Postgres, Redis and object-storage containers remained running; this verification started or removed no services or volumes. |

Independent checks:

- `npm ci --cache /tmp/sitesentinel-phase19-independent-npm-cache` passed (1,249 packages). npm reported 27 audit findings (19 moderate, 8 high) and blocked five install scripts outside the existing allowlist; no scripts were approved and no audit fix was applied.
- `npm run lint` and `npm run typecheck` passed across workspaces. Lint still prints the non-fatal `jsx-ast-utils` TSNonNullExpression diagnostic.
- `npm test` passed 256 tests: API 89, browser Playwright 12, web 54, worker 66, monitoring 24, storage 2 and visual comparison 9.
- `npm run test:integration` passed 47 tests: storage 1, database 2 and API 44. It targeted only the guarded `sitesentinel_test` database; migrations were already current and fixture cleanup is scoped to test-created records.
- `npm run build`, Prisma validation, all three Compose configuration checks and `git diff --check` passed.

Not tested: a real administrator account and privileged admin workflows in a browser, an unread notification indicator because the data model does not expose read state, a data-rich visual comparison backed by real private screenshots, live external notifications, and a deployed production stack. No production or customer website was contacted. No database was reset, persistent volume was removed, or unrelated worktree change was discarded.

### Phase 20 — Comprehensive Testing, Evaluation and Performance Optimization (2026-12-24)

Added two configurable, isolated loopback demo sites and labeled visual/uptime evaluation cases. Added worker retention/idempotency tests, monitoring URL and signature security tests, private storage behavior tests, and an API baseline transition/ownership regression. Added reproducible core coverage reporting, controlled API and Redis throughput smoke scripts, database/object backup scripts, and a test-only connected fixture backup/restore rehearsal. Fixed retention job logging to use the normalized storage-reclaimed byte value rather than the untrusted raw result value.

Database changes: none. Existing migrations: 19, with no pending migration in `sitesentinel_test`. No production or persistent test volume was reset or removed. Temporary source test fixture rows were removed by generated IDs after the restore check. New restore databases were left intact; details are recorded in `docs/testing/phase20-test-report.md`.

New root commands: `coverage:core`, `backup:database`, `restore:database:test`, `backup:objects`, `restore:objects:test`, `backup:rehearsal:test`, `perf:api:test`, and `perf:queue:test`. Test restore/rehearsal commands refuse non-test database names and restrict their connections to the loopback test services. No new package dependency or environment variable was added.

Verification: `npm ci --cache /tmp/sitesentinel-phase20-npm-cache` passed; `npm test` passed 289 tests (API 89, browser 14, web 54, worker 78, monitoring 36, storage 9, visual comparison 9); `npm run test:integration` passed 48 tests (storage 1, database 2, API 45); lint, typecheck, production build, API smoke, queue smoke, backup/restore rehearsals, and test Compose config passed. Coverage is below target: 64.69% statements, 53.61% branches, 62.75% functions, and 69.62% lines across the selected core service set. The per-workspace metrics and all 1,465 uncovered branch locations are in `docs/testing/phase20-coverage-detail.json`.

Measured local results: API readiness p95 was 7.20 ms sequential and 32.11 ms at concurrency 10; a 100-query count workload averaged 0.90 ms against an empty test table. A synthetic Redis workload measured 1,589.32 jobs/s at concurrency 10 with a 4.93 MB process RSS increase. Chromium process-tree RSS peaked at 114.76 MB during the short fixture run; average capture and comparison took 481.88 ms and 69.43 ms. These are development-host smoke results, not a 4 vCPU/8 GB VPS capacity assessment.

Visual evaluation: 4 true positives, 0 false positives, 3 true negatives and 0 false negatives at a 0% alert threshold; at 0.5%, 2%, and 5%, recall was 50% because two small changes were below threshold. The small labeled set is not enough to recommend a production threshold.

Known limitations: the 80% unit-coverage target was missed; full UI-to-API-to-worker visual and outage workflows are not covered by one Playwright E2E flow; representative populated-data analytics benchmarks, Redis/worker restart fault injection, sustained memory/concurrency tests, and target-VPS profiling remain untested. `npm audit --json` reports 20 moderate and 8 high findings; `npm audit --omit=dev --json` reports 4 high Prisma-chain findings. `npm ls` also reports the `effect@3.20.0` / `@hookform/resolvers` `effect@^4.0.0` peer mismatch. The available suggested Prisma remediation is a major downgrade, so no audit fix was applied. See the [Phase 20 reports](testing/phase20-test-report.md) and [acceptance checklist](testing/phase20-acceptance-checklist.md).

### Independent Phase 20 verification (2026-12-24)

Re-read the original Phase 20 requirements and independently reran the full test suite after `npm ci`, the API/database/storage integration suite, lint, typecheck, production build, core coverage, local API/queue smoke workloads, Prisma schema validation, and test Compose validation. The detailed requirement-by-requirement evidence is in [phase20-independent-verification.md](testing/phase20-independent-verification.md). Phase 21 was not started.

The clean-install test suite passed 289 tests; integration passed 48 tests; lint, typecheck, build, schema validation, Compose configuration, and `git diff --check` passed. Coverage was remeasured at 64.69% statements (53.61% branches), so the requested 80% remains unmet. The full UI → API → worker Playwright workflows remain absent. Fresh local smoke measurements are recorded in the independent verification report. `npm ci` again reported 27 audit findings and blocked five lifecycle scripts; `npm ls prisma @prisma/config effect mysql2 --all --omit=dev` again exited 1 on the documented `effect` peer mismatch.

No Phase 20 product-code defect surfaced in the repeated suites. The unresolved coverage and full E2E items are acceptance gaps and remain open. No Phase 20 schema change was made; test migrations remained current at 19. The existing test services stayed running, and no production/application data or persistent volume was removed or reset. The database/object restore rehearsal was not repeated in this independent pass because it leaves each new restore database retained; the prior successful isolated rehearsal remains documented in the Phase 20 test report.

### Phase 21 — Production VPS Deployment and CI/CD (2026-12-25)

Prepared a single-VPS production deployment with Docker Compose and Caddy. No live VPS was contacted and no production deployment was performed.

Implemented:

- Added pinned, multi-stage Node API/web/worker/backup/migration image targets in the root [Dockerfile](../Dockerfile) and pinned Playwright browser and egress-proxy targets in [apps/browser/Dockerfile](../apps/browser/Dockerfile). Runtime Node services use the unprivileged `node` user; browser startup applies its fail-closed proxy firewall before dropping Chromium and the browser process to UID 1000. Images include health checks, read-only-compatible paths, init handling and graceful shutdown. Production dependency pruning retains workspace-local runtime dependencies needed by monitoring and visual comparison.
- Completed [compose.production.yaml](../compose.production.yaml) with app, worker, isolated browser/proxy, Postgres, AOF Redis, SeaweedFS object storage, migration and idempotent storage-initialization services, a custom non-root Caddy image, and a backup tool profile. Named data/certificate volumes, service limits, health checks, restart policies, log rotation, private networks and no-new-privileges/capability restrictions are configured. Non-profile service ceilings total 3.83 CPU and about 6.13 GiB; the optional backup profile adds 0.15 CPU and 256 MiB, for a configured maximum of 3.98 CPU and about 6.38 GiB under the 4 vCPU / 8 GiB target.
- Added [Caddyfile](../Caddyfile) routing `/api` to NestJS and other app paths to Next.js. The screenshot host only forwards GET requests carrying an S3 query signature to the private object store. Caddy is the only service with host port mappings.
- Added [`.env.production.example`](../.env.production.example) with placeholders only and documented secret generation/storage. Added scripts for safe installation, build/start, migrations, initial administrator creation, health/log inspection, update with pre-backup and application-image rollback, explicit rollback without replaying old migrations, backup, restore and systemd timer setup.
- Added age-encrypted PostgreSQL, object-store and environment backups with checksums, marked-directory retention and optional Restic off-host copy. Restore scripts refuse the active database, source bucket and non-empty object targets.
- Added [CI](../.github/workflows/ci.yml) for clean install, lint, typecheck, tests, Prisma migration validation, production build, Compose rendering and Docker builds, and a manual, `main`-only [production deploy workflow](../.github/workflows/deploy-production.yml) gated by a protected GitHub Environment.
- Added the Ubuntu VPS runbook at [docs/deployment-vps-ubuntu.md](deployment-vps-ubuntu.md), including SSH, Docker, firewall/DNS, configuration, migration, HTTPS, backups, monitoring, update and rollback steps.
- Fixed five deployment defects found during validation: Compose's flow-style tmpfs values split comma options into invalid mount paths; browser code did not declare its `@sitesentinel/monitoring` workspace dependency and runtime images omitted nested dependencies; the worker Redis health check could issue a command before its connection was ready; the upstream Caddy image ran as root; and the backup profile raised the combined resource ceiling slightly over four CPUs. The custom Caddy image now runs as UID 1000 with only `NET_BIND_SERVICE`, and the backup cap is 0.15 CPU. The corrected CI Compose checks include the capture overlay that defines the browser service.

Database/API changes: no Phase 21 schema or API changes; no new migration. The guarded `sitesentinel_test` database has 19 migrations and no pending migrations. Deployment-only backup and proxy configuration is documented in the environment templates.

Verification:

- `npm ci --cache /tmp/sitesentinel-phase21-npm-cache` passed and installed 1,249 packages. `npm run lint`, `npm run typecheck`, `npm test` (289 tests), `npm run test:integration` (48 tests) and `npm run build` passed. Lint retained the non-fatal `jsx-ast-utils` TSNonNullExpression diagnostic; integration retained the non-fatal pg overlapping-query deprecation warning.
- `npx prisma validate --config packages/database/prisma.config.ts`, all CI development/capture, test and production/capture Compose `config --quiet` commands, Caddy runtime validation, production image builds for web/API/worker/browser/egress proxy/Caddy/migrate/backup, shell/JavaScript syntax checks, workflow YAML parsing and `git diff --check` passed. `actionlint` was unavailable.
- A unique local `sitesentinel-phase21-smoke` Compose project started successfully; all long-running services and the one-shot migration and storage initialization jobs completed successfully. API readiness returned HTTP 200 with database, Redis and storage healthy; the app route responded through Caddy (HTTP 307 to its login flow); an unsigned screenshot-host request returned 404. Inspection showed only Caddy had host port bindings, backend/application/storage/capture-egress networks were internal, named data and Caddy volumes were mounted, and Chromium processes ran as UID 1000 in a non-privileged browser container. The temporary project uses loopback host bindings. Its services were stopped after validation; its dedicated named volumes and networks were preserved.
- The clean npm install reported 27 audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the existing allowlist. No audit fix or lifecycle approval was applied.

Not verified: public DNS/ACME issuance, provider firewall and IPv6, an actual Ubuntu kernel/seccomp deployment, sustained 4 vCPU / 8 GiB capacity, external SMTP delivery, off-server Restic access, or a production-format encrypted backup/restore. `age` and `restic` are not installed in the development environment. Phase 20's separate test-only database/object restore rehearsal remains evidence for its test scripts, not a verification of these new production backup scripts. Use an authorized staging VPS to verify those items before production. No live deployment, database reset, persistent-volume removal or unrelated worktree cleanup occurred.

### Independent Phase 21 verification (2026-12-25)

Re-read the original Phase 21 requirements and the repository/scoped instructions, reviewed the production Dockerfiles, Compose overlays, Caddy configuration, deployment and backup scripts, CI workflows and VPS documentation, then reran the available checks. This pass found and fixed the Caddy root-user defect described above; the evidence and remaining gaps are itemized in [phase21-independent-verification.md](testing/phase21-independent-verification.md). No following phase was started.

`npm ci`, lint, typecheck, all 289 unit/component/browser tests, all 48 database/storage/API integration tests, production build, Prisma validation, all three Compose configuration checks, workflow YAML parsing, production shell syntax and `git diff --check` passed. The full production image build passed for web, API, worker, browser, egress proxy, Caddy, migration and backup targets. A fresh isolated production-like Compose project brought every long-running service healthy; migration and storage initialization exited successfully. API readiness returned 200, the app route returned 307 to login, and the screenshot hostname returned 404 without a signed request. Runtime Caddy reported UID/GID 1000, was not privileged, had only `NET_BIND_SERVICE`, and could write its mounted state paths. Only Caddy published host ports; the review project was stopped after checks without deleting its named volumes or networks.

Unverified items remain public DNS/ACME, actual VPS firewall/IPv6 and kernel behavior, long-run capacity, real external delivery, a signed screenshot through a production bucket, and production-format encrypted backup/restore. `age`, `restic` and `actionlint` are unavailable locally. The fresh npm install reported 27 dependency audit findings and blocked five lifecycle scripts; no fixes or script approvals were applied. All pre-existing worktree changes were retained.

## Phase 22 — Final Application Verification, Acceptance Testing and Documentation (2026-12-25)

Re-read repository/scoped instructions, current progress, all application routes and architecture/deployment records. Reviewed the route tree, API controllers, available tests, latest migrations, Compose files, documentation links and final acceptance evidence. Removed the obsolete generic protected `[section]` page and its unused placeholder component because all actual routes have dedicated implementations. Added an E2E signed-out boundary check for all 16 protected routes. Updated the web workspace typecheck command to run Next.js 16 `next typegen` before `tsc --noEmit`; the first typecheck exposed stale `.next` route definitions after deletion, and the documented generation step fixed that reproducibly.

Expanded the repeatable acceptance run to capture both isolated student-controlled loopback demo sites at desktop, tablet and mobile dimensions (six capture combinations). It exercises seven labeled visual cases, configured masks, a missing keyword, HTTP 503 and recovery. It does not pretend to be the absent full UI→API→worker→storage→baseline→incident→notification flow; individual APIs and processors are covered by separate tests. No production target is added to URL/security allowlists.

Completed root setup/reference docs: installation, local development, environment variables, REST API, user/admin manuals, backup/restore, monitoring workflows, visual algorithm, limitations, future improvements, repeatable demo and final report. Added academic handover for overview/problem/objectives, functional/non-functional requirements, technology justification, architecture/database design, monitoring algorithms, actual evaluation methodology/results, limitations and a presentation script. Corrected the README's stale recurring-monitoring statement and refreshed architecture/database descriptions. Updated only current status and new verification records; historical phase notes remain intact.

Database/API: no schema or API change and no migration. Existing `sitesentinel_test` remains at 19 migrations with none pending. `apps/web/package.json` changes only the typecheck script; root scripts expose `test:e2e` and `demo:acceptance`. No runtime dependency or environment variable was added.

| Requirement area | Status | Verification evidence |
| --- | --- | --- |
| Core account/admin, website/page, viewport, monitoring, baselines, incidents, notifications and storage | Implemented and verified | The detailed per-area matrix is in [final-acceptance-report.md](testing/final-acceptance-report.md); API integration, worker, browser and component suites passed. Live external provider/deployment claims are excluded. |
| Two-site, multiple-viewport controlled demonstration | Partially implemented | `npm run demo:acceptance` passed 3 cases; both loopback fixtures rendered at 1366×768, 768×1024 and 390×844. Baseline and notification actions remain separately tested, not combined in one browser flow. |
| Full authenticated UI→API→worker workflow | Partially implemented | E2E route/capture suites and separate API/worker integration tests pass, but there is no one complete lifecycle E2E. |
| 80% unit coverage target | Partially implemented; target missed | `npm run coverage:core`: 64.69% statement, 53.61% branch, 62.75% function, 69.62% line; 1,465 branch locations uncovered. |
| Docker Compose and production images | Implemented but awaiting external verification | Dev/test/prod/tools Compose config passed and builds passed for web/API/worker/browser/egress-proxy/Caddy/migrate/backup. No live VPS or service recreation was performed in Phase 22. |
| Backup and restore | Implemented but awaiting external verification | Previous test-only connected database/object restore rehearsal passed. Production age-encrypted restore and off-host Restic were not run because tools/credentials are unavailable. |
| Documentation and academic handover | Implemented and verified | README's linked guides now exist. API and internal links checked. The matrix and dates/limits are in `docs/testing/final-acceptance-report.md`; the independent review is in [phase22-independent-verification.md](testing/phase22-independent-verification.md). |

Final checks:

- `npm ci --cache /tmp/sitesentinel-phase22-npm-cache`: passed, 1,249 packages; npm reported 27 audit findings (19 moderate, 8 high) and five blocked optional/lifecycle scripts. No audit fix or script approval was applied.
- `npm run lint`: passed, with the known non-fatal `jsx-ast-utils` TSNonNullExpression diagnostic.
- `npm run typecheck`: passed after the `next typegen` fix.
- `npm test`: passed 291 tests (API 89, browser 16, web 54, worker 78, monitoring 36, storage 9, visual comparison 9).
- `npm run test:integration`: passed 48 tests (storage 1, database 2, API 45); guarded migration deploy found 19 migrations and no pending changes. Existing non-fatal `pg` overlapping-query deprecation warning remained.
- `npm run test:e2e`: 16 Playwright cases passed. `npm run demo:acceptance`: 3 cases passed, including six site/viewport capture combinations.
- Latest demo run: 7 labeled visual cases; at 0% alert threshold TP 4/4, FP 0, TN 3/3, FN 0; at .5%, 2%, 5% TP 2, FP 0, TN 3, FN 2. Average capture was 372.125 ms (baseline + seven cases), average comparison 55.57 ms, and sampled peak Chromium process-tree RSS 117,280,768 bytes. These are one-run local-fixture measurements.
- `npm run build` and `npx prisma validate --config packages/database/prisma.config.ts`: passed. The build route table has dedicated routes and no generic placeholder route.
- Dev/capture Compose config passed using `.env.example`; test, production/capture and production tools-profile config passed using the corresponding templates. All eight production Docker image targets built. No containers were started by this check.

No live SMTP/Slack/Discord/webhook destination, public website, RDAP/WHOIS registry, public TLS host, GitHub-hosted workflow or production VPS was contacted. No DB reset, persistent-volume removal or deployment occurred. The app is not described as production-ready; open gates are documented in [known-limitations.md](known-limitations.md).

### Independent Phase 22 verification (2026-12-25)

Re-read the Phase 22 requirements and repository instructions, independently inspected the route tree, frontend/test coverage, API and worker tests, Prisma state, Compose configurations and handover documentation. The requirement-by-requirement evidence and limits are in [phase22-independent-verification.md](testing/phase22-independent-verification.md). No next phase was started.

Independent reruns passed lint, typecheck, 291 unit/component/browser tests, 48 database/storage/API integration tests, 16 Playwright E2E tests, production build, Prisma validation, four template-backed Compose configurations and all eight production image builds. `git diff --check` passed. Core statement coverage remains 64.69%, below the 80% target. The E2E run included seven labeled visual cases and the two-site, three-viewport local fixtures; it did not exercise a complete authenticated UI-to-worker lifecycle.

This pass corrected an obsolete progress sentence. Remaining limits include incomplete click-through of every authenticated/admin UI control, no live notification/provider or registry checks, no actual VPS validation, no production-format encrypted/off-host restore rehearsal, and known npm audit findings. No DB reset, persistent-volume removal, live deployment or unrelated worktree cleanup occurred.

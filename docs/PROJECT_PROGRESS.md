# SiteSentinel project progress

Last updated: 2026-12-22

## Current status

- Phase 1 — Project foundation: complete.
- Phase 2 — Docker infrastructure and database foundation: complete.
- Phase 3 — Authentication and authorization: complete.
- Phase 4 — Website management and monitoring configuration: complete.
- Phase 5 — Private screenshot storage and file management: complete.
- Phase 6 — Deterministic Playwright screenshot capture: complete.
- Phase 7 — Visual regression comparison engine: complete.
- Next recommended work: explicit baseline candidate review, approval/rejection, version history and rollback. Do not automatically replace an approved baseline.

## Current implementation

- Monorepo workspaces: apps/web, apps/api, apps/worker, apps/browser; shared packages: packages/database, packages/monitoring, packages/storage, packages/shared-types.
- Root npm workspaces and package-lock.json use exact dependency versions. Supported Node.js engines are ^20.19, ^22.12 or >=24; npm >=10.2.
- Web: Next.js App Router has public login, registration, forgot/reset pages and a server-guarded responsive workspace shell, plus website list/create/detail/settings flows. Website details offer manual capture, per-page viewport selection, private capture/difference/overlay previews, comparison summaries, capture history and failure messages. Admin users are shown only to ADMIN users. No monitoring results are fabricated.
- API: NestJS has validated configuration, global /api/v1 prefix, Swagger, database/Redis/private-storage readiness, cookie authentication, server-side sessions, password recovery, role checks, workspace membership checks, administrator user list, persisted website/page configuration, authorized screenshot metadata/download/delete and storage quota/usage endpoints. Visual-check history returns capture and comparison summaries after membership authorization. HMAC-authenticated internal worker routes accept capture PNGs, serve only the active job's current or matching approved baseline PNG, and store generated comparison artifacts.
- Worker: BullMQ `visual-capture` queue and a Nest worker run manual jobs outside the API process. The worker revalidates scope/authorization, captures pages through the isolated browser, compares private PNGs against the approved baseline for that page/viewport/capture hash, stores diff and overlay images through the HMAC internal API, persists result metrics and publishes above-threshold events to `visual-comparison-events`. The event queue has no incident consumer yet. Capture failures retry and queued DB records are recovered after restart.
- Comparison package: `packages/visual-comparison` uses pinned Pixelmatch 5.3.0 and PNGJS 7.0.0. It validates PNGs and resource limits, excludes bounded selector-mask rectangles from its denominator, emits all six comparison results, creates diff/overlay PNGs, and clusters changed pixels into capped affected-region boxes.
- Browser and egress: `apps/browser` runs Playwright 1.66.1 with matching pinned Chromium, fixed settings, fresh contexts, stability/resource limits and selector masks. A separate authenticated egress proxy validates and pins DNS answers, constrains origin/ports and caps response size. The browser's container firewall permits outbound connections only to the proxy; no DB/Redis/S3 credentials enter the browser container.
- Development Compose: PostgreSQL, Redis, SeaweedFS, loopback-only Mailpit, browser and egress proxy run through root scripts. PostgreSQL/Redis/S3/Mailpit and browser host mappings use 127.0.0.1 only; the proxy has no host-published port.
- Production Compose: infrastructure plus isolated browser/proxy overlay has resource limits and no public database, Redis, storage, browser or proxy ports. Browser control is loopback-bound for the current host-run worker. Web/API/worker release containers, Caddy and a production migration runner are still future deployment work.
- Database: Prisma 7.10.1 schema and forward-only migrations live in packages/database. Phase 3 added USER/ADMIN role, terms acknowledgement and hashed reset-token fields. Phase 4 added website authorization records, independent monitoring settings, timezone and scaled viewport constraints. Phase 5 added screenshot ownership/purpose/deletion metadata, website quota bytes, upload reservations and orphan cleanup records. Phase 6 added capture job metadata and screenshot uniqueness. Phase 7 stores per-screenshot mask rectangles and comparison website/page/viewport, baseline/current/diff/overlay references, status, pixel totals, percentage, applied thresholds, bounding boxes, error details and duration. Test PostgreSQL, Redis and SeaweedFS use a separate Compose project, ports, credentials and volumes.
- No .git directory is present in this workspace; Git status and tracked/untracked changes cannot be reported.

## API endpoints

- GET /api/v1/health — API liveness.
- GET /api/v1/health/ready — readiness check for PostgreSQL, Redis and private S3 storage; returns 503 when a required dependency is unavailable.
- POST /api/v1/auth/register, POST /api/v1/auth/login — create USER accounts or authenticate and issue an opaque HTTP-only cookie.
- GET /api/v1/auth/me — return the current session user.
- POST /api/v1/auth/logout, POST /api/v1/auth/logout-all — revoke one or all sessions.
- POST /api/v1/auth/password/forgot, POST /api/v1/auth/password/reset — generic SMTP reset request and single-use reset completion.
- GET /api/v1/workspaces, GET /api/v1/workspaces/:workspaceId — list memberships and read a workspace after membership authorization.
- GET /api/v1/admin/users — paginated user list restricted to ADMIN.
- GET/POST /api/v1/websites — workspace-scoped listing with search/status/pagination and authorized website creation.
- GET/PATCH/DELETE /api/v1/websites/:websiteId — scoped detail, edit/pause/resume and removal.
- PATCH /api/v1/websites/:websiteId/monitoring-settings — domain/SSL preferences and timezone.
- POST/PATCH/DELETE /api/v1/websites/:websiteId/pages and PUT /api/v1/websites/:websiteId/pages/:pageId/configuration — explicit page management and per-page settings.
- POST/PATCH/DELETE /api/v1/websites/:websiteId/maintenance-windows — one-time maintenance windows.
- GET /api/v1/viewports and POST /api/v1/viewports/custom — built-in presets and safe custom dimensions.
- GET /api/v1/websites/:websiteId/storage-usage — return live screenshot, reservation, orphan and quota byte counts after membership authorization.
- PATCH /api/v1/websites/:websiteId/storage-quota — set a 100 MiB–1 TiB quota for workspace owners/admins.
- GET /api/v1/websites/:websiteId/screenshots/:screenshotId — read safe screenshot metadata without an object key.
- GET /api/v1/websites/:websiteId/screenshots/:screenshotId/download-url — issue a membership-checked 60-second signed URL (maximum 300 seconds).
- DELETE /api/v1/websites/:websiteId/screenshots/:screenshotId — idempotently remove a non-baseline screenshot; baseline references are protected.
- POST /api/v1/websites/:websiteId/pages/:pageId/visual-checks — enqueue a manual capture for configured viewport IDs and return HTTP 202 with the monitoring job ID.
- GET /api/v1/websites/:websiteId/pages/:pageId/visual-checks — list the latest 20 capture jobs, screenshot metadata and comparison summaries for an authorized workspace member.
- POST /api/v1/internal/worker/visual-captures/:jobId/screenshots/:viewportId — private HMAC-authenticated worker upload for an active configured job; not available to frontend sessions.
- GET /api/v1/internal/worker/visual-captures/:jobId/screenshots/:viewportId/:role/:screenshotId/input — HMAC-only read of the active job's screenshot or its matching approved baseline.
- POST /api/v1/internal/worker/visual-captures/:jobId/screenshots/:actualScreenshotId/:viewportId/artifacts/:comparisonId/:kind — HMAC-only upload of a deterministic private difference or overlay PNG.
- Swagger UI: /api/docs; generated document: /api/docs-json.

## Environment and setup

- Development: copy .env.example to .env; run npm ci, npm run infra:up, npm run db:generate, npm run db:migrate:dev and npm run db:seed. Mailpit is at http://localhost:8025.
- Test: copy .env.test.example to .env.test; run npm run infra:up:test and npm run test:integration. The test Compose project includes separate PostgreSQL, Redis and SeaweedFS volumes/credentials. Test migration and API integration setup require the configured `*_test` PostgreSQL name.
- Initial administrator: run npm run admin:create in a terminal attached to the intended development or production database. It prompts for the password without accepting it in command arguments and refuses when an administrator already exists.
- Production template: .env.production.example. Use a private .env.production, unique credentials and a separate COMPOSE_ENV; never commit actual env files.
- Infrastructure commands: npm run infra:up, npm run infra:down and npm run infra:logs. infra:down does not remove volumes.
- Development services: run npm run dev:web, npm run dev:api and npm run dev:worker in separate PowerShell terminals. Start infrastructure with `npm run infra:up`; its capture overlay builds the browser and outbound proxy.
- Capture environment: configure `BROWSER_SERVICE_URL`, `BROWSER_SERVICE_TOKEN`, `BROWSER_PROXY_CONTROL_TOKEN`, `BROWSER_PROXY_MAX_RESPONSE_BYTES`, `BROWSER_NAVIGATION_TIMEOUT_MS`, `BROWSER_CAPTURE_TIMEOUT_MS`, `BROWSER_DOM_STABLE_MS`, `BROWSER_DOM_STABILITY_TIMEOUT_MS`, `BROWSER_SCROLL_TIMEOUT_MS`, `BROWSER_MAX_RESOURCE_REQUESTS`, `BROWSER_MAX_REQUEST_BYTES`, `WORKER_INTERNAL_TOKEN`, `WORKER_API_URL` and Redis/API URLs. Compose sets the browser-only `BROWSER_HTTP_PROXY` internally. The three internal secrets must be unique and at least 32 characters; production rejects development/test values. See all templates for exact values.
- Database utilities: npm run db:generate, npm run db:migrate:dev, npm run db:migrate:deploy, npm run db:studio and npm run db:seed.
- Private screenshot settings: `S3_ENDPOINT`, `S3_PRESIGNED_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, image size/dimension limits, signed URL TTL, default website quota, screenshot/difference/temporary/job retention and cleanup batch variables are in `.env.example`, `.env.test.example` and `.env.production.example`.
- Full verification: npm run lint, npm run typecheck, npm test, npm run test:integration and npm run build.

## Known limitations

- Only manual visual captures and comparisons execute. No UI or API exists yet for baseline candidate approval, rejection, superseding, version history or rollback, so a `NO_BASELINE` result is expected until an approved baseline exists. The `visual-comparison-events` queue has no incident consumer; recurring visual schedules, uptime/keyword/domain/SSL checks, incidents and notification delivery remain unimplemented. Storage cleanup is still unscheduled for Phase 12. Maintenance windows are not used to suppress jobs. Email verification, MFA and active-session management UI are also outside Phase 3.
- Browser capture rejects all HTTP redirects before following them; register the authorized final URL directly. This fails closed but means sites that rely on canonical or slash redirects need their page URL adjusted first.
- The pinned capture image was built and run in Docker on this workspace. Its browser endpoint and restricted proxy passed health checks, the browser and Chromium processes ran as UID 1000, and the browser control port was bound to loopback only. Full remote VPS/Linux firewall behavior and production host hardening still require deployment-host verification.
- Website registration and every queued capture validate DNS/scope. The browser and proxy do request-time DNS pinning and browser-container network egress restrictions; no other monitoring transport is implemented yet.
- The production migration script exists, but production migrations must run from a future API/release container attached to the private Compose network. The current production Compose file cannot run migrations from the VPS host because PostgreSQL is not published.
- Current npm audit (2026-12-22) reports 27 findings (19 moderate, 8 high); `npm audit --omit=dev` reports four high findings in the Prisma 7.10.1 config/effect/mysql2 dependency graph. npm offers a major downgrade to Prisma 6.19.3, which was not applied because it conflicts with the pinned Prisma 7 architecture. Reassess a compatible patched Prisma release before production packaging.
- npm install-script policy explicitly allows pinned prisma 7.10.1 and @prisma/engines 7.10.1. npm still warns that esbuild, @parcel/watcher, @scarf/scarf and msgpackr-extract install scripts are not approved; current install, tests and builds pass without enabling them.
- The GitHub Actions workflow was added but was not run on GitHub from this workspace. Local verification results for Phase 6 are recorded below.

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
- npm audit findings and the non-fatal Windows Playwright/Node assertion remain as recorded above; no automatic dependency downgrade was applied.
- Next recommended phase: baseline candidate review and approval/rejection/versioning. Preserve the current comparison and capture behavior and never replace an approved baseline automatically.


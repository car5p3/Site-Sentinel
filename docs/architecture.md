# Deployment and isolation architecture

This document records the Phase 2 infrastructure, Phase 3 authentication, Phase 4 website configuration, Phase 5 private screenshot storage and Phase 6 manual browser capture currently implemented. Visual comparison, baseline lifecycle, recurring checks and full app deployment remain planned.

## Phase 2 infrastructure in this repository

- `compose.yaml` defines PostgreSQL, Redis and SeaweedFS on a private user-defined bridge network, with named persistent volumes, health checks, UTC configuration and restart policies.
- `compose.dev.yaml` binds PostgreSQL, Redis and the S3 API to `127.0.0.1` for local development. It does not publish storage administration ports.
- `compose.production.yaml` is a resource-limited hardening overlay. The base file and production overlay publish no host ports; a future Caddy service should be the only public entry point.
- Redis persists AOF data on a named volume, requires authentication, uses `noeviction`, and has a bounded memory setting. At its memory limit it returns write errors rather than evicting queued jobs; production needs capacity alerts and retry handling.
- SeaweedFS stores data on a named volume and authenticates S3 requests. Its admin/component ports are reachable only on the private Compose network and its admin interface has a separate password. No storage service is public in production.
- PostgreSQL schema and migrations live under `packages/database`. The API has a liveness route and a separate database readiness route; the worker connects through the same shared database module.

The Compose test database uses its own project, named volume, loopback port, private bridge and `.env.test` credentials. The test migration config reads only `TEST_DATABASE_URL`.

## Phase 3 authentication boundary

- The browser stores only the opaque `sitesentinel_session` cookie. It is HTTP-only, SameSite=Lax, path-wide, expires with the server session, and is Secure in production. PostgreSQL stores an HMAC-SHA-256 digest of its random 256-bit value, keyed by `SESSION_SECRET`; the raw token is never persisted or exposed in JSON. Rotating `SESSION_SECRET` invalidates existing sessions and reset links.
- NestJS validates the session on every protected API request. Sessions are revocable per device, by all-device logout, and after a successful password reset. Expired and disabled-user sessions fail closed.
- Unsafe API methods require an exact normalized `WEB_ORIGIN`. CORS credentials are enabled only for that origin; this works with SameSite=Lax and blocks cross-site form and script requests.
- The Next.js protected route group calls `/auth/me` server-side and redirects before rendering the workspace. Client forms use credentialed fetch; they do not place tokens in localStorage. API checks remain authoritative and workspace handlers verify current membership.
- `USER` is the registration default and registration DTOs reject unknown role fields. `ADMIN` is created only by the first-admin CLI while no administrator exists; `/admin/users` requires the ADMIN role on the API.
- Reset tokens are random single-use values; only HMAC-SHA-256 digests and expiry timestamps are stored. Reset mail uses SMTP. Development Compose includes Mailpit on loopback; production must configure a real SMTP relay.
- Login and reset request limits use atomic Redis Lua counters. Redis errors fail authentication closed rather than bypassing limits.

## Phase 4 website and configuration boundary

- `apps/api/src/websites` provides authenticated website, page, monitor configuration, viewport and maintenance-window endpoints. Every website operation first checks workspace membership; writes reject VIEWER memberships. Administrators do not bypass workspace ownership.
- `Website` stores root URL, description, owner acknowledgement record/timestamp, pause state, timezone and website-level domain/SSL preferences. `WebsitePage` URLs are entered by users; no crawler or discovery operation exists.
- `MonitorConfig` stores independent visual, uptime and keyword options per page, selected shared/custom viewport references, thresholds, readiness and ignore selectors, and event notification preferences. A configuration write never enqueues `MonitoringJob` rows.
- The current initial administrator and workspace owner/member roles continue to use the Phase 3 session guard and origin check.

## Phase 5 private object storage boundary

- `packages/storage` wraps the AWS S3 SDK against the authenticated private SeaweedFS S3 API. It generates managed user/website/page/viewport keys with logical screenshot, baseline, difference and processing directories. The adapter is provider-compatible through environment configuration.
- The API's `StorageModule` owns the adapter lifecycle. Readiness reports PostgreSQL, Redis and private S3 health. S3 credentials stay on the API/server side; the web app receives only a short-lived, authorized download URL.
- `ScreenshotStorageService` authorizes workspace membership and role, validates page, viewport and optional job references, reserves quota under a website row lock, uploads the PNG, and then writes metadata. Metadata contains the key, dimensions, file size, MIME type, checksum, purpose and capture time; PostgreSQL stores no image bytes.
- PNG validation checks the complete chunk stream, CRCs, compressed decoded rows, supported color format and safe size/dimension bounds before upload. Signed URLs default to 60 seconds and are capped at 300 seconds.
- Failed upload/database paths attempt idempotent object deletion. Failed compensation creates an `OrphanedStorageObject` and leaves quota accounted until retry. `StorageReservation` tracks in-flight and failed writes.
- Website/page deletion holds a website row lock, rejects active upload reservations, deletes scoped objects before database cascades and rolls back database removal if object storage fails.
- Per-website quota usage includes live screenshot objects, active reservations and orphaned objects. Ordinary/difference objects default to 30 days, processing files to 24 hours, and completed job rows to 90 days. Baseline objects and any screenshot attached to a baseline are protected.
- `StorageRetentionService.runCleanup()` is implemented for a later scheduler, but Phase 5 does not schedule it. The trusted Phase 6 worker upload path is private and HMAC-authenticated; there is no public arbitrary-key upload API.

## Phase 6 manual visual capture boundary

- `apps/api/src/visual-captures` authorizes a workspace writer, revalidates the exact website root and page scope, snapshots the current page settings/viewports into a `MonitoringJob` and enqueues it in BullMQ. The HTTP request returns the durable job ID without running Chromium in the API process.
- `apps/worker` runs the `visual-capture` BullMQ consumer at concurrency one. It rechecks current membership, authorization acknowledgement, enabled page and unchanged URL scope before processing. It retries transient failures, records a stable error code/summary and uses database/queue reconciliation to recover jobs after restarts.
- `apps/browser` is a separate Playwright service built from the pinned matching `mcr.microsoft.com/playwright:v1.66.1-noble` image. It receives only its HMAC service secret and proxy session-control secret; it has no PostgreSQL, Redis, S3 or Docker credentials.
- Browser-to-worker and worker-to-API operations use short-lived HMAC-signed requests, timestamps and single-use nonces. The API accepts PNG bytes only for an active, authorized job and a viewport in that job's immutable capture snapshot. It then delegates to Phase 5's ownership, quota, PNG validation and private S3 persistence service.
- The browser uses one fresh context per capture, fixed `en-US` locale, configured IANA timezone, scale factor one, light color, reduced motion, disabled animations, hidden caret, bounded font readiness/DOM quiet/lazy scrolling and dimension/file size limits. Explicit dynamic masks and authorized consent selectors are applied; the runner does not click consent or access-control controls.
- The separate `egress-proxy` owns `capture-outbound`; Chromium is attached to a dedicated bridge so Docker can publish its development control port on loopback. The browser image applies an IPv4/IPv6 output firewall permitting new connections only to that proxy. The proxy creates temporary basic-auth sessions restricted to one exact origin, resolves and validates every DNS answer, pins HTTP sockets and HTTPS CONNECT IP addresses, limits destinations to standard HTTP/HTTPS ports, and caps response bytes. Browser request routing separately limits request count/method and main-frame redirects to the authorized root path. Failure to set up the firewall, proxy session or DNS validation blocks capture.
- In development the browser control port is published only on `127.0.0.1:4080` for the host-run worker; the proxy has no host binding. Production configuration keeps the proxy private and maps the browser control port only to loopback for the current host-run worker. When API/worker application containers are introduced, move them onto a private Compose network and remove this host mapping.
- The website detail page lets a user select already configured viewports, queue a manual capture, see status/failure details and view a short-lived private screenshot URL. A first screenshot can be considered by a future baseline review; Phase 6 does not compare images or approve baselines.

## Planned application services

- `web`: Next.js interface, eventually exposed through Caddy. Authentication and website configuration routes exist.
- `api`: NestJS application API with authentication, website/page CRUD, workspace membership checks, administrator user listing and authorized private screenshot metadata/download/delete/quota routes. Monitoring execution and audit event writes remain future work.
- `worker`: the manual visual capture BullMQ consumer exists. Recurring schedule, uptime/domain/certificate, notification and retention consumers remain future work.
- `browser`: isolated Playwright/Chromium capture service plus dedicated egress proxy are implemented for manual captures. It receives no database, Redis, storage or Docker credentials and is not publicly exposed.
- `caddy`: TLS termination and routing for the web and API; not implemented yet.

The production Compose files cover infrastructure and browser/proxy services but not the web, API or worker release containers, Caddy or a migration runner. The browser is available on loopback only to support the currently host-run worker; there are no public browser/proxy/database/Redis/storage ports.

## Browser isolation and target URL policy

The browser runner is a high-risk boundary because users supply target URLs. `packages/monitoring/src/outbound-url-security.ts` now parses HTTP(S) URLs, rejects embedded credentials and unsafe ports, checks IPv4 and IPv6 special-use ranges, resolves every hostname result and rejects mixed public/private DNS answers. Website page registration additionally checks the exact authorized origin and root path. `createPinnedLookup` is available to pin future Node HTTP(S) sockets to validated addresses; future clients must preserve the original host for TLS name verification. `validateRedirectTarget` resolves and rechecks each redirect inside the authorized website scope.

Those shared checks protect registration and request-time browser capture. The API validates before enqueueing, Playwright validates its navigation/subresource URL scope, and the proxy validates/resolves/pins destinations at connection time to prevent DNS rebinding. The browser container firewall blocks direct egress to private Compose networks and cloud metadata addresses. There is no redirect-hop API for general requests: browser main-frame redirects must remain within the exact configured root path and requests are bounded by timeout and request-count limits. No unrestricted crawling is planned: capture operates only on explicitly configured pages owned by the operator or covered by written authorization.

## Future processing flow

The API persists settings and now enqueues explicit visual capture jobs. The worker dispatches only those manual jobs to the isolated browser, then stores real PNG output through an authenticated internal API path. The next visual phase can compare a capture with an approved baseline and implement baseline review and rollback. Uptime/keyword/domain/certificate jobs, recurring scheduling, incidents, notifications and their bounded retry flows are still unimplemented.

## Data and operations

Prisma Migrate is the only schema-change mechanism. Add backups, retention policy, restore drills, structured logs, metrics and operational alerting before production operation. Docker named volumes preserve data during container replacement but do not protect against VPS or disk loss. SeaweedFS is configured as a single-node service for the single-VPS target, so its data must have independent backups; it does not provide node-level redundancy in this topology.

Development, staging, production and test use separate environment files, credentials, Compose project names and data volumes. Never point destructive test utilities at a non-test database.

# API reference

The REST API is rooted at `/api/v1`. Requests that require a user session use the HTTP-only session cookie; unsafe methods also require the configured same-origin request policy. Workspace-owned operations are membership scoped, and write operations require an appropriate membership role. Administrator endpoints require an administrator session on the backend. Internal worker routes use HMAC authentication and are not public user APIs.

In non-production mode, Nest Swagger is served from `/api/docs` with JSON at `/api/docs-json`. Production disables the interactive API documentation endpoints. Request/response DTOs and current examples in Swagger and controller definitions are authoritative.

## Authentication and workspace

| Method and path | Purpose |
| --- | --- |
| `POST /api/v1/auth/register`, `/login`, `/logout`, `/logout-all`, `/password/forgot`, `/password/reset` | Account registration, session lifecycle and password recovery. |
| `GET /api/v1/auth/me` | Current authenticated account and memberships. |
| `GET /api/v1/workspaces`, `/workspaces/:workspaceId` | Current user's workspace list and membership-scoped detail. |

## Websites and capture

| Method and path | Purpose |
| --- | --- |
| `GET/POST /api/v1/websites`; `GET/PATCH/DELETE /api/v1/websites/:websiteId` | Search/list, register, inspect, update, pause/resume and remove authorized websites. |
| `PATCH /api/v1/websites/:websiteId/monitoring-settings` | Website monitoring settings. |
| `POST /api/v1/websites/:websiteId/pages`; `PATCH/DELETE /api/v1/websites/:websiteId/pages/:pageId` | Explicit page management. |
| `PUT /api/v1/websites/:websiteId/pages/:pageId/configuration` | Per-page visual, uptime, keyword, viewport and capture configuration. |
| `POST /api/v1/websites/:websiteId/maintenance-windows`; `PATCH/DELETE /api/v1/websites/:websiteId/maintenance-windows/:windowId` | Create/update/delete one-time maintenance windows. |
| `GET /api/v1/viewports`; `POST /api/v1/viewports/custom` | Built-in and bounded custom viewport definitions. |
| `POST/GET /api/v1/websites/:websiteId/pages/:pageId/visual-checks` | Queue an authorized manual capture and list its capture jobs. |
| `GET /api/v1/websites/:websiteId/storage-usage`; `PATCH /api/v1/websites/:websiteId/storage-quota` | Storage accounting and quota administration. |
| `GET /api/v1/websites/:websiteId/screenshots/:screenshotId`; `GET .../download-url`; `DELETE .../:screenshotId` | Authorized screenshot metadata, short-lived signed download and safe deletion. |

## Monitoring, review and operations

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/baselines`; `GET /baselines/:baselineId/history`; `POST /baselines/:baselineId/approve`, `/reject`, `/restore` | Baseline candidates, version history and explicit review/rollback. |
| `GET /api/v1/visual-comparisons`; `GET /visual-comparisons/:comparisonId`; `POST /visual-comparisons/:comparisonId/acknowledge` | Comparison history/detail and acknowledgement. |
| `GET /api/v1/uptime`; `GET /websites/:websiteId/pages/:pageId/uptime`; `POST .../uptime-checks` | Uptime summaries, page history and manual check enqueue. |
| `GET /api/v1/domain-expiration`; `GET /websites/:websiteId/domain-checks`; `GET /domain-check-jobs/:jobId`; `POST /websites/:websiteId/domain-checks`; `PUT /websites/:websiteId/domain-expiration` | Domain status/history, refresh job, refresh enqueue and manually verified date. |
| `GET /api/v1/certificate-expiration`; `GET /websites/:websiteId/certificate-checks`; `GET /certificate-check-jobs/:jobId`; `POST /websites/:websiteId/certificate-checks` | TLS certificate status/history and manual inspection. |
| `GET /api/v1/monitoring-jobs`; `POST /monitoring-jobs/:jobId/retry` | Filtered job history and authorized failed-job retry. |
| `GET /api/v1/incidents`; `GET /incidents/:incidentId`; `POST /incidents/:incidentId/acknowledge`, `/resolve` | Incident list/detail, timeline, acknowledgement and resolution. |
| `GET /api/v1/analytics/dashboard`, `/analytics/websites`, `/analytics/websites/:websiteId` | Workspace analytics and website detail aggregates. |
| `GET /api/v1/health`, `/api/v1/health/ready` | Liveness and dependency readiness. |

## Notifications, settings and administration

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/notifications`; `POST /api/v1/notifications/channels`; `PATCH/DELETE /api/v1/notifications/channels/:channelId`; `POST /api/v1/notifications/channels/:channelId/test` | List/configure encrypted notification channels and explicitly enqueue a test message. |
| `GET /api/v1/notifications/deliveries`; `POST /notifications/deliveries/:deliveryId/retry` | Delivery history and safe failed delivery retry. |
| `GET /api/v1/settings`, `/settings/preferences`, `/settings/sessions`; `PATCH /settings/profile`, `/settings/password`, `/settings/preferences`; `POST /settings/email/verify`; `DELETE /settings/sessions/:sessionId`, `/settings/account` | User profile, preferences, reauthenticated sensitive changes, session management and confirmed account deletion. |
| `GET /api/v1/admin/dashboard`, `/admin/users`, `/admin/websites`, `/admin/jobs/failed`, `/admin/notification-deliveries/failed`, `/admin/audit-logs` | Administrator-only system, user, site, failure and audit views. |
| `PATCH /api/v1/admin/users/:userId/status`, `/role`, `/limits`; `POST /admin/users/:userId/revoke-sessions` | Administrator user controls, guarded against removal of the final active admin. |
| `PATCH /api/v1/admin/websites/:websiteId/status`, `/limits`; `POST /admin/jobs/:jobId/retry`, `/admin/notification-deliveries/:deliveryId/retry` | Administrator site controls and supported failed work retries. |

Internal worker capture/artifact and retention routes are under `/api/v1/internal/worker/*`; they require the worker's signed request policy. They are deliberately excluded from public application use. Refer to the controller DTOs and tests for detailed validation and error contracts.

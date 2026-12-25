# Security architecture

This describes the defensive controls present in SiteSentinel as of Phase 18. It is an implementation map, not a certification or penetration-test report.

## Trust boundaries and data flow

```text
Browser client
  | HTTPS, exact configured WEB_ORIGIN, HttpOnly session cookie
  v
Next.js UI ---- API (NestJS) ---- PostgreSQL / Redis / private S3-compatible storage
                    |   \
                    |    \ durable jobs and outbox events
                    v     v
               Worker ---- restricted egress proxy ---- public authorized websites
                  |                 ^
                  +---- TLS / RDAP / fixed WHOIS / configured notification providers
```

The API and worker use the backend endpoints and credentials from environment configuration. The capture browser is on its own Compose network and cannot route directly to the backend network. Its startup entrypoint installs IPv4 and IPv6 output-deny rules, permits loopback and established traffic, permits new TCP connections only to the egress proxy, then drops to UID 1000 before Chromium starts. Chromium is launched with its sandbox enabled. The proxy has no Linux capabilities and now runs as UID 1000.

## Identity and authorization

- Passwords use Argon2id with a 64 MiB memory cost, three iterations and one lane. Login errors do not disclose whether an account exists; login, recovery and email verification actions have Redis-backed limits.
- Sessions are random opaque tokens; only an HMAC of each token is stored. Production uses an `__Host-` Secure, HttpOnly, SameSite=Lax cookie with `Path=/`. Sessions expire after seven days absolute or 24 hours idle; users and administrators can revoke sessions, and password changes revoke existing sessions.
- There is no refresh-token endpoint or refresh-token credential. Each login creates a new server-side session; password reset, email change, logout, suspension and explicit revocation invalidate existing sessions.
- Unsafe cookie-authenticated requests require an exact `Origin` match with configured `WEB_ORIGIN`; CORS allows only that single origin with credentials. `Origin: null` and missing origins are rejected for mutations.
- User data queries are scoped through workspace membership. Writes additionally check role. Internal worker routes require signed requests or an internal bearer token and validate the referenced job and website.
- Administrative endpoints require backend administrator authorization. Database transactions and an advisory lock protect the final active administrator from suspension, demotion or deletion.

## Outbound request controls

All URL-driven HTTP and HTTPS paths use the shared validator. It rejects credentials in URLs, non-HTTP(S) schemes, nonstandard ports, local/reserved/metadata names, private or special-use IP addresses, and hostnames with any non-public DNS answer. The checked DNS answers are supplied as the socket lookup function, so the connection does not perform a second uncontrolled DNS lookup. Redirects are revalidated before connection and must remain in the authorized website origin/path scope.

- Browser page navigation and subresources are routed through the isolated proxy. Requests are restricted to GET/HEAD, capped by request count, response bytes and time, and checked against the registered website scope. WebSockets and automatic redirects are blocked.
- Uptime requests use pinned DNS, bounded response reads and timeouts. Redirects are manually followed only after a new validation.
- RDAP uses the IANA bootstrap registry, then validates and pins registry destinations. WHOIS uses a fixed in-code registry host allowlist and resolves/pins each host; users cannot specify a WHOIS destination.
- TLS inspection validates the hostname and certificate normally. If trust/hostname/date verification fails, a separate diagnostic handshake reads certificate metadata only and sends no application request.
- Webhook requests are pinned, do not follow redirects and have response/time limits. Slack and Discord are restricted to their known hosts. Generic webhooks must resolve publicly. SMTP ports are limited to 25/465/587, with pinned public DNS and bounded connection/greeting/socket times.

These application checks do not replace host firewall policy. Production operators must block internal, loopback, link-local and metadata destinations at host egress as well, and must keep API/worker processes on private network paths. Docker Compose alone does not provide a portable hostname-based egress allowlist for API, worker or the proxy's public registry/provider connections.

## Storage and secrets

Screenshot objects use managed keys, PNG validation and per-website quota reservations. The production Compose base has no host-published database, Redis or object-store ports. Screenshot downloads require an ownership-scoped API lookup and a short-lived signed URL (default 60 seconds, hard cap 300 seconds). Baseline screenshots are retained; deletion records storage state and does not erase retained baseline history. Notification provider configuration is encrypted with authenticated encryption and a 32-byte environment key. API and worker receive the key; the browser does not receive database, Redis, SMTP or S3 credentials.

See [Secrets management](secrets-management.md) for generation, placement, rotation and recovery guidance.

## Resource controls

- Account caps for websites, pages and active schedules are persisted and administrator-configurable.
- `MIN_MONITORING_INTERVAL_MINUTES` enforces a minimum schedule interval. Supported interval choices and service hard limits remain in DTOs and workers.
- `VISUAL_CAPTURE_CONCURRENCY`, `PER_SITE_CONCURRENCY`, browser request/response/time/dimension controls, worker queue timeouts and Compose CPU/memory/PID limits bound capture work.
- `API_RATE_LIMIT_REQUESTS` and `API_RATE_LIMIT_WINDOW_MS` cap requests per client address. Manual monitoring and test-delivery calls share per-user `MANUAL_CHECK_MAX_PER_WINDOW` / `MANUAL_CHECK_WINDOW_MS` limits. Redis failures fail closed for these actions.
- `STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES`, per-website administrator quota, maximum PNG bytes/dimensions and queue retention settings bound storage use. Notification channels also have configurable cooldowns.

## HTTP surface

The API disables `X-Powered-By`, emits no-store, CSP, frame/content-type/referrer/permissions/cross-origin resource headers, and emits HSTS in production. JSON and URL-encoded bodies are capped at 100 KiB; the internal signed screenshot upload has its own 21 MiB raw-body limit. DTO validation transforms input, rejects unknown properties, and validates pagination/query bounds. Swagger is not mounted in production.

## Deployment boundaries

Compose publishes only loopback-bound development infrastructure ports. Production base Compose publishes none; the capture overlay binds the browser control port to host loopback because the current API/worker release runs as host processes. API, worker and public web/reverse-proxy containers are not yet represented in the base Compose files. Production must keep the API behind the configured reverse proxy, set `API_TRUST_PROXY_HOPS` to the exact trusted proxy depth, and firewall direct API access. Do not mount the Docker socket or run application containers privileged.

## Remaining risks

- No independent external penetration test, host firewall audit, deployment-host inspection, backup restore drill or live service verification was performed for this phase.
- The repository-wide npm audit still reports high-severity advisories in Prisma's pinned CLI dependencies (`effect` and `mysql2`) and high/moderate test/build-tool dependencies. The registry's suggested fix downgrades Prisma 7 to 6 and is a breaking change. Do not apply it without a separately planned ORM compatibility review. The vulnerable MySQL driver is in the Prisma CLI dependency tree; this project uses PostgreSQL. See the Phase 18 audit results in `PROJECT_PROGRESS.md`.
- The host firewall, Docker daemon configuration, kernel seccomp support, production TLS termination, secrets manager/backups and actual private S3 bucket policy must be verified by the operator. Compose rendering cannot prove runtime isolation.
- Ownership acknowledgement is a user assertion; SiteSentinel does not independently prove rights to monitor a domain. Operators must accept only owned or explicitly authorized websites.
- A signed screenshot URL is a bearer credential until it expires. Anyone who receives it can access that object during the short TTL.

## Reference material

- [OWASP ASVS 5.0.0](https://asvs.owasp.org/)
- [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP CSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [Docker seccomp documentation](https://docs.docker.com/engine/security/seccomp/)
- [Docker Compose container configuration](https://docs.docker.com/reference/compose-file/services/)

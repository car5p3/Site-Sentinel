# OWASP application security checklist

This is a defensive implementation checklist informed by OWASP ASVS 5.0.0. A checked item points to repository evidence, not a formal ASVS verification result. Items that require operator or independent testing remain open.

## Identity and sessions

- [x] Passwords are Argon2id-hashed with per-password salts and bounded input policy: `apps/api/src/auth/auth.security.ts`.
- [x] Login, recovery and email verification are rate limited; reset tokens are random, hashed, expiring and single use.
- [x] Session tokens are opaque; only HMAC digests are stored; absolute and idle expiration are enforced server-side.
- [x] Production cookie uses `__Host-`, Secure, HttpOnly, SameSite=Lax, root path and an expiry.
- [x] Logout, all-device logout, reset, email change, revocation and suspension invalidate sessions.
- [x] Unsafe cookie-authenticated requests require an exact trusted Origin; CORS does not use wildcard credentials.
- [ ] Verify production proxy/TLS behavior and cookie flags in a deployed browser.
- [ ] No refresh token flow exists; if one is added, require one-time rotation and reuse detection.

## Authorization and data exposure

- [x] Website, page, screenshot, baseline, comparison, incident, job, notification and settings operations scope IDs through workspace membership.
- [x] Mutations check workspace roles; administrator routes independently enforce backend role checks.
- [x] Screenshot download URLs are issued only after an ownership-scoped lookup and expire within five minutes.
- [x] Internal capture/worker routes require service authentication and validate referenced records.
- [x] Cross-user API regression tests cover website/page history, jobs, screenshots, baselines, comparisons, incidents, notifications and sessions.
- [ ] Re-run cross-tenant regression review whenever a new endpoint or relation is added.

## Input, output and browser security

- [x] Global Nest validation transforms input, rejects unknown fields and validates DTO bounds.
- [x] Request bodies are limited to 100 KiB; raw internal screenshot upload has a separate 21 MiB cap.
- [x] Error messages for storage and provider failures are sanitized; credentials and full webhook URLs are masked.
- [x] API response headers include no-store, CSP, no-sniff, anti-framing, referrer, permissions and cross-origin resource policies; HSTS is production-only.
- [x] API Swagger is disabled in production.
- [ ] Review production web/frontend CSP and reverse-proxy headers as a separate deployment check.

## SSRF and outbound traffic

- [x] HTTP(S)-only URL policy rejects userinfo, nonstandard ports, private/reserved/metadata destinations and mixed public/private DNS answers.
- [x] All Node HTTP(S) sockets use DNS answers pinned after validation; redirects are revalidated and constrained to authorized scope.
- [x] Browser page/subresource requests are scoped and routed through a credentialed egress proxy; WebSockets and automatic redirects are blocked.
- [x] RDAP is discovered via IANA and pinned; WHOIS targets are from a fixed allowlist; user-specified WHOIS servers are not supported.
- [x] TLS diagnostic handshake is isolated and sends no application payload; normal verification remains enabled.
- [x] Webhooks do not follow redirects; SMTP is limited to allowed ports and public pinned hosts.
- [ ] Apply and inspect host-level IPv4/IPv6 egress rules that block private, loopback, link-local, metadata and Docker service ranges for API, worker and proxy paths.
- [ ] Run authorized SSRF/bypass checks only against SiteSentinel's own deployed infrastructure; do not test monitored websites.

## Containers and infrastructure

- [x] Browser runs as UID 1000 after firewall setup; Chromium sandbox defaults on.
- [x] Browser rootfs is read-only; tmpfs, cap-drop, no-new-privileges, explicit seccomp and CPU/memory/PID limits are configured.
- [x] Egress proxy runs as UID 1000, read-only, cap-drop all, no-new-privileges and resource bounded.
- [x] Browser is on a separate network and cannot make new direct outbound connections except to the proxy.
- [x] No application container uses privileged mode or mounts the Docker socket; production Compose publishes no DB/Redis/object-store ports.
- [ ] Verify Docker daemon, Linux kernel, active seccomp profile, host firewall and runtime capabilities on the deployment VPS.
- [ ] Verify API/worker listeners and reverse proxy access because API, worker and web services are not currently defined in production Compose.

## Data and resource protection

- [x] Screenshot objects are privately addressed through managed keys; signed links expire; baselines are protected from normal retention deletion.
- [x] Website/page/schedule/storage limits are enforced; capture concurrency and per-site leases are configurable.
- [x] API and manual check request limits use Redis counters; minimum monitoring interval and image/time/response bounds are configurable.
- [x] Notification secrets use authenticated encryption and notification channels support cooldowns.
- [ ] Verify backup encryption, retention, restore and key availability with the operator.
- [ ] Load-test quotas/concurrency on a representative 4 vCPU/8 GiB host before production.

## Logging and incident response

- [x] Auth, administrative, notification, baseline and monitoring actions have audit records; request payloads and channel secrets are not stored in audit details.
- [x] Monitoring failures use sanitized classifications and bounded summaries.
- [ ] Define log retention, alert ownership and breach-notification decisions for the operator's jurisdiction.
- [ ] Perform an incident-response tabletop and test credential rotation/restore.

## Dependencies and verification

- [x] Reproducible dependency installation and automated unit/integration suites are part of repository CI.
- [x] `npm audit` was run and the result is recorded in the progress report.
- [ ] High-severity advisories remain in Prisma's pinned CLI dependency tree; resolve through an upstream patch or a separately reviewed ORM migration, not by an unreviewed downgrade.
- [ ] Commission independent security review before exposing the production service to the internet.

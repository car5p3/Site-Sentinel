# SiteSentinel threat model

## Scope

This model covers the self-hosted application and its monitoring workers. It considers malicious users of SiteSentinel, compromised monitored pages, hostile network responses, compromised notification providers, accidental operator mistakes and dependency/container compromise. It does not authorize or describe testing against monitored customer websites.

## Assets

| Asset | Security goal |
| --- | --- |
| Session tokens, password hashes and reset/email tokens | Prevent account takeover and avoid credential disclosure |
| Website ownership and monitoring settings | Prevent cross-workspace reads/writes and unauthorized checks |
| Screenshots, baselines and comparison images | Preserve confidentiality, authorization and retention decisions |
| Notification credentials and payloads | Prevent secret disclosure, misuse and duplicate delivery |
| Database, Redis, object storage and queue state | Protect integrity, availability and private data |
| Monitoring outcomes and incidents | Preserve accurate and attributable records |
| Host, Docker daemon and network | Prevent container escape and access to private infrastructure |

## Actors and entry points

- Anonymous internet clients can reach the public web/reverse proxy and API routes that are explicitly public.
- Signed-in users can submit website URLs, page URLs, screenshot options, keywords, webhook/SMTP settings and monitoring actions.
- Workspace members can attempt direct-object-reference attacks against IDs belonging to other workspaces.
- Monitored websites can return hostile redirects, oversized responses, hostile HTML/JavaScript and high request fan-out.
- Workers can receive duplicated, delayed or malformed queue data.
- Administrators control accounts, limits, queues, storage cleanup and audit review.
- Deployment operators control host firewall, proxy trust, TLS, backups, credentials and Docker configuration.

## Threats and controls

| Threat | Main controls | Residual concern |
| --- | --- | --- |
| Credential guessing, enumeration or reset-token replay | Argon2id, uniform login error, HMAC token storage, expiring single-use tokens, Redis rate limits and session revocation | External SMTP delivery and host-level rate limits need live verification |
| CSRF or cross-origin credentialed reads | Exact origin check on unsafe methods, exact-origin CORS and SameSite cookie | Reverse proxy must preserve/overwrite headers correctly; no automated browser security scan was run |
| Cross-tenant IDOR | Workspace membership-scoped queries, role checks, `404` for inaccessible objects, signed internal-worker requests | Regression suite covers representative website/screenshot/baseline/comparison/job/incident/channel/session paths; future endpoints need same checks |
| SSRF and DNS rebinding | Public-only IP validation, special-range checks, pinned resolved addresses, redirect validation, protocol/port restrictions | API/worker/proxy host firewall rules must also block private and metadata routes |
| Browser compromise or page resource abuse | Dedicated browser network, proxy-only iptables egress, Chromium sandbox, seccomp, dropped capabilities, user 1000, read-only rootfs, tempfs, CPU/memory/PID/request/time/byte/dimension bounds | Linux runtime behavior and kernel/seccomp configuration were not inspected on production hardware |
| Internal metadata or service access | Browser cannot reach backend network; proxy rejects special/private IPs; controlled worker URLs; production infra ports unpublished | Host network/firewall and cloud/host metadata settings require operator verification |
| Screenshot disclosure | Private object store network, ownership checks, managed key validation, short signed URL, no public screenshot links in notification messages | Signed URLs are bearer tokens while valid; check actual S3-compatible bucket policy and browser/cache behavior |
| Webhook credential leakage or misuse | Authenticated encryption, secret masking, URL pinning, no redirects, provider host allowlist, no secret logging | Key backup/rotation is operator responsibility; user-controlled public webhooks can still send data to an allowed public host |
| Database/queue/resource exhaustion | Body/parser limits, global request limit, manual-check limit, per-user quotas, per-site concurrency, bounded queue retries/timeouts, container limits | Limits need load tuning on the target VPS; Redis throttling fails closed |
| Duplicate or stale monitoring events | DB idempotency and dedupe keys, transactional outbox, ownership/config checks, schedule reconciliation | Worker restart/Redis failure tests cover controlled local services, not production failover |
| Malicious dependency or known vulnerability | lockfile, `npm ci`, npm audit, CI tests and isolated browser container | Phase 18 audit found high Prisma CLI transitive advisories; no compatible non-breaking upstream fix was identified |
| Final administrator lockout | Transaction/advisory lock protects the last active administrator from destructive role/account changes | Operator recovery procedure and database backup access still require protection |

## Trust boundaries

1. **Public client to web/API:** TLS, strict configured origin, sessions, DTO validation and request limits.
2. **API to PostgreSQL/Redis/storage:** private service endpoints and credentials; workspace-scoped database access.
3. **Worker to browser service:** internal token and loopback-only browser host binding in the current production overlay.
4. **Browser to egress proxy:** per-capture proxy session credentials and an OS firewall that allows only proxy connections.
5. **Egress proxy to external destinations:** public-address validation and pinned sockets; host firewall is an additional required layer.
6. **Worker to providers/registries:** public destination validation, fixed protocol/port controls, timeouts, response bounds and fixed WHOIS hosts.

## Security assumptions

- Production secrets are unique and held outside source control, CI logs and container images.
- `WEB_ORIGIN` is the canonical HTTPS application origin. `API_TRUST_PROXY_HOPS` counts only trusted proxies that remove client-supplied forwarding headers.
- Production API access is restricted to the intended reverse proxy; backend infrastructure is not publicly published.
- Website owners have granted monitoring authorization before enabling monitoring.
- Backups are encrypted, access controlled and periodically restore-tested.

## Out of scope

No scan, probe, exploit attempt or live validation was sent to monitored customer websites. No production host, database, external provider, or public service was modified during this review.

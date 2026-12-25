# Production security checklist

Complete and record each item before public launch.

## Configuration and identity

- [ ] Use a unique production Compose project/database/Redis/S3 bucket and credentials.
- [ ] Replace every placeholder and development secret in `.env.production`; verify file permissions and backups.
- [ ] Configure HTTPS for the canonical application origin and set `WEB_ORIGIN` exactly.
- [ ] Set `API_TRUST_PROXY_HOPS` to the actual trusted proxy chain; ensure that proxy strips inbound forwarded headers.
- [ ] Keep direct API port access private; expose only the intended web/reverse-proxy ports.
- [ ] Confirm production API does not serve `/api/docs` and session cookies are `__Host-`, Secure, HttpOnly, SameSite=Lax.
- [ ] Check login, password recovery and email-change limits through the production ingress.
- [ ] Create a break-glass administrator procedure that does not remove the final administrator.

## Network and container runtime

- [ ] Apply host egress rules for API, worker and egress proxy that reject loopback, private, link-local, metadata and backend service destinations while permitting explicitly required external services.
- [ ] Verify IPv4 and IPv6 firewall rules, DNS policy and Docker bridge routes from the deployed containers/processes.
- [ ] Verify the browser container starts with the intended seccomp profile, no-new-privileges, only the declared capabilities, read-only rootfs, UID 1000 Chromium process and active outbound deny rules.
- [ ] Verify browser has no Docker socket or S3/database/Redis credentials.
- [ ] Verify proxy and browser are the only capture-network services; confirm private backend network is not attached to either.
- [ ] Confirm Compose publishes no PostgreSQL, Redis or object-store port in production. Browser control should remain host-loopback only.
- [ ] Inspect effective Compose output and live container resource limits; do not run privileged containers.

## Application and data

- [ ] Confirm the S3-compatible bucket is private and has no public-read ACL/policy. Validate signed URLs expire at the configured limit.
- [ ] Configure website/page/schedule/storage limits, minimum interval, capture concurrency, API/manual limits and notification cooldown for the host's capacity.
- [ ] Verify monitoring authorization process; register only owned websites or websites covered by written authorization.
- [ ] Confirm audit, monitoring, notification and authentication logs do not contain cookies, passwords, webhook URLs, channel secrets or full request bodies.
- [ ] Set retention values and verify baseline files remain protected. Encrypt and restore-test database/object-store backups.
- [ ] Configure operational alerts for failed jobs, queue backlog, storage quota, Redis/API health and worker heartbeat.

## Verification

- [ ] Run `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run build`, `npm audit`, Prisma validation and all Compose config checks for the release commit.
- [ ] Review npm audit advisories and record accepted/remediated findings. Do not downgrade Prisma without validating schema/client/migration compatibility.
- [ ] Independently assess the deployed SiteSentinel service (not monitored websites) for authentication, authorization, SSRF, API and container boundary behavior.
- [ ] Verify real SMTP/webhook delivery only after explicit operator approval and with controlled test channels.
- [ ] Conduct a backup restore and incident-response tabletop.

## Go/no-go

Do not expose the application while the deployment firewall, proxy trust, credential handling, private storage and backup recovery items are unresolved. Record the owner and target date for each accepted risk.

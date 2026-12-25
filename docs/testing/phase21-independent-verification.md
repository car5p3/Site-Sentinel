# Phase 21 Independent Verification

Date: 2026-12-25

Scope: independently review and verify the Phase 21 VPS deployment and CI/CD work. No live VPS was contacted and no production deployment was attempted.

## Requirement-by-requirement results

| Original requirement | Result | Actual evidence |
| --- | --- | --- |
| Production images for web, API, workers, browser, migration; pinned bases, multi-stage builds, non-root runtime, health and graceful shutdown | Verified locally | The root [Dockerfile](../../Dockerfile) has separate web/API/worker/migration targets based on a version and digest pinned Node image. [apps/browser/Dockerfile](../../apps/browser/Dockerfile) pins Playwright by version and digest and builds browser and proxy targets. [deploy/caddy/Dockerfile](../../deploy/caddy/Dockerfile) pins Caddy by version and digest. `docker compose ... build web api worker browser egress-proxy caddy migrate backup` completed successfully. Runtime Node apps use the `node` user. In the running review stack, the browser service Node and Chromium processes were UID 1000; the root entrypoint/init remains only to install its firewall and launch the process as that user. Caddy ran UID/GID 1000. Health checks passed for all long-running services. |
| Production Compose services, persistent data, service limits, health/restart/log policy, isolated networks, only proxy public | Verified in config and an isolated local start | The production service set rendered as PostgreSQL, Redis, object store, migration, storage init, API, web, egress proxy, browser, worker and Caddy; the backup tool is an opt-in profile. The fresh `sitesentinel-phase21-review` project started: all long-running services became healthy and migration/storage-init exited 0. `docker compose ps` showed host ports on Caddy only. All mappings in this review used loopback. Backend, application, capture-egress and storage-proxy networks rendered internal; the explicitly named capture-outbound network supplies controlled outbound access. The project had named PostgreSQL, Redis, object storage and Caddy data/config volumes. Compose resource limits total 3.83 CPU / 6.13 GiB without the optional backup profile and 3.98 CPU / 6.38 GiB with it. |
| Caddy routing and private screenshot access | Partially verified | Caddy config validation passed as UID 1000. `https://localhost:18444/api/v1/health/ready` returned 200 and reported database, Redis and storage healthy; `/` returned 307 to the login flow; an unsigned request with the storage hostname returned 404. The configured signed-request route requires GET plus `X-Amz-Signature`. A valid signed screenshot request was not exercised because the isolated stack had no screenshot fixture. |
| Environment template and secret management | Verified statically | `.env.production.example` contains no non-placeholder sensitive values. The template and [secrets guide](../secrets-management.md) document generation and storage. No production credentials were used. The isolated review stack used its own mode-0600 temporary environment file and fake local-only values. |
| Installation, build, start, migration, admin, health/log, update, rollback, backup and restore scripts | Present and syntax-checked; operational rollback/restore not exercised | The scripts are under [`scripts/production`](../../scripts/production). `bash -n scripts/production/*.sh` and Node syntax checks for the JavaScript backup/restore/storage scripts passed. Compose start, migration, storage initialization and HTTP health were exercised directly. The install, initial-admin, update-failure rollback, manual rollback, backup and restore flows were not run: they require host state, configured credentials or tools and could mutate deployment data. Their behavior was reviewed in source and docs. |
| Encrypted database/object/config backups, retention and off-host option | Partially verified | Source and [VPS guide](../deployment-vps-ubuntu.md) describe age encryption for PostgreSQL, objects and configuration, checksums, marked-directory retention and optional Restic. Restore code refuses active/non-empty targets. `age` and `restic` are unavailable in this environment, so no Phase 21 production-format backup or restore rehearsal was possible. Phase 20's test-only rehearsal is not evidence for these production scripts. |
| CI checks and manually approved deployment workflow | Verified statically and locally; hosted approval not verified | Both workflow files parsed as YAML. The CI workflow includes npm install, lint, typecheck, integration/unit tests, Prisma validation, production build, Compose validation and production image builds including Caddy. All corresponding available local checks passed. The deploy workflow is `workflow_dispatch` only, restricted to `main`, and uses a protected `production` GitHub Environment and pinned known-host input. It was not dispatched; GitHub Environment reviewers/secrets cannot be confirmed from this checkout. `actionlint` was unavailable. |
| Ubuntu deployment guide | Present and reviewed; no VPS verification | [deployment-vps-ubuntu.md](../deployment-vps-ubuntu.md) covers SSH/user setup, Docker, firewall/DNS, secrets, migrations, HTTPS, backup/restore, updates, rollback, resources and monitoring. It now documents Caddy's UID 1000, capability and writable volume requirements. Actual Ubuntu kernel/seccomp, host firewall, IPv6 and ACME issuance remain untested. |
| Production-like local validation and service integration | Verified locally with limits | A fresh isolated production Compose project started with all long-lived services healthy. API readiness reported all dependencies healthy, the web login redirect worked, Caddy denied unsigned storage access, Caddy config and mounted state permissions validated, and only Caddy published ports. The review project was stopped using `compose stop`; its five named volumes and six networks remain present. Existing `sitesentinel-test` PostgreSQL/Redis/object-store services remained running. No data volume was removed. |

## Database, application integration and regressions

Phase 21 made no Prisma schema, migration or API changes. `npx prisma validate --config packages/database/prisma.config.ts` passed. `npm run test:integration` confirmed 19 migrations and no pending migrations in the guarded `sitesentinel_test` database, then passed 48 tests (storage 1, database 2, API 45). This included existing authentication, ownership and administrator regression coverage. No database reset command was run.

No frontend or product behavior was changed by Phase 21. The application route returned its expected sign-in redirect through Caddy. The workspace suite passed all 289 unit/component/browser tests (API 89, browser 14, web 54, worker 78, monitoring 36, storage 9, visual comparison 9), and the production Next.js build completed. Browser tests exercised controlled local fixtures rather than a complete authenticated UI-to-worker workflow against the production-like stack. No real notification was sent.

## Defects found and fixed

1. The upstream Caddy image ran as root. Added a digest-pinned [Caddy Dockerfile](../../deploy/caddy/Dockerfile), created its state paths for UID/GID 1000, set that as the image user, and allowed only `NET_BIND_SERVICE`. A fresh local container validated its config and wrote to `/data` and `/config` as UID 1000.
2. The optional backup profile's original 0.20 CPU cap raised the all-profile sum to 4.03 CPUs. Reduced it to 0.15 CPU; rendered Compose now totals 3.98 CPUs and 6.38 GiB with the tools profile, within the 4 vCPU / 8 GB target. The non-profile total remains 3.83 CPUs and 6.13 GiB.

The earlier Phase 21 fixes for Compose tmpfs parsing, browser workspace dependencies/runtime dependencies and Redis health-check startup ordering remain in place. No unrelated worktree changes were reverted.

## Checks run

- `npm ci --cache /tmp/sitesentinel-phase21-independent-npm-cache`: passed; installed 1,249 packages. npm reported 27 audit findings (19 moderate, 8 high) and blocked five lifecycle scripts outside the allowlist. No audit fix or script approval was applied.
- `npm run lint`: passed with the non-fatal existing `jsx-ast-utils` TSNonNullExpression diagnostic.
- `npm run typecheck`: passed.
- `npm test`: passed 289 tests across seven workspaces, including 14 Playwright browser tests against local fixtures.
- `npm run test:integration`: passed 48 tests. The existing non-fatal `pg` concurrent-query deprecation warning appeared.
- `npm run build`: passed, including optimized Next.js production output.
- `npx prisma validate --config packages/database/prisma.config.ts`: passed.
- Development/capture, test and production/capture Compose `config --quiet` checks passed. Production config with the `tools` profile also passed and was used for the resource-ceiling calculation.
- Full production Docker build passed for `web`, `api`, `worker`, `browser`, `egress-proxy`, `caddy`, `migrate` and `backup`.
- Caddy runtime validation, shell and JavaScript syntax checks, workflow YAML parse and `git diff --check` passed. `actionlint` was unavailable.

## Not tested

- Public DNS, HTTPS certificate issuance/renewal, provider firewall and IPv6 behavior.
- An actual Ubuntu host/kernel with the configured seccomp and Docker policies.
- A valid signed screenshot request against a seeded private object and production bucket policy.
- Live SMTP, external delivery, or the GitHub protected-environment approval path.
- The production age-encrypted backup/restore scripts and off-server Restic; `age` and `restic` are absent locally.
- Failure injection during a live update, rollback behavior, sustained 4 vCPU / 8 GB capacity or a real-VPS restore rehearsal.

No live deployment was performed. The isolated review containers were stopped, not removed; their named volumes and networks were preserved. Existing application/test services and unrelated worktree changes were left in place.

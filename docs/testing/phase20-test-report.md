# Phase 20 Test Report

Date: 2026-12-24

## Result

The automated suite passes on the isolated local test stack. The 80% core statement-coverage goal is **not met** (64.69%). Full browser-driven workflows that span the UI, API, queues, and monitoring workers are also not complete. See the [acceptance checklist](./phase20-acceptance-checklist.md) before treating this phase as a production-readiness sign-off.

No customer website was contacted. Demonstration captures and uptime checks used two temporary loopback-only HTTP servers. API integration tests used `sitesentinel_test`, a database whose name is guarded by the test tooling. Existing test Postgres, Redis, and object-storage containers were healthy and remained running.

## Automated checks

| Check | Result | Evidence |
| --- | --- | --- |
| Reproducible dependency install | Passed | `npm ci --cache /tmp/sitesentinel-phase20-npm-cache` installed 1,249 packages. npm blocked five install scripts outside its existing allowlist; the test and build commands still passed. |
| Unit and browser suite | Passed | `npm test`: API 89, browser Playwright 14, web 54, worker 78, monitoring 36, storage 9, visual comparison 9; **289 tests** total. |
| API, database, and storage integration | Passed | `npm run test:integration`: storage 1, database 2, API 45; **48 tests** total. The guarded test database had 19 migrations and no pending migrations. |
| Lint | Passed | `npm run lint`. ESLint emitted the existing non-fatal `jsx-ast-utils` TSNonNullExpression diagnostic while linting the web app. |
| Type checking | Passed | `npm run typecheck` across workspaces. |
| Production build | Passed | `npm run build`, including the Next.js production build and Nest API/worker builds. |
| Core coverage | Collected; target missed | `npm run coverage:core`; 3,600 statements, 2,329 covered (64.69%). The workspace metrics and every uncovered branch location are in [phase20-coverage-detail.json](./phase20-coverage-detail.json). |
| Compose and local services | Passed | `docker compose --env-file .env.test -f compose.test.yaml config -q`; Postgres, Redis, and SeaweedFS reported healthy. No volumes or containers were removed. |
| Dependency audit | Findings remain | `npm audit --json`: 20 moderate and 8 high, no critical. `npm audit --omit=dev --json`: 4 high, no moderate or critical, in the Prisma dependency chain. `npm ls prisma @prisma/config effect mysql2 --all --omit=dev` exits 1 because installed `effect@3.20.0` does not satisfy the `@hookform/resolvers` `effect@^4.0.0` peer range. npm's only suggested Prisma fix is a major downgrade from Prisma 7 to Prisma 6, which was not applied. |

## Requirement evidence

| Area | Evidence | Remaining limit |
| --- | --- | --- |
| Authentication and authorization | Existing auth/authorization unit tests plus API integration cover registration, login, session changes, admin restrictions, ownership checks, screenshot authorization, and role restrictions. | Browser tests verify signed-out redirects and registration form rendering; they do not drive registration/login through the complete UI and live API. |
| URL validation and browser capture | Browser Playwright tests exercise deterministic desktop/tablet/mobile/full-page captures, invalid destinations, redirects, resource limits, subresource scope, and cleanup. The new fixture suite runs the actual Playwright capture engine against exact loopback origins. | Fixture-origin access is injected into the test engine only. The production network validator remains unchanged. |
| Visual comparison and baselines | Labeled screenshots are compared at four thresholds; a Supertest API regression covers first approval, replacement, rejection, ownership denial, history, and rollback. | The full UI → capture worker → comparison worker → review UI workflow is not driven as one Playwright E2E scenario. |
| Uptime and failure/recovery | Local HTTP fixtures exercise success, a missing keyword, HTTP 503, and recovery. Existing worker unit tests cover consecutive failures, retries, maintenance, duplicate deliveries, and outage transitions. | Failure/recovery transitions are not driven end-to-end through a scheduled worker against the live API. |
| Domain, TLS, incidents, notifications, scheduling, retention | Existing Jest service/processor suites and API integration suites cover parsers, certificate states, incident dedupe/actions, notification preferences, schedules, cleanup, and retry behavior. | No production RDAP/WHOIS, certificate host, SMTP account, or external webhook was contacted. Redis restart and prolonged worker restart behavior were not fault-injected. |
| Private screenshot access | API and storage integration tests check ownership-scoped access and private storage behavior; added storage unit tests exercise signed URL bounds, object-key validation, errors, PNG limits, and object existence. | A full E2E viewer fetch against a production-like private bucket was not run. |
| Backup and restore | `npm run backup:rehearsal:test` restored a synthetic connected user, website, screenshot, active baseline, monitoring job, and incident into a new `_restore_test` database and checked each relation. A separate synthetic 48-byte object was backed up and checksum-restored to an empty test bucket. | This verifies local test services, not a production backup, object-store policy, off-host copy, or disaster-recovery RPO/RTO. |

## Playwright and fixtures

[`apps/browser/tests/fixtures/demo-sites.ts`](../../apps/browser/tests/fixtures/demo-sites.ts) starts two separate in-process HTTP servers. They provide normal layout, button removal, text-color change, shifted section, page-height change, dynamic banner, ignored timestamp, missing keyword, temporary outage, and recovery scenarios. The test controls the fixture scenario directly and closes both servers after each suite. It does not add an allowlist exception to production safeguards.

[`apps/browser/tests/demo-site-evaluation.spec.ts`](../../apps/browser/tests/demo-site-evaluation.spec.ts) captures the labeled pages with the Chromium capture engine, measures Pixelmatch comparison outcomes, checks keyword and uptime outcomes, and samples the Chromium process tree RSS. Existing browser tests also cover proxy egress, protected routes, registration form rendering, and capture configuration.

## Backup and restore artifacts

The test rehearsal left its restore databases in place so no database was dropped or overwritten. The two successful restores are `sitesentinel_p20_5ce3a654162c_restore_test` and `sitesentinel_p20_0e5fbcc64a18_restore_test`; each contains one synthetic record for users, websites, screenshots, baselines, monitoring jobs, and incidents. An earlier restore attempt created an empty isolated database named `sitesentinel_phase20_restore_test` before the restore stream argument was corrected; it was not overwritten or dropped. The source fixture rows were removed by their generated IDs after verification. Local dump files are under the task's temporary directory, outside the repository.

The object rehearsal used a generated key under `phase20-backup-rehearsal/`. It verified the SHA-256 and restored bytes, then removed only that generated source object and the generated destination test bucket/object.

## Checks not completed

- 80% aggregate unit statement coverage; current aggregate is 64.69%, with 1,465 uncovered branch locations across the selected core-service set.
- Full Playwright workflows for registration/login, website creation/configuration, capture, baseline approval, visual review/rollback, uptime incident/recovery, and notification preference changes across the actual API and workers.
- VPS/Linux capacity and sustained-load evaluation at the 4 vCPU / 8 GB target; queue restarts, worker restarts, stalled jobs, and long-running memory growth under load.
- Real production S3 backup/restore, deployed network egress/firewall checks, and any live external notification or registry integration.
- Remediation or a compatible upstream fix for the 4 high production dependency findings.
- Resolution or explicit removal/replacement of the `effect` peer mismatch reported by `npm ls`; no effect-based resolver path was exercised by the passing tests.

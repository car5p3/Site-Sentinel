# Phase 20 Acceptance Checklist

Status recorded 2026-12-24. A checked item means the local evidence listed below exists; it does not imply production deployment readiness.

## Completed locally

- [x] Read repository instructions and inspect existing API, worker, browser, storage, monitoring, and visual-comparison tests.
- [x] Add two isolated, scenario-configurable loopback demonstration sites.
- [x] Capture and compare labeled visual changes and masked dynamic content with the real Chromium capture and comparison code.
- [x] Record confusion-matrix values across 0%, 0.5%, 2%, and 5% thresholds.
- [x] Add worker cleanup/idempotency/failure tests, outbound URL/signature tests, storage behavior tests, and baseline API transition/ownership integration coverage.
- [x] Run reproducible `npm ci`, full unit/browser tests, full available integration suites, lint, typecheck, and production build.
- [x] Measure a controlled local API readiness workload, database query, BullMQ throughput, capture/comparison time, and Chromium process-tree RSS.
- [x] Run database and object-storage backup/restore rehearsals against isolated local test services.
- [x] Create the test, coverage, performance, visual-accuracy, and acceptance reports; preserve full uncovered branch locations in JSON.
- [x] Validate test Docker Compose configuration and confirm local test services are healthy.

## Still required before production acceptance

- [ ] Raise selected core-service statement coverage from 64.69% to at least 80%; current branch coverage is 53.61%.
- [ ] Add full Playwright flows spanning the real API and workers: sign-up/login, create/configure website and viewports, capture, approve, detect/review/rollback change, uptime outage/recovery, incident view, and notification preference update.
- [ ] Run tests against a representative populated test database and benchmark dashboard/analytics SQL and indexes.
- [ ] Run sustained capture/worker/queue tests, duplicate and stalled job recovery, Redis restart, worker restart, and memory-growth checks.
- [ ] Profile the Linux VPS target (4 vCPU / 8 GB) under realistic concurrency and document the measured capacity ceiling.
- [ ] Verify off-host production database/object backups and rehearse restore without touching the source environment; define and measure RPO/RTO.
- [ ] Resolve the four high findings reported by `npm audit --omit=dev`; the current npm proposal downgrades Prisma 7 to Prisma 6 and was not applied.
- [ ] Resolve the invalid `effect@3.20.0` / `@hookform/resolvers` `effect@^4.0.0` dependency-tree mismatch reported by `npm ls`.
- [ ] Verify production host egress/firewall behavior, real private-bucket policy, and live provider integrations using explicit production credentials and authorization.

No real monitored website, customer database, production object bucket, production notification provider, live VPS, persistent Docker volume, or existing application record was used for this phase's tests.

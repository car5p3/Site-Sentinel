# Phase 20 Performance Report

Date: 2026-12-24. Measurements came from one local macOS run using loopback fixtures and the existing isolated Docker test services. They are smoke measurements, not a 4 vCPU / 8 GB production capacity result.

## API and database

`npm run perf:api:test` started the built Nest API on a temporary loopback port and measured `GET /api/v1/health/ready`. That endpoint checks PostgreSQL, Redis, and private object storage.

| Workload | Requests/queries | Concurrency | Mean latency | p50 | p95 | Wall time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| API readiness, sequential | 50 | 1 | 5.78 ms | 5.42 ms | 7.20 ms | 289.52 ms |
| API readiness, concurrent | 100 | 10 | 13.87 ms | 12.20 ms | 32.11 ms | 181.95 ms |
| PostgreSQL count on `monitoring_jobs` | 100 | 1 | 0.90 ms | 0.76 ms | 1.26 ms | 90.25 ms summed query time |

API process RSS was 270,888,960 bytes before and 289,460,224 bytes after the 150 readiness requests, a measured delta of 18,571,264 bytes. The database test had zero `monitoring_jobs` rows during this benchmark. These values do not measure the dashboard aggregation queries against representative production data.

## Queue and browser

| Measurement | Result | Workload and interpretation |
| --- | ---: | --- |
| BullMQ throughput | 1,589.32 jobs/second | 200 unique local Redis jobs, worker concurrency 10, 1 ms synthetic task delay. Queue keys were removed by the test script after completion. |
| Queue-process RSS delta | +4,927,488 bytes | Process RSS moved from 73,224,192 to 78,151,680 bytes during that run. This is not an isolated worker container or Chromium measurement. |
| Chromium process-tree peak RSS | 114,757,632 bytes | Sampled after the baseline plus seven labeled captures in the Playwright evaluation test. This is one short run, not a leak or sustained-concurrency test. |
| Average screenshot capture | 481.88 ms | Eight captures (one baseline and seven labeled scenarios), including the browser run under the full Playwright suite's four-worker setting. |
| Average image comparison | 69.43 ms | Seven labeled image comparisons, including size-mismatch cases. |

## Backup and storage

The database rehearsal wrote a custom-format dump and restored a connected synthetic test fixture to a newly created `_restore_test` database. It verified one user, website, screenshot, active baseline, completed monitoring job, and open incident, with their foreign-key relationships intact. The database restore rehearsal time is the actual one-run script sequence, but was not included in the timing samples above because it measures backup I/O on this test fixture only.

The object-store rehearsal copied one synthetic 48-byte object, verified SHA-256 and restored bytes, then removed only its generated source object and destination test bucket/object. This does not measure actual screenshot storage, a production bucket, retention throughput, or quota behavior at scale.

## Limits and follow-up

- API traffic was a short 150-request readiness smoke test, not authenticated dashboard traffic or a load test.
- Database timing was a count query over an empty test table; no representative high-row-count query plan was benchmarked.
- Queue tasks used a 1 ms no-op delay. This does not predict Playwright, TLS, RDAP, storage, or notification worker throughput.
- No Redis/worker restart, stalled-job, failed-job queue recovery, or sustained-memory experiment was run against live services. Existing unit tests cover retry and idempotency behavior.
- The Chromium figure is a sampled process-tree RSS observation on the development host. Linux container memory limits and simultaneous browser captures still need measurement on the target VPS.
- No customer domain or public website was loaded for performance testing.

# Testing methodology, actual evaluation and limitations

## Methodology

The repository has Jest unit/component tests, Supertest API/database/storage integration tests, and Playwright browser tests. Test infrastructure uses a separately named test database and Redis project, test-only environment credentials, local private object storage and controlled loopback website fixtures. The test guard refuses database names that do not end in a test marker. No test contacts a customer website or sends a real external notification.

The Phase 22 acceptance capture runs real Chromium against two independent fixture servers. It captures both sites at desktop 1366×768, tablet 768×1024 and mobile 390×844 and includes labeled normal/change/dynamic-content scenarios, uptime failure/recovery and missing keywords. Specific API and worker tests cover baseline lifecycle, three failures/recovery, domain/TLS parsing/reminders, incident dedupe and local notification provider behavior. This is a combined evidence set, not one full product E2E path.

## Actual visual accuracy results

The prior labeled Phase 20 evaluation used seven comparison cases and threshold 0.1 for Pixelmatch. Four cases were labeled changes (button removal, text color, shifted section, different page height); three were negative controls (normal layout, masked dynamic banner, ignored timestamp). Pixelmatch result `SIZE_MISMATCH` counts as a detected positive. At comparison alert threshold 0%, observed TP=4, FP=0, TN=3, FN=0, precision=100%, recall=100%, false-positive rate=0%. At 0.5%, 2% and 5%, TP=2, FP=0, TN=3, FN=2, precision=100%, recall=50%, false-positive rate=0%. The two small changes were under those nonzero alert thresholds. This tiny labeled set does not validate a production default.

Phase 20 timing measured average capture 481.88 ms across eight captures and average comparison 69.43 ms across seven comparisons. Peak sampled Chromium process-tree RSS was 114,757,632 bytes. These are one-run development-host measurements and not a production capacity benchmark.

The Phase 22 rerun on 2026-12-25 captured two loopback fixture sites at six viewport combinations. Its seven labeled visual cases again measured TP=4, FP=0, TN=3, FN=0 at 0%; at 0.5%, 2% and 5% it measured TP=2, FP=0, TN=3, FN=2. Average capture was 372.125 ms across the baseline plus seven cases; mean comparison was 55.57 ms and sampled peak Chromium process-tree RSS was 117,280,768 bytes. The two small pixel changes were below nonzero thresholds. The [final acceptance report](../testing/final-acceptance-report.md) records the command and dimensions. Do not mix this run with Phase 20's measurements; it remains a single small development-host sample.

## Coverage and functional status

The Phase 20 aggregate selected core set measured 64.69% statements, 53.61% branches, 62.75% functions and 69.62% lines. The required 80% statement coverage target was not reached. Workspace-level passing tests do not erase this result. Detailed uncovered branches are in [`phase20-coverage-detail.json`](../testing/phase20-coverage-detail.json).

The local demo verifies capture and comparison rendering behavior in fixtures, while API integration and processor tests verify lifecycle transitions separately. It does not simulate a public registry/provider or deploy. Performance figures for API, database and queue are short local smoke workloads; see [`phase20-performance-report.md`](../testing/phase20-performance-report.md) for workload and interpretation.

## Limitations and future work

Known verification gaps: full UI→API→worker→storage→baseline→incident→notification E2E; broader representative visual test data; 80% coverage; live provider credentials; VPS DNS/ACME/firewall/kernel validation; production-format age/Restic restore; sustained 4-vCPU/8-GB load and service-restart fault injection. Future recommendations are listed in [`future-improvements.md`](../future-improvements.md). No fabricated production metric or deployment evidence is included.

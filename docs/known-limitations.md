# Known limitations and verification gaps

This list reflects repository and local-check evidence through the Phase 22 final review. Passing local checks do not establish production readiness.

- **Unit coverage target not met.** The Phase 20 selected core set measured 64.69% statement and 53.61% branch coverage; the requested 80% statement target remains unmet. API services were 45.68% statements, worker processors/schedulers 80.59%, monitoring algorithms 75.80%, storage 99.14%, and visual comparison 91.66%. See [coverage details](testing/phase20-coverage-report.md).
- **No complete product-flow E2E.** Current tests separately exercise API integration, workers and the actual Playwright capture/comparison engine. They do not drive one signed-in user through UI → API → queues → private screenshot storage → baseline → incident → notification.
- **External services are not live-verified.** No real SMTP, Slack, Discord or generic webhook destination was contacted. RDAP/WHOIS lookups for external registries, external public TLS hosts, public DNS, mail delivery and channel delivery require authorized credentials and a deliberately controlled environment.
- **VPS hosting is not verified.** No live VPS deployment occurred. Public DNS, ACME issuance/renewal, provider firewall/IPv6, production kernel/seccomp compatibility, actual signed screenshot download, sustained load on 4 vCPU/8 GB, worker recovery under service restart and failure rollback remain operator/staging checks.
- **Production backup toolchain not rehearsed here.** The Phase 20 local test-only database and object restore rehearsal passed. The Phase 21 `age`-encrypted production-format backup and restore and optional Restic/off-server copy were not exercised because `age` and `restic` were not installed.
- **Dependency advisories remain.** The most recent `npm ci` reported 27 audit findings (19 moderate, 8 high). Do not apply broad automatic fixes without compatibility review; record exact current audit output with the Phase 22 verification run.
- **Evaluation scope is small.** Pixelmatch evaluation uses seven labeled local scenarios and a single development-host run. Its threshold metrics do not establish accuracy on representative sites. Performance checks are smoke workloads, not production load/capacity results.
- **Maintenance recurrence.** Configured maintenance windows are one-time UTC ranges with timezone-aware input; recurring maintenance rules are not supported.
- **Platform execution.** GitHub-hosted CI, its required-reviewer configuration and actual remote deployment approval were not run from this local checkout. `actionlint` is not available locally.

The system should not be described as production-ready until critical deployment/security checks, dependency review, live-provider verification, production backup restoration and broader acceptance testing are completed in an authorized staging environment.

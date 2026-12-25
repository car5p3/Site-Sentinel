# Phase 20 Coverage Report

Coverage was collected with `npm run coverage:core` on 2026-12-24. The command runs Jest with JSON and JSON-summary reporters, records uncovered branch locations, and writes the detailed result to [`phase20-coverage-detail.json`](./phase20-coverage-detail.json).

## Measured coverage

| Core workspace | Statements | Branches | Functions | Lines | Uncovered branches |
| --- | ---: | ---: | ---: | ---: | ---: |
| API services | 45.68% (757/1,657) | 31.53% (451/1,430) | 45.51% (137/301) | 48.84% (656/1,343) | 979 |
| Worker processors/schedulers | 80.59% (760/943) | 65.96% (628/952) | 86.29% (107/124) | 86.96% (654/752) | 324 |
| Monitoring algorithms | 75.80% (542/715) | 75.09% (416/554) | 71.03% (103/145) | 85.68% (467/545) | 138 |
| Private storage and PNG/key handling | 99.14% (116/117) | 90.99% (101/111) | 95.23% (20/21) | 98.94% (94/95) | 10 |
| Visual comparison | 91.66% (154/168) | 87.38% (97/111) | 92.30% (12/13) | 92.41% (134/145) | 14 |
| **Aggregate selected core set** | **64.69% (2,329/3,600)** | **53.61% (1,693/3,158)** | **62.75% (379/604)** | **69.62% (2,005/2,880)** | **1,465** |

The requested 80% core statement-coverage target is not achieved. The report scope includes the listed API/worker/monitoring/storage/visual-comparison production services; it is not restricted to only well-covered files. Playwright browser tests are reported separately and are not counted as Jest unit coverage. API Supertest integration tests are also separate from this Jest unit-coverage aggregate.

## Largest uncovered branch concentrations

| File | Uncovered branches |
| --- | ---: |
| `apps/api/src/websites/websites.service.ts` | 304 |
| `apps/api/src/notifications/notifications.service.ts` | 131 |
| `apps/api/src/certificates/certificates.service.ts` | 97 |
| `packages/monitoring/src/domain-registry.ts` | 79 |
| `apps/worker/src/visual-capture.processor.ts` | 78 |
| `apps/api/src/domain-expiration/domain-expiration.service.ts` | 73 |
| `apps/api/src/uptime/uptime.service.ts` | 66 |
| `apps/worker/src/domain-check.processor.ts` | 66 |
| `apps/api/src/storage/storage.service.ts` | 63 |
| `apps/api/src/auth/auth.service.ts` | 60 |

The JSON detail includes every zero-count branch location (file, line, branch type, and branch index). No branches are ignored or excluded in the report.

## Test additions associated with coverage

- API baseline integration: approval, replacement, rejection, history, rollback, and ownership denial.
- Worker retention/visual-comparison processor tests: success, idempotency, unique-key race, sanitized failures, invalid responses, and invalid schedule timestamps.
- Monitoring tests: URL/IP range validation, DNS pinning, request-scope/redirect checks, and internal request signature checks.
- Storage behavior tests: S3 upload/download/sign/delete/readiness outcomes, retry classification, PNG bounds and corruption, managed keys, quotas/limits, and client cleanup.

Coverage remains incomplete for many negative and alternate service paths. The next test pass should prioritize API website/auth/notification/domain/TLS branches and worker outage/cleanup failure paths, while preserving the current all-service reporting scope.

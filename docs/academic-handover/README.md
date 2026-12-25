# SiteSentinel academic project handover

## Project overview

SiteSentinel is a self-hosted web application for monitoring websites that an operator owns or is authorized to monitor. It combines responsive visual screenshots and reviewable baselines with HTTP uptime/keyword checks, domain registration expiry, TLS certificate monitoring, incidents, notifications, administration and operational history. It is built as an npm workspace monorepo and targets a single Linux VPS with Docker Compose and Caddy.

## Problem statement

Website operators need one place to observe visual changes and availability alongside domain and certificate expiry. Unreviewed screenshot changes can produce noise, uptime checks may repeatedly open duplicate alerts, and existing monitoring evidence can be fragmented. SiteSentinel addresses these needs with explicit authorization, per-page/per-viewport configuration, approval-controlled baselines, deduplicated incidents, private evidence and observable background jobs.

## Objectives

- Provide user/workspace authentication and role-protected administration.
- Monitor explicitly configured public pages with isolated, bounded capture and HTTP checks.
- Compare captures to compatible approved baselines and preserve version history.
- Track availability, keywords, registration expiry and TLS state without fabricating unknown results.
- Make incidents, notifications, queues, history, private storage and retention auditable.
- Package the application for self-hosted deployment and document recovery and limitations.

## Scope and evidence

Functional requirements and their current verification states are summarized in the [final acceptance report](../testing/final-acceptance-report.md) and [project progress log](../PROJECT_PROGRESS.md). The completed product scope is not equivalent to production certification: unit coverage is below the stated target, the entire UI-to-worker product flow is not one E2E test, live providers were not used, and a VPS deployment/restore was not performed here.

## Functional requirements

1. A user can register, sign in, recover access, manage sessions and preferences, and is assigned a server-enforced role.
2. Workspace members can manage authorized websites, explicitly entered pages, page monitoring settings and viewports.
3. Queued workers capture screenshots, compare compatible images, present differences and require explicit baseline approval/rejection/restore.
4. HTTP checks persist status/latency and keyword outcomes, track consecutive failures and recovery, and account for maintenance windows.
5. Domain expiry is sourced from RDAP, bounded WHOIS or manual verification; TLS checks record certificate state and history.
6. Incident records deduplicate active conditions, retain timelines, resolve on configured recovery and produce durable notification events.
7. SMTP and webhook channel settings are encrypted, access controlled, queued with retry/history, and never exposed as full secrets.
8. Schedules, job history, retention and administrator audit/management actions are persistent and permission checked.
9. Dashboard and detail pages use real API/database data and present loading/error/empty states.
10. Deployment and recovery scripts document Compose/Caddy operation, migrations, backup and rollback without destructive volume cleanup.

## Non-functional requirements

- Tenant ownership and administrator authorization are checked in API handlers, independent of frontend visibility.
- User-controlled outbound destinations are validated against unsafe protocols/addresses and bounded at connection time; browser capture has a separate egress path.
- Screenshot storage is private, short-lived signed access is ownership checked, and retention protects baseline references.
- Monitoring work is retried/idempotent, concurrency bounded, and operational outcomes are persisted.
- Services use responsive accessible interfaces, strict TypeScript, forward-only database migrations, environment-managed secrets and reproducible npm installs.
- The target is a single 4-vCPU/8-GB VPS, but the measured development-host workloads do not establish capacity for that target.

## Technology justification

| Technology | Role and reason |
| --- | --- |
| Next.js App Router, React, TypeScript, Tailwind and shadcn/ui | Server/client web application with shared type safety and reusable accessible UI. |
| NestJS | Structured REST API, validation, guards and service boundaries. |
| PostgreSQL and Prisma | Relational ownership, immutable monitoring history, unique constraints, transactions and forward migrations. |
| Redis and BullMQ | Persistent job queues, recurring schedules, bounded retries and worker concurrency. |
| Playwright with pinned Chromium | Isolated browser capture with viewport, page-height and readiness controls. |
| Pixelmatch | Pixel-level comparison, changed pixel percentage and overlay generation. |
| S3-compatible private object storage | Screenshot bytes separated from relational metadata and accessed through short-lived signed URLs. |
| Docker Compose and Caddy | Single-host service deployment, network separation, TLS reverse proxy and named persistent volumes. |

Further detail: [system design](system-design.md), [database ER diagram](../database-erd.md), [algorithms](../visual-comparison-algorithm.md) and [evaluation](evaluation.md).

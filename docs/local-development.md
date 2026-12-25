# Local development guide

## Services and ports

Start infrastructure with `npm run infra:up`. It uses Compose project-specific named volumes and exposes only development ports on loopback. PostgreSQL is at `127.0.0.1:5432`, Redis at `127.0.0.1:6379`, SeaweedFS S3 at `127.0.0.1:8333`, Mailpit SMTP at `127.0.0.1:1025`, and Mailpit UI at `127.0.0.1:8025`. The browser control service is loopback-bound on port 4080; the egress proxy has no host port.

Run the long-lived app processes in separate shells:

```sh
npm run dev:web
npm run dev:api
npm run dev:worker
```

The worker uses Redis queues and Prisma. Browser captures go through the isolated browser service and authenticated egress proxy. Only explicitly registered pages for websites owned by the operator or covered by written authorization may be monitored.

## Workspace map

- `apps/web`: Next.js App Router UI and server-side session boundary.
- `apps/api`: NestJS REST API, validation, authorization, persistence and internal worker routes.
- `apps/worker`: BullMQ schedules, monitoring processors, incidents, notifications and retention.
- `apps/browser`: isolated Playwright service and authenticated egress proxy.
- `packages/database`, `monitoring`, `storage`, `visual-comparison`, `shared-types`: shared schemas and service boundaries.

## Database workflow

After schema changes, add a forward-only Prisma migration. For local development use `npm run db:migrate:dev`; for production use the deployment migration service. Do not use `prisma db push`, reset commands or `docker compose down -v` on persistent data. Use `npm run db:seed` only for built-in viewport presets; it does not create demonstration users or fake monitoring results.

## Test workflow

- Unit/component/browser suite: `npm test`.
- Browser-only end-to-end/fixture suite: `npm run test:e2e`.
- Database, storage and API integration: start the isolated test stack, then run `npm run test:integration`.
- Repeatable two-site, multi-viewport demonstration: `npm run demo:acceptance`.
- Production-like local Compose validation: follow the commands in [VPS deployment](deployment-vps-ubuntu.md) using a unique `COMPOSE_ENV` and a separate local env file. Do not reuse production credentials or data.

The acceptance demo starts two loopback HTTP fixture sites inside the browser test process. Its test-only injected policy allows those exact fixture origins; application URL validation and production egress policy are unchanged. The demo captures desktop/tablet/mobile PNGs, compares labeled visual changes and masks, and checks a missing keyword, temporary 503 and recovery. Separate API/worker tests verify baseline transitions, the third consecutive failure, recovery, reminders and local notification outcomes. These suites are not one complete authenticated UI-to-worker end-to-end flow; see the [acceptance report](testing/final-acceptance-report.md).

## Logs and routine commands

```sh
npm run infra:logs
docker compose -f compose.yaml -f compose.dev.yaml -f compose.capture.yaml ps
npm run db:studio
```

Use `npm run infra:down` to stop only the development containers. It preserves named volumes. Avoid making changes directly in generated Prisma output or build directories.

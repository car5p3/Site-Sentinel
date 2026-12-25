# Installation guide

This guide installs SiteSentinel for local development. A public production host uses the separate [Ubuntu VPS guide](deployment-vps-ubuntu.md).

## Requirements

- Node.js `^20.19`, `^22.12` or `>=24`, plus npm `>=10.2`.
- Docker Engine/Desktop with Docker Compose v2.
- Git, at least 8 GB free disk for dependencies, images and local data.
- Playwright's pinned Chromium dependencies for browser tests. The browser test runner prints install guidance if Chromium is absent.

## First install

```sh
git clone <repository-url> Site-Sentinel
cd Site-Sentinel
cp .env.example .env
cp .env.test.example .env.test
npm ci
npm run infra:up
npm run db:generate
npm run db:migrate:dev
npm run db:seed
```

Templates contain local-only credentials and placeholders. Do not reuse them for staging or production. See the [environment reference](environment-reference.md) and [secrets guide](secrets-management.md).

Run the web, API and worker in separate terminals:

```sh
npm run dev:web
npm run dev:api
npm run dev:worker
```

Open the app at `http://localhost:3000`, API readiness at `http://localhost:4000/api/v1/health/ready`, API Swagger at `http://localhost:4000/api/docs`, and the local Mailpit inbox at `http://localhost:8025`.

## First administrator

Registration creates a regular USER. Create the first administrator from a terminal connected to the intended development database:

```sh
npm run admin:create
```

The CLI prompts for credentials, and refuses to create another administrator once one exists. Do not expose this command to the public web application.

## Test services

Use the isolated test templates and services for integration tests:

```sh
npm run infra:up:test
npm run test:integration
```

The test migration command refuses a database name that does not include the configured test marker. It does not reset the database or remove volumes. Stop test containers with `docker compose --env-file .env.test -f compose.test.yaml stop`; do not use volume-removal flags.

## Stop local development

```sh
npm run infra:down
```

This stops the development stack without deleting its named volumes. Keep local database and object-storage files if you want to resume with the same data.

## Common checks

```sh
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run build
```

See [local development](local-development.md) for workspace commands, test boundaries and the controlled acceptance demo.

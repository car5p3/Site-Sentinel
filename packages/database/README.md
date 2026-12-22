# Database package

This workspace owns the Prisma schema, SQL migrations, generated Prisma Client, NestJS connection provider and the development-only viewport seed. PostgreSQL is the source of truth; use Prisma Migrate for schema changes. Generated client files are intentionally ignored and created with `npm run db:generate`.

All persisted instants use PostgreSQL `timestamptz` and the containers run with `TZ=UTC`. User-provided email addresses must be normalized to lowercase by the future authentication module before persistence.

Phase 4 added nullable authorization record fields so older website rows are not given a fabricated acknowledgement. New website writes through the API require a true acknowledgement and persist its record and UTC timestamp. Website monitoring timezone is an IANA name; maintenance and created/updated timestamps persist as `timestamptz`.

`MonitorConfig` stores visual, uptime and keyword preferences independently per page. The legacy `enabled` and `interval_minutes` database columns are mapped to visual settings for compatibility. Website-level fields store domain and certificate preferences. These rows do not schedule work by themselves. Exact interval checks are validated by the API; viewport SQL checks cap width, height and scaled screenshot pixel area.

`Baseline` active uniqueness is enforced by a partial unique index in the initial SQL migration. Prisma's schema DSL cannot express that partial index, so preserve the SQL when changing the model.

# System design and algorithms

## Architecture

The Next.js web interface calls a NestJS REST API. The API authenticates opaque server sessions, verifies workspace membership and administrator roles, stores relational metadata in PostgreSQL, stores screenshot objects in private S3-compatible storage and publishes work to authenticated BullMQ queues on Redis. Long-running capture, monitoring, comparison, notification and cleanup tasks run in worker processes. Chromium and its restricted egress proxy are isolated from the API, database, Redis and object storage. Production Compose places Caddy at the public edge and keeps backing services on private networks.

```mermaid
flowchart LR
  Browser[User browser] --> Caddy[Caddy HTTPS]
  Caddy --> Web[Next.js web]
  Caddy --> API[NestJS API]
  Web --> API
  API --> PG[(PostgreSQL / Prisma)]
  API --> Redis[(Redis / BullMQ)]
  API --> S3[(Private object storage)]
  Redis --> Worker[Monitoring workers]
  Worker --> BrowserSvc[Isolated Playwright browser]
  BrowserSvc --> Proxy[Restricted egress proxy]
  Worker --> API
  Worker --> PG
  Worker --> S3
```

The detailed model and relationship diagram are in [`database-erd.md`](../database-erd.md). Important invariants include one active compatible baseline per page/viewport/capture configuration, one active incident per condition key, deterministic monitoring-job deduplication, encrypted notification channel credentials and immutable result/history records.

## Data ownership and persistence

Workspaces and memberships provide the authorization boundary. Websites own explicitly entered pages and monitoring configurations. Results and monitoring jobs retain workspace/website references, and screenshot metadata points to private object keys. Baseline history references screenshot records, so cleanup excludes baseline-linked objects. Outbox events are persisted with incident transaction writes before queue publication. See the Prisma schema for the exact foreign keys, uniqueness, indexes and deletion rules.

## Visual workflow

Each capture is scoped to a registered origin/root path and a selected viewport/configuration. The isolated browser generates a screenshot without direct access to infrastructure credentials. A first screenshot creates a pending baseline candidate. Later captures compare only with an active compatible baseline. Dimension mismatch is surfaced as a distinct result rather than resizing either input. Pixelmatch counts changed comparable pixels; configured ignore regions are excluded. Difference overlays and bounding boxes are stored as private artifacts. The formula and sample results are documented in [visual comparison algorithm](../visual-comparison-algorithm.md).

## Uptime and outage algorithm

The uptime worker issues bounded lightweight HTTP(S) requests and validates/pins each destination and redirect. It records HTTP failure separately from expected keyword mismatch and does not persist full response bodies. A retry of a logical monitoring job is idempotent. The first two distinct failed scheduled jobs record failures; the third opens one incident; later failures update that incident; the next successful check records recovery. Checks in an enabled maintenance interval produce separate maintenance records and do not count as normal uptime samples.

Uptime ratio is `successful eligible checks / (successful eligible checks + failed/error eligible checks)`. Maintenance and missed/unrecorded slots are excluded. If no eligible samples exist, the value is unavailable, not zero or a fabricated value. Total downtime is incident duration less overlap with maintenance windows. These are sample-based estimates, not synthetic continuous availability probes.

## Domain, TLS, incidents and notifications

Domain checks use a public-suffix implementation, IANA RDAP bootstrap, bounded fixed WHOIS destinations and 24-hour shared results. A manually verified date is preserved as its own source/history. TLS uses Node TLS with SNI and normal hostname/trust verification; a separate diagnostic handshake reads peer information after validation failure. Expiry reminders key on the monitored target, expiry date and milestone so renewal invalidates stale events.

Monitoring results, incident state/timeline changes and notification outbox rows use transactional persistence and stable dedupe keys. The worker filters each event by website/channel preferences, cooldown, and destination policy. Provider secrets are AES-GCM encrypted at rest. Delivery attempts store status and sanitized error information. Local tests use controlled receivers; live credentials were not used in evaluation.

## Scheduling and retention

Persistent BullMQ schedulers are reconciled against current website/page/viewport configuration and timezone. Schedule generations invalidate stale jobs after pause/delete/config changes; durable job rows retain schedule time, state, attempts, timestamps and sanitized failures. Site-level concurrency is bounded. Daily cleanup stores counts and reclaimed-byte estimates and protects baseline objects. Redis is not the source of truth for monitoring results; database rows support schedule/job recovery.

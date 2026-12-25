# Monitoring workflows

All checks require a registered website with the operator's ownership or written authorization acknowledgement. Pages are entered explicitly; the system does not crawl links.

## Visual monitoring

1. Register a website and pages, then configure an interval, viewports, screenshot options, readiness and ignore selectors.
2. A first scheduled or manual capture stores a private PNG and creates a `NO_BASELINE` result. No baseline is automatically approved.
3. A workspace writer approves or rejects the candidate in `/baselines`. Approval archives the previous compatible active version in a transaction.
4. Later checks capture each configured viewport in the isolated browser service. The worker compares only against the active baseline matching the exact page, viewport and capture-configuration hash.
5. Pixelmatch records dimensions, compared/ignored/changed pixel counts, percentage, result, duration and affected bounding boxes. It stores private difference/overlay PNGs when there are changed pixels.
6. Review the result in `/visual-changes` or `/comparisons/[id]`. A changed result can open a deduplicated incident. Accepting a candidate creates a new baseline version; restore creates another version from a compatible archived screenshot.

Different screenshot dimensions are reported as `SIZE_MISMATCH` without stretching either image. A capture-configuration change requires a compatible baseline.

## Uptime and keyword checks

The uptime worker uses bounded HTTP(S) requests, not Chromium. It applies destination resolution/pinning and revalidates every redirect. Status codes, response duration, redirect metadata and classified network failures are persisted. Keyword matching is reported separately from HTTP status and the complete response body is discarded.

An outage opens after three consecutive failed logical checks. A retry of one logical job does not add a new failure. Continued failures update the same incident; a successful check records recovery and resolves the outage. Checks in one-time maintenance windows are recorded as maintenance and excluded from uptime percentages and downtime calculations. Uptime percentage is successful non-maintenance checks divided by all non-maintenance checks in the selected time window; no sample is not reported as an invented percentage.

## Domain registration

The worker derives a registrable domain with the public suffix list and caches shared results for 24 hours. RDAP discovery uses the IANA bootstrap. When the response has no reliable expiry, fallback uses fixed, application-controlled WHOIS registries, including PKNIC for `.pk`. A user cannot supply a WHOIS host. If the registry result is unavailable or ambiguous, source is `UNKNOWN`; operators may enter a manually verified date and note, preserving verification history.

Configured reminder milestones create unique events for the expiry date and milestone. Renewal cancels old-date reminders and creates new ones only for the new expiry.

## TLS certificates

The certificate worker opens a verified TLS connection with SNI and hostname verification. If verification fails, it performs a separate diagnostic handshake to read peer-certificate details; normal request trust stays enabled. It records issuer, subject, validity, SANs, fingerprint, TLS protocol and a classified status. Renewal cancels reminder events for the previous certificate expiry.

## Incidents and notifications

Monitoring result writes, incident timeline events and outbox events use the durable database transaction path. The outbox sweep generates channel deliveries idempotently. Website/event selection, event preferences and cooldown settings are applied before queueing. Notification workers use bounded retries, classify temporary/permanent failures and save sanitized delivery attempts. Real external credentials are required to verify delivery against live SMTP/Slack/Discord/webhook providers; current acceptance tests use local receivers.

## Schedules and history

Persistent BullMQ schedulers are materialized from enabled website/page/viewport settings and each website's IANA timezone. Configuration changes replace old schedule generations. Paused/deleted websites and stale generations are skipped; old or missed occurrences are recorded. `MonitoringJob` stores target, type, schedule time, state, attempts, worker ID, duration and sanitized error summary. Retention schedules delete only eligible data and protect baselines and referenced screenshots.

## Maintenance calculations

An enabled maintenance window records covered checks as `MAINTENANCE`, suppresses incident creation/update, and excludes those checks from check-based uptime and downtime. It does not erase earlier failure records or change visual comparison history. Windows are one-time periods; recurring maintenance rules are not supported.

# Presentation demonstration script

## Setup and safety statement

Use a local test configuration. State that the two demo websites are separate loopback-only fixtures, not public/customer sites. Explain that real external notifications are not sent. Run `npm run demo:acceptance`; report the six actual viewport captures and current command result from the final test report.

## Suggested 10–12 minute walkthrough

1. **Problem and scope (1 min):** explain screenshot drift, availability, expiry and fragmented evidence; emphasize explicit authorization and no unrestricted crawl.
2. **Architecture (2 min):** show the browser/API/worker/Postgres/Redis/private-storage boundaries in the architecture diagram. Point to membership checks, private signed screenshot access and queue-backed monitoring.
3. **Configuration (1 min):** demonstrate website/page configuration, viewports and ignore selectors using test data. Explain the separate desktop, tablet and mobile dimensions.
4. **Visual monitoring (3 min):** run or show the local fixture cases. Compare normal, button-removed and text-color cases, then a dimension mismatch and masked dynamic content. Explain Pixelmatch percentage and approval-controlled baselines.
5. **Availability/incidents (2 min):** show the local 503/missing-keyword/recovery scenarios. Explain three distinct failure jobs, idempotent retry handling, maintenance exclusion and incident resolution.
6. **Expiry and notifications (1 min):** show synthetic RDAP/WHOIS/manual and TLS fixture records, then a local receiver/delivery attempt. Clearly say live SMTP/chat/webhook credentials were not verified.
7. **Limits and deployment (1–2 min):** report actual coverage and small-sample metrics, then note that public DNS/ACME, VPS, live providers and production restore remain external gates. Do not call the application production-ready.

## Questions to anticipate

- **Why no public test target?** The project requires ownership or written authorization; controlled fixtures test behavior without contacting unrelated sites.
- **Why can a tiny UI change be missed?** Alert thresholds suppress low percentage results; the measured threshold sweep exposes the tradeoff.
- **What happens when a baseline changes?** Approval creates a new version, archives the old active version, records an audit event and resolves compatible visual-change state; rollback also creates a version.
- **What is not proven?** Full combined UI/worker E2E, coverage target, production-provider delivery, VPS deployment and production-format restore.

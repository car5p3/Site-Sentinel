# Future improvements

These are optional work items beyond the implemented monitoring scope. They do not imply that the current system automatically performs them.

1. Raise real core-service unit coverage above 80%, prioritizing API website/auth/notification/domain/TLS branches and failure paths in browser and storage workers.
2. Add a seeded, isolated, authenticated Playwright acceptance environment that drives UI, API, queues, storage and review actions as one workflow without bypassing production egress safeguards.
3. Run authorized staging-provider checks for SMTP, Slack, Discord and generic webhooks, including provider throttling and invalid credential outcomes.
4. Perform staging VPS rollout and failure/restore rehearsal, validate Caddy ACME and IPv6/firewall behavior, and measure sustained resource usage under representative load.
5. Install and rehearse age/Restic encrypted off-host backups, monitor backup freshness and establish documented RPO/RTO objectives.
6. Add recurring maintenance-window schedules with explicit timezone/DST semantics if required by operators.
7. Expand labeled visual accuracy data across approved representative layouts and responsive/device-specific cases before changing default thresholds.
8. Add multi-factor authentication and recovery codes if required by the deployment's identity policy.

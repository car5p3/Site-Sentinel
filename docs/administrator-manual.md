# Administrator manual

## First administrator and access

The first administrator is created from a trusted terminal using `npm run admin:create` against the intended database, or the production wrapper `scripts/production/admin-create.sh`. The CLI refuses to create another first administrator once one exists. Public registration always creates a non-administrator user. Protect administrator accounts with strong unique credentials and controlled host/repository access.

`/admin` is only a frontend entry point. Every `/api/v1/admin/*` endpoint independently requires the `ADMIN` role. The page exposes user/account usage, monitoring status, job/queue health, storage summaries and audit records. Search and paginate user, site and audit listings. Suspend/reactivate accounts, assign roles, manage per-user/site limits, revoke sessions, suspend inappropriate monitoring and retry supported failed jobs. The API prevents suspending/demoting the final active administrator.

## Operational review

1. Check `/admin` and `/api/v1/health/ready` for dependency and worker status.
2. Review failed jobs and notification deliveries before retrying. Retry is bounded and retains attempt history; do not repeatedly replay a permanent configuration failure.
3. Inspect audit logs for sensitive account/configuration changes. Audit records avoid storing request bodies and provider secrets.
4. Review object-storage usage/quotas and cleanup history. Baseline screenshots are protected by retention.
5. Use `docker compose ... logs`, `docker stats`, disk/inode monitoring and the backup timer logs as described in the [VPS guide](deployment-vps-ubuntu.md).

## Credentials and incident response

Do not ask users to paste provider secrets into audit tickets. Rotate an exposed provider credential at its provider and update the channel form; rotate `NOTIFICATION_ENCRYPTION_KEY` only with an explicit migration plan for existing ciphertext. Follow [secrets management](secrets-management.md), [security checklist](production-security-checklist.md) and [incident response](incident-response.md). Do not inspect customer website content unless authorized for support and necessary to resolve a reported issue.

## Maintenance and recovery

Maintenance windows suppress outage incident creation/update for checks inside the configured one-time window and exclude those checks from check-based uptime calculations. They do not delete check history. Back up before a reviewed release and follow [backup and restore](backup-restore.md). Restore into a new database and empty bucket first; never use a restore command as an in-place reset. An image rollback does not reverse a forward-only database migration.

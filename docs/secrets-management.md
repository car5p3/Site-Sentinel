# Secrets management

## Store and inject secrets

- Keep development values in an ignored `.env` file and production values in a separately permissioned `.env.production` on the VPS. Never add real values to `.env.example`, `.env.production.example`, Compose files, Docker build arguments, CI logs or screenshots.
- Restrict the production env file to the deployment account (for example `chmod 600 .env.production`) and use a host secret manager when available. Do not place production secrets in browser or web build-time `NEXT_PUBLIC_*` variables.
- Generate independent random values with a trusted system CSPRNG. Example commands for a shell on the trusted host:

  ```sh
  openssl rand -hex 32
  openssl rand -base64 32
  ```

- Use distinct values for PostgreSQL, Redis, S3 access/admin, `SESSION_SECRET`, `WORKER_INTERNAL_TOKEN`, `BROWSER_SERVICE_TOKEN`, `BROWSER_PROXY_CONTROL_TOKEN`, and `NOTIFICATION_ENCRYPTION_KEY`. Never reuse test credentials in production.
- Set `NODE_ENV=production`, an HTTPS `WEB_ORIGIN`, the canonical public API URL, and the exact trusted reverse-proxy depth in `API_TRUST_PROXY_HOPS`. Direct API access must be firewalled.
- Set the same notification encryption key in API and worker environments. The browser does not need any database, Redis, SMTP, S3 or notification key.

## Rotation

- **Session secret:** changing it invalidates all stored session-token digests. Announce forced sign-out, deploy the new value to all API instances, then restart them.
- **Worker/browser service tokens:** update both producer and consumer configuration in a coordinated maintenance window, restart services, and verify health before resuming capture.
- **Notification encryption key:** do not replace it until all stored channel ciphertext has been re-encrypted with the new key and verified. Current code intentionally reports unavailable encrypted settings when the configured key cannot decrypt existing ciphertext. Back up the old key encrypted until migration validation and backup retention permit destruction.
- **Database, Redis, S3 and SMTP credentials:** follow provider-supported overlap/dual-credential procedures where possible; update every API, worker and storage service consistently; verify readiness and remove the old credential after connections have moved.
- Record actor, time, affected service, validation and rollback state in the protected operations log. Do not put secret values in the record.

## Backups and recovery

- Encrypt database and object-storage backups at rest and in transit. Restrict access separately from the live service credentials.
- Back up the notification encryption key through an independent encrypted recovery path. Losing it makes saved channel credentials unreadable; do not store it beside an unencrypted database backup.
- Test restoration into an isolated environment with different network bindings and credentials before relying on backups.
- Keep test credentials and databases isolated; the test migration tool rejects non-test database names.

## Response to exposure

1. Revoke/rotate the exposed credential at its issuing system.
2. Remove the credential from active processes and restart affected services.
3. Review audit and authentication records for use during the exposure window.
4. Preserve evidence and determine whether notification credentials, screenshot URLs or database data were accessed.
5. Restore only from a known-good encrypted backup if integrity is in doubt.
6. Document the cause and add a regression check without placing the exposed value in source control.

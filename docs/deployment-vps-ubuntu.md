# Production deployment on an Ubuntu VPS

This guide deploys SiteSentinel on one Linux host with Docker Compose and Caddy. It targets a 4 vCPU / 8 GB RAM VPS. The first deployment creates persistent Compose volumes; routine commands never remove them. The workflow only deploys when an operator manually dispatches the protected GitHub Actions job.

## 1. Prepare the VPS

Use a supported Ubuntu LTS release and a DNS name you control. Keep an out-of-band console available while changing SSH or firewall settings.

1. Sign in using the VPS provider's initial SSH instructions.
2. Create a dedicated account and install the operator's SSH public key:

   ```sh
   adduser sitesentinel
   install -d -m 0700 -o sitesentinel -g sitesentinel /home/sitesentinel/.ssh
   install -m 0600 -o sitesentinel -g sitesentinel /dev/null /home/sitesentinel/.ssh/authorized_keys
   # Add the operator's public key to authorized_keys using a trusted editor.
   ```

3. Open a second terminal and verify key login as `sitesentinel` before disabling password SSH login. Keep a sudo-enabled recovery account. Use `PermitRootLogin no` and `PasswordAuthentication no` only after confirming key access.
4. Install Docker Engine and the Compose plugin from Docker's signed Ubuntu repository, following the current [Docker Engine for Ubuntu instructions](https://docs.docker.com/engine/install/ubuntu/). Check `docker version` and `docker compose version`.
5. Docker's `docker` group grants host-root-equivalent control. If `sitesentinel` must use Compose without sudo, restrict that account and its SSH key to trusted operators. Do not grant Docker access to application users.
6. Configure UFW (or the provider firewall) to allow SSH, TCP 80, TCP 443 and UDP 443. Deny public inbound access to 5432, 6379, 8333, 9333, 4080, 3128 and 2019. Apply equivalent IPv6 rules. Do not publish these private service ports in Compose.

Allow enough disk space for database files, object data, Docker image rollouts, local encrypted backups and temporary backup staging. Put `/var/backups/sitesentinel` on an appropriately sized filesystem. The included deployment limits are ceilings, not a workload guarantee; observe memory and disk pressure before increasing concurrency.

## 2. DNS and repository

Create `A` records for the application and screenshot hostnames pointing to the VPS. Add `AAAA` records only when IPv6 routing and firewall access work. Caddy obtains and renews certificates automatically when public DNS and ports 80/443 reach the host; see [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https).

Clone the reviewed repository to `/opt/sitesentinel` as `sitesentinel`, then set ownership:

```sh
sudo install -d -o sitesentinel -g sitesentinel /opt/sitesentinel
sudo -u sitesentinel git clone <reviewed-repository> /opt/sitesentinel
cd /opt/sitesentinel
```

Do not put `.env.production`, age identities, registry credentials or SSH private keys in the repository. The deployment workflow checks out the exact reviewed commit and keeps `.env.production` and `.release` in place; both are ignored by Git.

## 3. Configure secrets

Initialize the template without overwriting an existing configuration:

```sh
cd /opt/sitesentinel
./scripts/production/install.sh
chmod 0600 .env.production
```

Generate independent values for each secret. A typical value for fields that accept a URL-safe 32-byte hex key is:

```sh
openssl rand -hex 32
```

Use separate outputs for `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `SESSION_SECRET`, `WORKER_INTERNAL_TOKEN`, `BROWSER_SERVICE_TOKEN`, `BROWSER_PROXY_CONTROL_TOKEN`, `NOTIFICATION_ENCRYPTION_KEY`, `S3_SECRET_ACCESS_KEY` and `S3_ADMIN_PASSWORD`. Set a unique S3 access key, a strong SMTP credential from the mail provider, and real `DOMAIN`, `STORAGE_DOMAIN`, `ACME_EMAIL`, `WEB_ORIGIN`, `NEXT_PUBLIC_API_URL` and sender values. Set `DATABASE_URL` and `REDIS_URL` to use the same corresponding generated passwords; URL-encode characters if you choose values beyond hex.

For encrypted backups, install `age` on the host and generate a backup keypair on a separate trusted machine:

```sh
age-keygen -o sitesentinel-backup-identity.txt
```

Put only its `age1...` public recipient in `BACKUP_AGE_RECIPIENT`. Store the private identity outside the VPS, with an independent encrypted/offline copy. `BACKUP_AGE_IDENTITY_FILE` stays empty during normal operation. For a restore, securely copy the identity to a temporary mode-0600 file and set `SITESENTINEL_AGE_IDENTITY_FILE` for that command; remove the temporary host copy afterward.

Set `BACKUP_DIR`, `BACKUP_UID`, and `BACKUP_GID` for the deployment account. Create the directory with mode 0700 and ownership matching the account and the configured container IDs. The defaults are UID/GID 1000; check with `id sitesentinel` and set the variables if needed.

Keep `.env.production` mode 0600. Never paste it into an issue, workflow log or support ticket. Rotate values by updating the host file and restarting the affected services. Rotation of `NOTIFICATION_ENCRYPTION_KEY` requires a data migration/rotation plan because it protects stored provider credentials; do not replace it blindly.

## 4. Build and start

Run the migration and service rollout through the scripts:

```sh
cd /opt/sitesentinel
./scripts/production/build.sh
./scripts/production/up.sh
./scripts/production/health-check.sh
./scripts/production/admin-create.sh
```

`up.sh` waits for PostgreSQL, Redis, object storage, the migration job, the idempotent private-bucket check/create job, API, browser, web, worker and Caddy. The initial admin command is interactive and only creates an administrator when none exists. Do not create the first admin through an unauthenticated API request.

The app host routes `/api` and `/api/*` to NestJS and other paths to Next.js. The storage host returns 404 for unsigned requests. Screenshot signed URLs are short-lived and the object store verifies their signature. Caddy preserves the signed request host and query on the private storage network. The reverse proxy is the only service publishing host ports. Check service/network definitions with:

Caddy runs as UID/GID 1000 with only the `NET_BIND_SERVICE` capability. Its `/data` and `/config` named volumes are initialized writable by that account. Keep those ownership and capability settings when operating the proxy.

```sh
./scripts/production/compose.sh ps
./scripts/production/compose.sh config --quiet
./scripts/production/health-check.sh
```

Verify `https://<app-domain>/api/v1/health/ready`, the login page and an unsigned request to `https://<storage-domain>/` (expected 404). Check a signed screenshot through an authenticated application session; never make a screenshot bucket public. Caddy's HTTPS behavior is documented in its [reverse proxy guide](https://caddyserver.com/docs/quick-starts/reverse-proxy).

Networks separate the edge proxy, app routes, data services, storage proxy and browser capture path. PostgreSQL, Redis, object storage and browser control have no host-published port. Browser egress is restricted to the capture proxy; API/worker public monitoring requests still rely on the application's URL validation and pinned destination checks. A VPS firewall and provider egress policy remain defense-in-depth responsibilities.

## 5. CI and manually approved deployment

The `CI` workflow runs install, lint, type checks, tests, migration validation, production builds, Compose validation and production Docker image builds. It does not deploy.

To enable the optional deployment workflow:

1. In repository settings, create a GitHub Environment named `production`.
2. Configure required reviewers, prevent self-review and restrict allowed branches to `main` where repository plan/settings support those controls. Do not rely on the workflow alone as an approval gate.
3. Add environment secrets `SSH_HOST`, `SSH_USER`, `SSH_PORT` (optional), `SSH_PRIVATE_KEY`, and `SSH_KNOWN_HOSTS`. Pin the VPS host key through a trusted independent channel; do not populate `known_hosts` with an unverified `ssh-keyscan` result.
4. Add environment variables `DEPLOY_PATH=/opt/sitesentinel` and `SITE_SENTINEL_DOMAIN`.
5. Ensure the SSH account can read the reviewed commit and run the deployment scripts. Treat a Docker-authorized SSH key as root-equivalent. Limit its use and keep it in this protected environment only.
6. From a reviewed `main` commit, use **Actions → Manually deploy production → Run workflow**. GitHub Environment protection must approve the job before its SSH step starts.

The workflow deploys the exact `GITHUB_SHA`. It does not deploy pull requests or unreviewed branches. No live VPS is contacted unless an operator dispatches the workflow and the environment approval succeeds.

## 6. Operations and safe updates

```sh
./scripts/production/health-check.sh
./scripts/production/logs.sh                 # all services, last 200 lines then follow
./scripts/production/logs.sh api
./scripts/production/compose.sh ps
```

For a reviewed update, use the CI workflow or run `./scripts/production/update.sh <immutable-commit-or-release-tag>` from the deployment checkout. The script creates a backup first when PostgreSQL is running, builds tagged images, runs migrations and checks health. If validation fails, it restores the previous application image tag when those images are still present. The rollback startup skips the old migration container, and it never removes named volumes.

Prisma migrations are forward-only. Application-image rollback does **not** reverse a migration. Review migrations for compatibility with both old and new app versions; if a failed migration changed data, restore a backup into a separate database and plan an explicit cutover. Do not drop a database or run `docker compose down -v` as a recovery step.

To manually roll the app back to an image tag still present on the host:

```sh
./scripts/production/rollback.sh <previous-release-tag>
```

The script checks that all application images exist, starts the selected app images without running a migration container, and reverts the `.release` selector if health checks fail. Database schema and data remain at their current forward migration level.

## 7. Backups and restore

Install `age` and optionally `restic` from trusted Ubuntu packages/repositories. With `BACKUP_AGE_RECIPIENT` configured, run:

```sh
./scripts/production/backup.sh
```

The script dumps PostgreSQL, streams private S3 objects into a temporary export, encrypts the database dump, object archive and environment file using the age public key, writes checksums, and applies local retention only to directories carrying its own marker. Temporary unencrypted staging is mode 0700 and is removed on exit. If configured, Restic adds encrypted off-server storage and per-tag retention; provide an off-host repository and credentials in the protected host environment. Do not rely on the VPS disk as the only backup copy. Test the remote repository's access and retention policy.

Install the daily systemd timer after setting the backup directory and permissions:

```sh
sudo ./scripts/production/enable-backups.sh
systemctl list-timers sitesentinel-backup.timer
sudo journalctl -u sitesentinel-backup.service
```

Keep backup age identities and Restic recovery credentials separately from the VPS. Monitor backup success and storage capacity. The backup includes PostgreSQL, object data and encrypted `.env.production`; Redis queue state is not a durable source of record and scheduled/notification work is reconstructed from database state.

Restore only into new targets first. Never use an active database or non-empty bucket as the restore target:

```sh
export SITESENTINEL_AGE_IDENTITY_FILE=/secure/temp/sitesentinel-backup-identity.txt
./scripts/production/restore.sh database /var/backups/sitesentinel/<id>/database.dump.age sitesentinel_restore_<id>
./scripts/production/restore.sh objects /var/backups/sitesentinel/<id>/objects.tar.gz.age sitesentinel-restore-<id>
unset SITESENTINEL_AGE_IDENTITY_FILE
```

The database script refuses the active database and leaves a failed new database for inspection. The object script refuses the source bucket and non-empty targets, then checks object hashes. Validate account, website, screenshot and baseline records against restored object keys in the isolated target. A cutover requires a reviewed maintenance window and coordinated database/bucket configuration update; it is not performed by restore scripts.

## 8. Observe resources and recover

Check `docker stats`, `df -h`, `df -i`, `free -h`, `journalctl -k` and Compose health/log output regularly. Alert operators when the filesystem is low, Postgres/Redis fail health checks, worker heartbeat expires, Caddy cannot renew certificates, or backups are stale. Start with configured worker concurrency; raise it only after measuring memory and target workload behavior. This single VPS is one failure domain, so off-server encrypted backups and a rehearsed replacement-host procedure are required.

## 9. What local validation does not prove

Compose rendering and local image starts do not prove public DNS, ISP/provider firewall, IPv6, Caddy ACME issuance, provider mail delivery, off-server backup credentials, VPS kernel/seccomp compatibility, sustained 4 vCPU/8 GB capacity or an actual disaster recovery. Perform those checks on an authorized staging VPS before production. The repository does not deploy to a server on its own.

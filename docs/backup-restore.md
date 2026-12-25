# Backup and restore guide

Production backups are created by the scripts under `scripts/production`. They cover PostgreSQL, private object-store data and the critical production environment file. Redis is not treated as the source of record; queues and schedules are reconstructed from database state.

## Configure encrypted backups

1. Install `age` on the VPS and create a keypair on a separate trusted machine.
2. Store the public recipient in `BACKUP_AGE_RECIPIENT`; keep the private identity offline and encrypted. Do not keep the only recovery identity on the VPS.
3. Set a mode-0700 `BACKUP_DIR`, `BACKUP_UID`, `BACKUP_GID` and the local retention value. Keep the production env file mode 0600.
4. Optional off-host copy uses Restic. Set a repository, independent Restic password and repository credentials in the protected host environment.
5. Install the systemd backup timer with `sudo ./scripts/production/enable-backups.sh`; inspect the timer and journal and alert on missing/failed backups.

Run a backup with:

```sh
./scripts/production/backup.sh
```

The script uses private temporary staging, encrypts database, object archive and configuration files, writes checksums, and applies retention only to its own marker-bearing backup directories. The object export is streamed from the private storage service. Do not store the VPS as the only copy.

## Restore safely

Restore first into a new database and empty object bucket. Supply the private age identity to a temporary mode-0600 file only for the restore command:

```sh
export SITESENTINEL_AGE_IDENTITY_FILE=/secure/temp/backup-identity.txt
./scripts/production/restore.sh database /var/backups/sitesentinel/<run>/database.dump.age sitesentinel_restore_<run>
./scripts/production/restore.sh objects /var/backups/sitesentinel/<run>/objects.tar.gz.age sitesentinel-restore-<run>
unset SITESENTINEL_AGE_IDENTITY_FILE
```

The scripts reject the currently configured database, source bucket and a non-empty object target. Validate user/workspace, website/page, screenshot object keys, baseline references and monitoring history in the restored isolated target. A coordinated cutover is an operator action requiring a maintenance window and a reviewed data consistency check.

## Verification status

The Phase 20 test-only database/object restore rehearsal passed for its test scripts. The Phase 21 production backup scripts have not had an age-encrypted restore rehearsal in this environment because `age` and `restic` are not installed. No production-format backup or disaster-recovery claim is made. See the [final acceptance report](testing/final-acceptance-report.md) and [VPS guide](deployment-vps-ubuntu.md).

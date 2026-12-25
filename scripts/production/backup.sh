#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${SITESENTINEL_ENV_FILE:-$ROOT_DIR/.env.production}"
COMPOSE="$ROOT_DIR/scripts/production/compose.sh"
if [[ ! -f "$ENV_FILE" ]]; then echo "Missing environment file: $ENV_FILE" >&2; exit 2; fi

env_value() {
  awk -v key="$1" 'index($0, key "=") == 1 { print substr($0, length(key) + 2); exit }' "$ENV_FILE"
}

BACKUP_DIR="$(env_value BACKUP_DIR)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/sitesentinel}"
AGE_RECIPIENT="$(env_value BACKUP_AGE_RECIPIENT)"
RETENTION_DAYS="$(env_value BACKUP_LOCAL_RETENTION_DAYS)"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
RESTIC_REPOSITORY="$(env_value RESTIC_REPOSITORY)"
RESTIC_PASSWORD="$(env_value RESTIC_PASSWORD)"
RESTIC_KEEP_DAILY="$(env_value RESTIC_KEEP_DAILY)"
RESTIC_KEEP_WEEKLY="$(env_value RESTIC_KEEP_WEEKLY)"
RESTIC_KEEP_MONTHLY="$(env_value RESTIC_KEEP_MONTHLY)"
RESTIC_AWS_ACCESS_KEY_ID="$(env_value RESTIC_AWS_ACCESS_KEY_ID)"
RESTIC_AWS_SECRET_ACCESS_KEY="$(env_value RESTIC_AWS_SECRET_ACCESS_KEY)"

if [[ -z "$AGE_RECIPIENT" || "$AGE_RECIPIENT" == replace-* ]]; then
  echo "Set BACKUP_AGE_RECIPIENT to the public key from age-keygen before backing up." >&2
  exit 2
fi
if ! [[ "$RETENTION_DAYS" =~ ^[1-9][0-9]{0,3}$ ]]; then echo "BACKUP_LOCAL_RETENTION_DAYS must be an integer from 1 to 9999." >&2; exit 2; fi
if ! command -v age >/dev/null 2>&1; then echo "Install age on the VPS before running encrypted backups." >&2; exit 2; fi

mkdir -p -m 0700 "$BACKUP_DIR"
chmod 0700 "$BACKUP_DIR"
run_id="$(date -u +%Y%m%dT%H%M%SZ)-$$"
stage="$BACKUP_DIR/.sitesentinel-staging-$run_id"
final="$BACKUP_DIR/sitesentinel-$run_id"
mkdir -m 0700 "$stage" "$final"
complete=0
cleanup() {
  rm -rf -- "$stage"
  if [[ "$complete" != 1 ]]; then rm -rf -- "$final"; fi
}
trap cleanup EXIT

"$COMPOSE" exec -T postgres sh -ec 'exec pg_dump --format=custom --no-owner --no-acl --username "$POSTGRES_USER" --dbname "$POSTGRES_DB"' > "$stage/database.dump"
chmod 0600 "$stage/database.dump"

"$COMPOSE" run --rm --no-deps -e "BACKUP_RUN_ID=$run_id" backup "/backups/.sitesentinel-staging-$run_id/objects"
tar -C "$stage" -czf "$stage/objects.tar.gz" objects
chmod 0600 "$stage/objects.tar.gz"

age -r "$AGE_RECIPIENT" -o "$final/database.dump.age" "$stage/database.dump"
age -r "$AGE_RECIPIENT" -o "$final/objects.tar.gz.age" "$stage/objects.tar.gz"
age -r "$AGE_RECIPIENT" -o "$final/production.env.age" "$ENV_FILE"
chmod 0600 "$final"/*.age
printf 'format=sitesentinel-backup-v1\ncreated_at=%s\n' "$(date -u +%FT%TZ)" > "$final/manifest.txt"
sha256sum "$final"/*.age > "$final/manifest.sha256"
touch "$final/.sitesentinel-backup-marker"
complete=1

if [[ -n "$RESTIC_REPOSITORY" ]]; then
  if [[ -z "$RESTIC_PASSWORD" ]]; then echo "RESTIC_PASSWORD is required when RESTIC_REPOSITORY is set." >&2; exit 2; fi
  if ! command -v restic >/dev/null 2>&1; then echo "Install restic on the VPS to send backups off-server." >&2; exit 2; fi
  export RESTIC_REPOSITORY RESTIC_PASSWORD
  if [[ -n "$RESTIC_AWS_ACCESS_KEY_ID" ]]; then export AWS_ACCESS_KEY_ID="$RESTIC_AWS_ACCESS_KEY_ID"; fi
  if [[ -n "$RESTIC_AWS_SECRET_ACCESS_KEY" ]]; then export AWS_SECRET_ACCESS_KEY="$RESTIC_AWS_SECRET_ACCESS_KEY"; fi
  restic backup "$final" --tag sitesentinel
  restic forget --tag sitesentinel \
    --keep-daily "${RESTIC_KEEP_DAILY:-14}" \
    --keep-weekly "${RESTIC_KEEP_WEEKLY:-8}" \
    --keep-monthly "${RESTIC_KEEP_MONTHLY:-12}" \
    --prune
fi

while IFS= read -r -d '' marker; do
  old_backup="${marker%/.sitesentinel-backup-marker}"
  case "$old_backup" in "$BACKUP_DIR"/sitesentinel-*) rm -rf -- "$old_backup" ;; esac
done < <(find "$BACKUP_DIR" -mindepth 2 -maxdepth 2 -type f -name .sitesentinel-backup-marker -mtime "+$RETENTION_DAYS" -print0)

echo "Encrypted backup created: $final"

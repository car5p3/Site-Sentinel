#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${SITESENTINEL_ENV_FILE:-$ROOT_DIR/.env.production}"
COMPOSE="$ROOT_DIR/scripts/production/compose.sh"
IDENTITY_FILE="${SITESENTINEL_AGE_IDENTITY_FILE:-$(awk -F= '$1 == "BACKUP_AGE_IDENTITY_FILE" { print substr($0, length($1) + 2); exit }' "$ENV_FILE")}"

if [[ $# -lt 3 ]]; then
  echo "Usage: scripts/production/restore.sh database <database.dump.age> <new_database_name>" >&2
  echo "       scripts/production/restore.sh objects <objects.tar.gz.age> <new_bucket_name>" >&2
  exit 2
fi
kind="$1"
archive="$(cd -- "$(dirname -- "$2")" && pwd)/$(basename -- "$2")"
target="$3"
if [[ ! -r "$archive" ]]; then echo "Backup archive is not readable: $archive" >&2; exit 2; fi
if [[ -z "$IDENTITY_FILE" || ! -r "$IDENTITY_FILE" ]]; then echo "Set BACKUP_AGE_IDENTITY_FILE to a readable recovery identity." >&2; exit 2; fi
if ! command -v age >/dev/null 2>&1; then echo "Install age before restoring backups." >&2; exit 2; fi

case "$kind" in
  database)
    if ! [[ "$target" =~ ^[A-Za-z][A-Za-z0-9_]{0,62}$ ]]; then echo "The restore database name is invalid." >&2; exit 2; fi
    current_database="$("$COMPOSE" exec -T postgres sh -ec 'printf %s "$POSTGRES_DB"' | tr -d '\r')"
    if [[ "$target" == "$current_database" ]]; then echo "Refusing to overwrite the active database; choose a new database name." >&2; exit 2; fi
    "$COMPOSE" exec -T postgres sh -ec 'exec createdb --maintenance-db "$POSTGRES_DB" --username "$POSTGRES_USER" "$1"' sh "$target"
    if ! age -d -i "$IDENTITY_FILE" "$archive" | "$COMPOSE" exec -T postgres sh -ec 'exec pg_restore --exit-on-error --no-owner --no-acl --username "$POSTGRES_USER" --dbname "$1"' sh "$target"; then
      echo "Restore failed. The new database $target was left in place for inspection and was not dropped." >&2
      exit 1
    fi
    echo "Restored $archive into new database $target. The active database was not changed. Update DATABASE_URL deliberately, then run migrate.sh and health-check.sh to cut over."
    ;;
  objects)
    if ! [[ "$target" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]; then echo "The target bucket name is invalid." >&2; exit 2; fi
    BACKUP_DIR="$(awk -F= '$1 == "BACKUP_DIR" { print substr($0, length($1) + 2); exit }' "$ENV_FILE")"
    BACKUP_DIR="${BACKUP_DIR:-/var/backups/sitesentinel}"
    stage="$(mktemp -d "$BACKUP_DIR/.sitesentinel-restore-XXXXXXXX")"
    trap 'rm -rf -- "$stage"' EXIT
    age -d -i "$IDENTITY_FILE" "$archive" | tar -xzf - -C "$stage"
    if [[ ! -f "$stage/objects/manifest.json" ]]; then echo "The archive does not contain a supported object backup manifest." >&2; exit 2; fi
    "$COMPOSE" run --rm --no-deps --entrypoint node backup \
      /workspace/scripts/production/restore-objects.mjs \
      "/backups/$(basename -- "$stage")/objects" "$target"
    echo "Restored objects to new bucket $target. Update S3_BUCKET, S3_PRESIGNED_ENDPOINT as needed, then run migrate.sh and health-check.sh. The current bucket was not overwritten."
    ;;
  *) echo "Restore kind must be database or objects." >&2; exit 2 ;;
esac

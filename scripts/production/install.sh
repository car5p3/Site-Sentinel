#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${SITESENTINEL_ENV_FILE:-$ROOT_DIR/.env.production}"

if [[ -e "$ENV_FILE" ]]; then
  echo "Refusing to overwrite existing configuration: $ENV_FILE" >&2
  exit 2
fi
install -m 0600 "$ROOT_DIR/.env.production.example" "$ENV_FILE"

if [[ ! -e "$ROOT_DIR/.release" ]]; then
  printf '%s\n' local > "$ROOT_DIR/.release"
  chmod 0600 "$ROOT_DIR/.release"
fi

echo "Created $ENV_FILE with mode 0600. Replace every placeholder before building or starting the stack."
echo "Set BACKUP_UID and BACKUP_GID to the deployment account's numeric IDs and create BACKUP_DIR with matching ownership."

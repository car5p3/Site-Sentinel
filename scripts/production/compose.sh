#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${SITESENTINEL_ENV_FILE:-$ROOT_DIR/.env.production}"
RELEASE_FILE="$ROOT_DIR/.release"
PROJECT_NAME="${SITESENTINEL_PROJECT_NAME:-sitesentinel-production}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing production environment file: $ENV_FILE" >&2
  echo "Run scripts/production/install.sh, then edit the file before starting services." >&2
  exit 2
fi

if [[ -f "$RELEASE_FILE" ]]; then
  RELEASE_TAG="$(<"$RELEASE_FILE")"
fi
RELEASE_TAG="${RELEASE_TAG:-local}"
if [[ ! "$RELEASE_TAG" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]]; then
  echo "The stored release tag has an unsupported format." >&2
  exit 2
fi
export RELEASE_TAG

exec docker compose \
  --project-name "$PROJECT_NAME" \
  --env-file "$ENV_FILE" \
  -f "$ROOT_DIR/compose.yaml" \
  -f "$ROOT_DIR/compose.capture.yaml" \
  -f "$ROOT_DIR/compose.production.yaml" \
  "$@"

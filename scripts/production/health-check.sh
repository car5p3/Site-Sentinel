#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE="$ROOT_DIR/scripts/production/compose.sh"
ENV_FILE="${SITESENTINEL_ENV_FILE:-$ROOT_DIR/.env.production}"
DOMAIN="$(sed -n 's/^DOMAIN=//p' "$ENV_FILE" | head -n 1)"
STORAGE_DOMAIN="$(sed -n 's/^STORAGE_DOMAIN=//p' "$ENV_FILE" | head -n 1)"

if [[ -z "$DOMAIN" || -z "$STORAGE_DOMAIN" ]]; then
  echo "DOMAIN and STORAGE_DOMAIN must be set in $ENV_FILE." >&2
  exit 2
fi

"$COMPOSE" ps
curl --fail --silent --show-error --max-time 20 "https://$DOMAIN/api/v1/health/ready"
echo
curl --fail --silent --show-error --max-time 20 "https://$DOMAIN/" -o /dev/null
STORAGE_STATUS="$(curl --silent --show-error --max-time 20 "https://$STORAGE_DOMAIN/" -o /dev/null -w '%{http_code}')"
if [[ "$STORAGE_STATUS" != 404 ]]; then
  echo "The screenshot host should reject unsigned requests with HTTP 404, received $STORAGE_STATUS." >&2
  exit 1
fi
echo "Private storage rejected an unsigned request with HTTP $STORAGE_STATUS."

#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE="$ROOT_DIR/scripts/production/compose.sh"

# A rollback changes application images only. Existing schema and bucket data
# must remain untouched while the previous compatible application starts.
"$COMPOSE" up -d --wait --wait-timeout 240 postgres redis object-store
"$COMPOSE" up -d --no-deps --wait --wait-timeout 240 \
  api web egress-proxy browser worker caddy

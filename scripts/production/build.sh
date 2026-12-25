#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE="$ROOT_DIR/scripts/production/compose.sh"

"$COMPOSE" pull postgres redis object-store
"$COMPOSE" build web api worker browser egress-proxy caddy migrate backup

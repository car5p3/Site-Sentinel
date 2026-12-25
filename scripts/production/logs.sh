#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE="$ROOT_DIR/scripts/production/compose.sh"
if [[ $# -gt 1 ]]; then
  echo "Usage: scripts/production/logs.sh [service]" >&2
  exit 2
fi
if [[ $# -eq 1 ]]; then
  exec "$COMPOSE" logs --tail=200 --follow "$1"
fi
exec "$COMPOSE" logs --tail=200 --follow

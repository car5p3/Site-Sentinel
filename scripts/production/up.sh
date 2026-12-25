#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
"$ROOT_DIR/scripts/production/compose.sh" up -d --wait --wait-timeout 240 \
  postgres redis object-store migrate storage-init api web egress-proxy browser worker caddy

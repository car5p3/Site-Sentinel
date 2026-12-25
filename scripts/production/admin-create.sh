#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
"$ROOT_DIR/scripts/production/compose.sh" exec -it api node apps/api/dist/cli/create-initial-admin.js

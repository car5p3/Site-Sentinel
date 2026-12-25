#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE="$ROOT_DIR/scripts/production/compose.sh"
RELEASE_FILE="$ROOT_DIR/.release"
if [[ $# -ne 1 ]] || [[ ! "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]]; then
  echo "Usage: scripts/production/rollback.sh <previous-release-tag>" >&2
  exit 2
fi
target="$1"
current="local"
if [[ -f "$RELEASE_FILE" ]]; then current="$(<"$RELEASE_FILE")"; fi
for service in api web worker browser egress-proxy; do
  if ! docker image inspect "sitesentinel-$service:$target" >/dev/null 2>&1; then
    echo "Required image sitesentinel-$service:$target is not present; no services were changed." >&2
    exit 2
  fi
done

save_release() {
  printf '%s\n' "$1" > "$RELEASE_FILE.tmp"
  chmod 0600 "$RELEASE_FILE.tmp"
  mv -f -- "$RELEASE_FILE.tmp" "$RELEASE_FILE"
}

save_release "$target"
if "$ROOT_DIR/scripts/production/start-release-without-migrations.sh" && "$ROOT_DIR/scripts/production/health-check.sh"; then
  echo "Application rollback to $target passed health checks. Database migrations were not reversed."
  exit 0
fi

save_release "$current"
echo "Rollback target $target failed health checks; restoring the prior release tag $current." >&2
"$ROOT_DIR/scripts/production/start-release-without-migrations.sh" || true
exit 1

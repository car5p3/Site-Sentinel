#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE="$ROOT_DIR/scripts/production/compose.sh"
RELEASE_FILE="$ROOT_DIR/.release"
old_release="local"
if [[ -f "$RELEASE_FILE" ]]; then old_release="$(<"$RELEASE_FILE")"; fi
new_release="${1:-$(git -C "$ROOT_DIR" rev-parse --short=12 HEAD)}"
if [[ ! "$new_release" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]]; then echo "Release tag format is invalid." >&2; exit 2; fi
if [[ "$new_release" == "$old_release" ]]; then echo "Release $new_release is already selected; deploy a new immutable release tag." >&2; exit 2; fi

save_release() {
  local value="$1"
  printf '%s\n' "$value" > "$RELEASE_FILE.tmp"
  chmod 0600 "$RELEASE_FILE.tmp"
  mv -f -- "$RELEASE_FILE.tmp" "$RELEASE_FILE"
}

if [[ "$old_release" != "$new_release" ]]; then
  if "$COMPOSE" ps --services --status running | grep -Fxq postgres; then
    "$ROOT_DIR/scripts/production/backup.sh"
  else
    echo "No running production database was found; skipping pre-update backup for initial installation."
  fi
fi

save_release "$new_release"
if ! "$ROOT_DIR/scripts/production/build.sh" || ! "$ROOT_DIR/scripts/production/up.sh" || ! "$ROOT_DIR/scripts/production/health-check.sh"; then
  echo "Release $new_release failed validation." >&2
  previous_images_available=1
  for service in api web worker browser egress-proxy; do
    if ! docker image inspect "sitesentinel-$service:$old_release" >/dev/null 2>&1; then previous_images_available=0; fi
  done
  if [[ "$previous_images_available" == 1 ]]; then
    save_release "$old_release"
    echo "Restoring application images from $old_release. Database migrations are forward-only and are not automatically reversed." >&2
    "$ROOT_DIR/scripts/production/start-release-without-migrations.sh" \
      || echo "Previous application services did not recover automatically; inspect logs before further changes." >&2
  else
    save_release "$old_release"
    echo "No complete previous application image set is available for automatic application rollback. The failed release remains available for inspection." >&2
  fi
  exit 1
fi

echo "Release $new_release passed the production health check. Previous image tags remain available for rollback."

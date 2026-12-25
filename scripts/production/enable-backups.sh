#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Run with sudo to install the systemd timer." >&2
  exit 2
fi
install -m 0644 "$ROOT_DIR/deploy/systemd/sitesentinel-backup.service" /etc/systemd/system/sitesentinel-backup.service
install -m 0644 "$ROOT_DIR/deploy/systemd/sitesentinel-backup.timer" /etc/systemd/system/sitesentinel-backup.timer
systemctl daemon-reload
systemctl enable --now sitesentinel-backup.timer
systemctl status --no-pager sitesentinel-backup.timer

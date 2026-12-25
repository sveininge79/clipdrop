#!/usr/bin/env bash
set -euo pipefail

PUID="${PUID:-99}"
PGID="${PGID:-100}"
CONFIG_DIR="${CLIPDROP_CONFIG_DIR:-/config}"
MEDIA_DIR="${CLIPDROP_MEDIA_DIR:-/media}"

mkdir -p "$CONFIG_DIR" "$MEDIA_DIR"

if [ "$(id -u)" = "0" ]; then
  chown -R "${PUID}:${PGID}" "$CONFIG_DIR" "$MEDIA_DIR" 2>/dev/null || true
  exec su-exec "${PUID}:${PGID}" "$@"
else
  exec "$@"
fi

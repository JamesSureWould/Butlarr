#!/bin/sh
set -e

DATA_DIR="${DATA_DIR:-/config}"
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

# When started as root, ensure the persistent data directory is writable
# by the target non-root UID/GID, then drop privileges before starting Node.
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  chown -R "${PUID}:${PGID}" "$DATA_DIR" 2>/dev/null || true
  exec gosu "${PUID}:${PGID}" "$@"
fi

exec "$@"

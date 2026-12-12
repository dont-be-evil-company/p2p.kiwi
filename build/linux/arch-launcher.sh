#!/bin/sh
# Launches a user-owned copy of the AppImage so electron-updater can replace it.
# The pacman package only stores the seed. A newer package replaces an older
# user copy; an in-app update that is already ahead of the package is kept.
set -eu

SEED="/usr/lib/p2p-kiwi/p2p-kiwi.AppImage"
SEED_VERSION="$(tr -d '[:space:]' < /usr/lib/p2p-kiwi/VERSION)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}/p2p-kiwi"
TARGET="$DATA/p2p-kiwi.AppImage"
RUNNING="$DATA/running-version"

version_gt() {
  if [ "$1" = "$2" ]; then
    return 1
  fi
  newest="$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)"
  [ "$newest" = "$1" ]
}

mkdir -p "$DATA"

current="0"
if [ -f "$RUNNING" ]; then
  current="$(tr -d '[:space:]' < "$RUNNING")"
  if [ -z "$current" ]; then
    current="0"
  fi
fi

if [ ! -f "$TARGET" ] || version_gt "$SEED_VERSION" "$current"; then
  cp "$SEED" "$TARGET"
  chmod 755 "$TARGET"
  printf '%s\n' "$SEED_VERSION" > "$RUNNING"
fi

exec "$TARGET" "$@"

#!/bin/sh
# Asks for the local settings of the API and writes them, or checks that they are written.
#
# Usage: api-settings.sh create|check
#   TARGET  folder they are written in
set -eu
settings="$TARGET/api.env"

case "$1" in
  check)
    [ -f "$settings" ] || { echo "The local settings of the API are missing"; exit 1; }
    ;;
  create)
    printf 'Name of the database [shop]: '
    read -r database
    mkdir -p "$TARGET"
    echo "DATABASE=${database:-shop}" > "$settings"
    echo "Settings written for the database ${database:-shop}"
    ;;
esac

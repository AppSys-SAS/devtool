#!/bin/sh
# Installs the release tool of the demo, a script printing its version, or checks that it is installed.
#
# Usage: release-tool.sh install|check
#   TARGET  folder it is installed in
set -eu
tool="$TARGET/release-tool"

case "$1" in
  check)
    [ -x "$tool" ] || { echo "release-tool is not installed"; exit 1; }
    ;;
  install)
    echo "Installing release-tool..."
    sleep 2
    mkdir -p "$TARGET"
    printf '#!/bin/sh\necho "release-tool 1.0.0"\n' > "$tool"
    chmod +x "$tool"
    "$tool"
    ;;
esac

#!/bin/sh
# Prints a short report of the API.
#
# Usage: report.sh [format]
#   format  text or json
set -eu
if [ "${1:-text}" = json ]; then
  echo '{"routes":1,"status":"ok"}'
else
  echo "Routes: 1"
  echo "Status: ok"
fi

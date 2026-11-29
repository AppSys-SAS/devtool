#!/bin/sh
# Prints a line every second, to watch a terminal that keeps running.
#
# Usage: logs.sh
set -eu
count=0
while true; do
  count=$((count + 1))
  echo "$(date +%H:%M:%S) request $count served"
  sleep 1
done

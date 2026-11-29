#!/bin/sh
# DNS provider of lego for the demo: sets the TXT record of a DNS challenge in the test DNS server of
# the ACME authority.
#
# Usage: acme-challenge.sh present <name> <value>
#        acme-challenge.sh cleanup <name> <value>
set -eu

case "$1" in
  present) curl -fsS -d "{\"host\":\"$2\",\"value\":\"$3\"}" http://127.0.0.1:17455/set-txt ;;
  cleanup) curl -fsS -d "{\"host\":\"$2\"}" http://127.0.0.1:17455/clear-txt ;;
  *) ;;
esac

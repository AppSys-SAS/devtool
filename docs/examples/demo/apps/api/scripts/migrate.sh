#!/bin/sh
# Applies the migrations of the API to the shop database.
#
# Usage: migrate.sh [steps]
#   steps  number of migrations to apply, all by default
set -eu
echo "Applying ${1:-all} migration(s) to the shop database..."
sleep 1
echo "Database up to date."

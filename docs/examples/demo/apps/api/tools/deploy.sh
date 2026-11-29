#!/bin/sh
# Pretends to deploy the API to an environment, after asking for a confirmation.
#
# Usage: deploy.sh <environment>
#   environment  staging or production
set -eu
printf 'Type the name of the environment to confirm the deployment to %s: ' "$1"
read -r answer
if [ "$answer" != "$1" ]; then
  echo "Cancelled."
  exit 1
fi
echo "Deploying to $1..."
sleep 2
echo "Deployed."

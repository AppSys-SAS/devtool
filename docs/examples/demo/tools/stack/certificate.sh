#!/bin/sh
# Issues a certificate for localhost and the hosts of the demo, signed by the certificate authority of the demo.
#
# Usage: certificate.sh <certificate> <key>
#        certificate.sh --names
#   certificate  file receiving the certificate
#   key          file receiving its private key
#   --names      prints the host names the certificate covers, one per line
set -eu

hosts='localhost issuer devtool.localhost app.localhost api.localhost s3.localhost issuer.localhost storefront.localhost storefront-feature-login.localhost cart.localhost'
if [ "$#" -eq 1 ] && [ "$1" = --names ]; then
  printf '%s\n' $hosts
  exit 0
fi
if [ "$#" -ne 2 ]; then
  echo 'Usage: certificate.sh <certificate> <key> | --names' >&2
  exit 2
fi
certificate=$1
key=$2
authority=$(CDPATH='' cd -- "$(dirname -- "$0")/../../data/certs" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Runs a command, showing what it writes on its error output only when it fails, and gives its exit code.
quiet() {
  status=0
  "$@" 2> "$work/stderr" || status=$?
  [ "$status" -eq 0 ] || cat "$work/stderr" >&2
  return "$status"
}

quiet openssl req -newkey rsa:2048 -nodes -subj /CN=localhost -keyout "$work/key.pem" -out "$work/request.csr"
names=IP:127.0.0.1
for host in $hosts; do
  names="$names,DNS:$host"
done
printf 'subjectAltName=%s\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n' "$names" > "$work/extensions"
quiet openssl x509 -req -in "$work/request.csr" -CA "$authority/ca.crt" -CAkey "$authority/ca.key" -CAcreateserial \
  -days 90 -extfile "$work/extensions" -out "$work/certificate.pem"
cp "$work/key.pem" "$key.next"
chmod 600 "$key.next"
cp "$work/certificate.pem" "$certificate.next"
mv "$key.next" "$key"
mv "$certificate.next" "$certificate"
echo "issued a certificate for $names, valid 90 days"

#!/bin/sh
# Prepares the demo in its data folder: certificates, keys and the local environment, then the
# containers and the data of every storage of the environment. Run it again at will: what exists is kept.
#
# Usage: setup.sh [certs]
#   certs  make the certificates, keys and local environment only, without Docker
set -eu

if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != certs ]; }; then
  echo 'Usage: setup.sh [certs]' >&2
  exit 2
fi
mode=${1:-}
demo=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
stack="$demo/tools/stack"
data="$demo/data"
certs="$data/certs"
keys="$data/keys"
remote="$data/remote"
initial="$stack/seed/environment"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Runs docker compose on the containers of the demo, whatever COMPOSE_PROJECT_NAME and COMPOSE_FILE say.
compose() {
  docker compose -p devtool-example -f "$stack/docker-compose.yml" "$@"
}

# Runs a command, showing what it writes on its error output only when it fails, and gives its exit code.
quiet() {
  status=0
  "$@" 2> "$work/stderr" || status=$?
  [ "$status" -eq 0 ] || cat "$work/stderr" >&2
  return "$status"
}

mkdir -p "$certs" "$keys" "$remote" "$data/cache" "$data/environment"
chmod 700 "$certs" "$keys"

constraints='critical,permitted;DNS:localhost,permitted;DNS:demo.test,permitted;DNS:issuer,permitted;IP:127.0.0.1/255.255.255.255,permitted;IP:::1/ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff,permitted;email:demo.test,permitted;URI:demo.test'
if [ ! -f "$certs/ca.crt" ] || [ ! -f "$certs/ca.key" ] || [ "$(cat "$certs/ca.constraints" 2> /dev/null)" != "$constraints" ]; then
  rm -f "$certs/ca.constraints" "$certs/localhost.crt" "$certs/demo.test.crt" "$certs/issuer.crt"
  quiet openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj '/CN=Devtool demo CA' \
    -keyout "$certs/ca.key.next" -out "$certs/ca.crt.next" \
    -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
    -addext "nameConstraints=$constraints"
  chmod 600 "$certs/ca.key.next"
  mv "$certs/ca.key.next" "$certs/ca.key"
  mv "$certs/ca.crt.next" "$certs/ca.crt"
  touch "$certs/mounts.renewed"
  printf '%s\n' "$constraints" > "$certs/ca.constraints.next"
  mv "$certs/ca.constraints.next" "$certs/ca.constraints"
fi
covers_every_host() {
  for host in $(sh "$stack/certificate.sh" --names); do
    openssl x509 -noout -in "$certs/localhost.crt" -checkhost "$host" 2> /dev/null | grep -q 'does match' || return 1
  done
}
if [ ! -f "$certs/localhost.crt" ] || ! covers_every_host; then
  sh "$stack/certificate.sh" "$certs/localhost.crt" "$certs/localhost.key"
fi
if [ ! -f "$certs/issuer.p12" ] || [ "$certs/issuer.crt" -nt "$certs/issuer.p12" ] \
  || ! openssl x509 -checkend 2592000 -noout -in "$certs/issuer.crt" > /dev/null 2>&1; then
  sh "$stack/certificate.sh" "$certs/issuer.crt" "$certs/issuer.key" > /dev/null
  quiet openssl pkcs12 -export -in "$certs/issuer.crt" -inkey "$certs/issuer.key" -out "$certs/issuer.p12.next" -passout pass:demo -name localhost
  rm -f "$certs/issuer.key"
  touch "$certs/mounts.renewed"
  mv "$certs/issuer.p12.next" "$certs/issuer.p12"
fi
if [ ! -f "$certs/demo.test.crt" ]; then
  printf 'subjectAltName=DNS:demo.test,DNS:web.demo.test,DNS:api.demo.test\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n' > "$certs/demo.test.ext"
  quiet openssl req -newkey rsa:2048 -nodes -subj /CN=demo.test -keyout "$certs/demo.test.key" -out "$certs/demo.test.csr"
  quiet openssl x509 -req -in "$certs/demo.test.csr" -CA "$certs/ca.crt" -CAkey "$certs/ca.key" -CAcreateserial -days 20 \
    -extfile "$certs/demo.test.ext" -out "$certs/demo.test.crt.next"
  rm -f "$certs/demo.test.csr" "$certs/demo.test.ext"
  mv "$certs/demo.test.crt.next" "$certs/demo.test.crt"
fi
if [ ! -f "$keys/sftp.pub" ]; then
  rm -f "$keys/sftp.next" "$keys/sftp.next.pub"
  quiet ssh-keygen -q -t ed25519 -N demo -C devtool-demo -f "$keys/sftp.next"
  mv "$keys/sftp.next" "$keys/sftp"
  touch "$certs/mounts.renewed"
  mv "$keys/sftp.next.pub" "$keys/sftp.pub"
fi
if ! cmp -s "$stack/issuer.json" "$data/issuer.json"; then
  cp "$stack/issuer.json" "$data/issuer.json.next"
  chmod 644 "$data/issuer.json.next"
  touch "$certs/mounts.renewed"
  mv "$data/issuer.json.next" "$data/issuer.json"
fi
if [ ! -f "$keys/environment.key" ]; then
  openssl rand -base64 32 > "$keys/environment.key.next"
  mv "$keys/environment.key.next" "$keys/environment.key"
fi
if [ ! -f "$data/owner" ]; then
  openssl rand -hex 16 > "$data/owner.next"
  mv "$data/owner.next" "$data/owner"
fi
chmod 644 "$certs/ca.crt" "$certs/localhost.crt" "$certs/demo.test.crt" "$certs/issuer.crt" "$certs/issuer.p12" "$keys/sftp.pub"
chmod 600 "$certs/ca.key" "$certs/localhost.key" "$certs/demo.test.key" "$keys/sftp" "$keys/environment.key"
if [ ! -f "$data/gitconfig" ]; then
  printf '[user]\n\tname = Devtool demo\n\temail = demo@example.dev\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n' > "$data/gitconfig.next"
  mv "$data/gitconfig.next" "$data/gitconfig"
fi

(cd "$initial" && find . -type f) | while read -r file; do
  if [ ! -e "$data/environment/$file" ]; then
    mkdir -p "$(dirname "$data/environment/$file")"
    cp "$initial/$file" "$data/environment/$file.next"
    mv "$data/environment/$file.next" "$data/environment/$file"
  fi
done

# The git repository of the shop and its worktree feature-login, each step done when it is missing, so that a setup
# stopped midway is completed by the next one.
shop="$data/shop"
shop_git() {
  env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR -u GIT_OBJECT_DIRECTORY -u GIT_PREFIX \
    GIT_CONFIG_GLOBAL="$data/gitconfig" GIT_CONFIG_NOSYSTEM=1 git -C "$shop" "$@"
}
mkdir -p "$shop/storefront"
[ -f "$shop/storefront/README.md" ] || printf '# Storefront\n' > "$shop/storefront/README.md"
[ -f "$shop/.gitignore" ] || printf '.env\n.worktrees/\n' > "$shop/.gitignore"
[ -d "$shop/.git" ] || quiet shop_git init -q -b main
if ! shop_git rev-parse -q --verify HEAD > /dev/null; then
  quiet shop_git add .gitignore storefront/README.md
  quiet shop_git commit -q -m 'Storefront of the demo'
fi
[ -f "$shop/storefront/.env" ] || printf 'CART_SECRET=demo\n' > "$shop/storefront/.env"
# The worktree counts as made once `git worktree add` succeeded. A worktree found without that mark, made by an
# older setup or by an add stopped midway, is kept: its missing tracked files are restored, none written over. A
# folder git cannot read as a worktree is never removed: the setup stops and says so.
feature="$shop/.worktrees/feature-login"
feature_made="$data/shop-feature-login.made"
feature_git() {
  env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR -u GIT_OBJECT_DIRECTORY -u GIT_PREFIX \
    GIT_CONFIG_GLOBAL="$data/gitconfig" GIT_CONFIG_NOSYSTEM=1 git -C "$feature" "$@"
}
if [ -d "$feature" ] && [ ! -f "$feature_made" ]; then
  if [ -f "$feature/.git" ] && feature_git rev-parse -q --verify HEAD > /dev/null 2>&1; then
    feature_index=$(feature_git rev-parse --path-format=absolute --git-path index)
    if [ ! -f "$feature_index" ] && [ -f "$feature_index.lock" ]; then
      echo "$feature_index.lock is left by a git command: remove it once no git command runs in $feature, then run the setup again" >&2
      exit 1
    fi
    [ -f "$feature_index" ] || quiet feature_git read-tree HEAD
    feature_git ls-files -z --deleted | feature_git checkout-index -z --stdin
    : > "$feature_made"
  else
    echo "$feature is not a worktree git can read: fix or remove it, then run the setup again" >&2
    exit 1
  fi
fi
if [ ! -d "$feature" ]; then
  rm -f "$feature_made"
  quiet shop_git worktree prune
  if shop_git rev-parse -q --verify refs/heads/feat/login > /dev/null; then
    quiet shop_git worktree add -q "$feature" feat/login
  else
    quiet shop_git worktree add -q "$feature" -b feat/login
  fi
  : > "$feature_made"
fi

[ "$mode" != certs ] || exit 0

docker info > /dev/null

# The containers are shared by every copy of the demo: unless they hold the data seeded for this copy,
# they start again from scratch.
fresh=''
seeded_for=''
[ -f "$data/seeded" ] || fresh=1
if docker container inspect devtool-example-sftp > /dev/null 2>&1; then
  seeded_for=$(docker cp devtool-example-sftp:/home/demo/.owner - 2> /dev/null | tar -xOf - 2> /dev/null) || seeded_for=''
fi
[ "$seeded_for" = "$(cat "$data/owner")" ] || fresh=1
if [ -n "$fresh" ]; then
  compose down -v --remove-orphans
  rm -f "$data/seeded" "$certs/mounts.renewed"
fi
compose up -d --wait --quiet-pull
if [ -f "$certs/mounts.renewed" ]; then
  compose up -d --wait --no-deps --force-recreate issuer cdn sftp
  rm -f "$certs/mounts.renewed"
fi
# The ACME authority of the demo forgets its accounts when it restarts: lego registers again.
rm -rf "$data/cache/acme"

if [ -f "$data/seeded" ]; then
  exit 0
fi

docker exec -i devtool-example-postgres psql -q -U demo -d shop -v ON_ERROR_STOP=1 < "$stack/seed/shop.sql"
docker exec -i devtool-example-mariadb mariadb -uroot -pdemo blog < "$stack/seed/blog.sql"
docker exec devtool-example-mongo mongosh --quiet --eval "$(cat "$stack/seed/mongo.js")" > /dev/null
docker exec devtool-example-redis redis-cli MSET session:ada '{"user":"ada"}' session:alan '{"user":"alan"}' cache:home '<h1>Home</h1>' > /dev/null

seed="$work/seed"

mkdir -p "$seed/uploads/avatars" "$seed/team/web"
printf '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#4f46e5"/></svg>\n' > "$seed/uploads/avatars/ada.svg"
printf 'Files of the uploads bucket, saved by the environment.\n' > "$seed/uploads/readme.txt"
sed 's/"light"/"dark"/' "$initial/web/settings.json" > "$seed/team/web/settings.json"
docker cp "$seed/uploads" devtool-example-s3:/tmp/uploads
docker cp "$seed/team" devtool-example-s3:/tmp/team
docker exec devtool-example-s3 sh -c 'mc alias set demo http://127.0.0.1:9000 demo-access demo-secret > /dev/null &&
  mc mb -p demo/uploads demo/environment > /dev/null &&
  mc cp -r /tmp/uploads/ demo/uploads > /dev/null && mc cp -r /tmp/team demo/environment > /dev/null'

mkdir -p "$seed/cdn/api" "$seed/cdn/handbook"
sed 's/Hello from the shared configuration/Hello from the copy on the CDN/' "$initial/api/config.yml" > "$seed/cdn/api/config.yml"
printf '# Welcome\n\nA file only the CDN holds: pull it to get it.\n' > "$seed/cdn/handbook/welcome.md"
docker cp "$seed/cdn/." devtool-example-cdn:/data
docker exec -u root devtool-example-cdn chown -R node:node /data

mkdir -p "$seed/sftp/api"
sed 's/workers = 2/workers = 4/' "$initial/api/app.toml" > "$seed/sftp/api/app.toml"
docker cp "$seed/sftp/." devtool-example-sftp:/home/demo/environment
docker exec devtool-example-sftp chown -R demo:users /home/demo/environment

GIT_CONFIG_GLOBAL="$data/gitconfig"
export GIT_CONFIG_GLOBAL
git init -q --bare "$remote/environment.git"
if ! git --git-dir="$remote/environment.git" rev-parse -q --verify refs/heads/main > /dev/null; then
  quiet git clone -q "$remote/environment.git" "$seed/git"
  mkdir -p "$seed/git/environment/web"
  sed 's/<feature name="beta-banner">false/<feature name="beta-banner">true/' "$initial/web/flags.xml" > "$seed/git/environment/web/flags.xml"
  printf '# Environment of the team\n\nThe devtool stores its files under environment/.\n' > "$seed/git/README.md"
  git -C "$seed/git" add README.md environment/web/flags.xml
  git -C "$seed/git" commit -q -m 'Share the feature flags of the front'
  git -C "$seed/git" push -q origin HEAD:main
fi

mkdir -p "$remote/shelf" "$remote/archive/samples"
quiet dd if=/dev/urandom of="$remote/archive/samples/large.bin" bs=1048576 count=64

docker cp devtool-example-pebble:/test/certs/pebble.minica.pem "$certs/pebble-ca.pem"

docker exec -i devtool-example-sftp sh -c 'cat > /home/demo/.owner' < "$data/owner"
touch "$data/seeded"

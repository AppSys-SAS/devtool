# Devtool demo

A workspace that shows every feature of the devtool: two hello world apps behind its load balancer,
commands and scripts, files and agent skills, pull requests and issues, agent permissions, certificates,
a local DNS, and an environment shared through five kinds of backends. Everything runs on this machine:
the demo writes in this folder and in the containers and volumes of the Docker project
`devtool-example`, never in `~/.config` or `~/.cache`.

## Prerequisites

- Docker, with Docker Compose (Podman works too)
- Node.js 24 or later
- `git`, `curl`, `openssl` and `ssh-keygen`, present on macOS and most Linux distributions
- Optional: the GitHub CLI signed in (`gh auth login`), so the pull requests and issues can be read

## Start

```bash
npm install
npm start
```

`npm start` makes the certificates and keys of the demo, starts its containers, fills them, then starts
the devtool, whose interface is on `http://127.0.0.1:17730`. The first start downloads the images and
builds the files server of the `cdn` backend from the main branch of the devtool repository
(`docs/examples/cdn-server`), which takes a few minutes; the next ones take seconds and download nothing.

On a first start, the backends hold only a few files: the dumps of the databases, buckets and Redis
are made by your first push. Sign in, select them on the Environment page and push them.

Where the demo keeps what it creates:

- `data/`: certificates and keys, the cache of the devtool, the local environment, the copies held by
  the `git` and `scripts` backends, and the folders the restore buttons create;
- `devtool/session.json` and `devtool/sync.json`: your sign-in and the record of what was synchronized;
- the containers and volumes of the Docker project `devtool-example`: the databases, and the copies
  held by the `cdn`, `s3` and `sftp` backends. Every copy of the demo shares them: starting another
  copy starts them again from scratch;
- the configuration in `devtool/`, when you reorder the sidebar or change the permissions of the
  agents from the interface.

### Sign in

The sidebar shows a **Sign in** button. It opens the sign-in page of the demo issuer, a test server
running in Docker: type any user name and confirm. You get the groups `developers` and `leads`, which
the environment needs to pull and push. `npm run devtool -- login` does the same from a terminal.

### Trust the certificate authority of the demo

The devtool on `devtool.localhost`, the sign-in page, and `app`, `api` and `s3.localhost` are served over
HTTPS with certificates signed by a certificate authority the demo creates, `data/certs/ca.crt`. This
authority only signs certificates for the names `localhost`, `*.localhost`, `demo.test`, `*.demo.test`,
`issuer` and `*.issuer`, the addresses `127.0.0.1` and `::1`, and the e-mail addresses and URIs of `demo.test`: a
certificate it signed for any other name or address is refused even once you trust it. Your browser
warns about these hosts until you trust it:

- accept the warning once per host, or
- on macOS, trust it for HTTPS only,
  `sudo security add-trusted-cert -d -r trustRoot -p ssl -k /Library/Keychains/System.keychain data/certs/ca.crt`,
  and remove it from Keychain Access once you are done with the demo.

`secure.localhost` keeps its warning whatever you trust: it serves the certificate of its own server.
`*.demo.test` starts with a certificate of the demo authority; once lego renews it, it serves one issued
by the local ACME authority, whose certificate authority changes each time its container starts, and
warns again. With `DEMO_SKIP_ACME` set, lego never runs and the certificate of the demo authority stays.

The devtool itself trusts `data/certs/ca.crt` already: `npm start` gives it to Node.js with
`NODE_EXTRA_CA_CERTS`, read when the devtool starts. `npm start` makes a new authority when the one in
`data/certs` was made by an older version of the demo, or lost its key: restart a devtool that was
running, and trust the new authority again where you trusted the old one.

## What to look at

| Page | What it shows |
|---|---|
| **Setup to finish** (the window of the first start) | The bootstrap: the local settings of the API, asked in a dialog, and a tool installed in a terminal, each proposed while its check fails; a third entry runs without asking. Remove `data/setup` and restart the devtool to see it again |
| **Server** (the home page) | Configuration warnings (none), where each entry of the bootstrap stands, the order of the sidebar sections by drag and drop, and the two certificates with their **Renew** button: `localhost` renewed by a script, `demo.test` by lego from the local ACME authority |
| **Apps** section | Its play button starts the API (two instances) and the front together; the pull requests of `vuejs/core` as a row, the issues of the devtool repository and the guide of the demo as icons |
| **API** project | Commands with every kind of input (buttons, list, checkbox, text), inputs asked in a dialog, in the row or on the page of the command, a command asking a question in a dialog, one answered on its own, value blocks read from files, from a command and from your sign-in, masked in the terminal; the scripts of `scripts/` and `tools/`, described by their header |
| **Front** project | The front served by the load balancer, embedded, and its public files, hidden ones included |
| **Legacy app**, **Playground** | A missing project and a missing section, each with a button creating it |
| **Tools** section | The containers of the demo, the agent skills of the team in their editor, the handbook in Markdown with its preview |
| **Environment** | Configuration files, databases, buckets and Redis on `cdn`, `s3`, `sftp`, `git` and `scripts` backends: pulls and pushes with their progress, a file of unknown size, copies that differ from their backend, encrypted items, tables to choose, restores |
| **Configs** | The configuration files of the environment, with a personal `.local.yml` override for each YAML file but `secrets/payments.yml`, which `local: false` keeps without one |
| **Agents** (robot icon) | How to connect an agent, the requests waiting for you, the history, the grants, and the effective permission of every action; the shell rules allow exact command lines only, since a pattern ending in `*` would also allow `git status; rm -rf ~` |

The services:

| Address | Serves |
|---|---|
| `https://app.localhost:17731` | the front, calling the API on `/api` of the same host |
| `https://api.localhost:17731/hello` | the API, shared between its two instances |
| `https://s3.localhost:17731` | the console of the S3 storage (`demo-access` / `demo-secret`) |
| `https://secure.localhost:17731` | a server keeping its own certificate, reached through a passthrough rule |
| `https://web.demo.test:17731` | the front again, under the certificate renewed by lego; `demo.test` resolves through the DNS of the devtool, `dig @127.0.0.1 -p 17753 web.demo.test` |

Agents connect to `http://127.0.0.1:17730/mcp`. The **Agents** page gives the command or the file for
yours. It registers the demo as `devtool-demo` for your user, **outside this folder**: in
`~/.claude.json` for Claude Code, `~/.codex/config.toml` for Codex. Remove it once you are done with the
demo, with `claude mcp remove --scope user devtool-demo`, `codex mcp remove devtool-demo`, or the
matching command or file of your agent.

## Read a secret from 1Password

The **Read from 1Password** command of the API reads `op://Demo/API/token` with the 1Password CLI. It is
skipped unless you opt in, so the demo never calls `op` by itself. To try it, create that item in your
1Password, then start the demo with `DEMO_1PASSWORD` set to your account, its sign-in address or its ID:

```bash
DEMO_1PASSWORD=<account>.1password.com npm start
```

## Command line

`npm run devtool -- <command>` runs the devtool on the configuration of the demo; `--silent` keeps the
lines of npm out of what a command prints:

```bash
npm run devtool -- env pull --yes
npm run devtool -- env push api/config.yml
npm run --silent devtool -- env file pull handbook/welcome.md -
npm run devtool -- cert renew
```

`npm run devtool -- skills sync` installs the agent skills of the devtool **outside this folder**, in the
skill folders of your agents (`~/.agents`, `~/.claude`...). Skip it unless you want them there.

## Stop and start again

```bash
npm run stop
```

stops the containers and keeps their data. `npm run reset` removes the containers and their volumes,
`data/`, your sign-in and the synchronization record; the configuration in `devtool/` keeps the changes
made from the interface. The images stay: remove them with `docker image rm` once you are done with the
demo.

## Ports

The ports are in the range 17000-17999, so the demo runs next to your own devtool. The containers
listen on `127.0.0.1` only; the load balancer and the DNS of the devtool listen on every interface but
answer this machine only:

| Port | Service |
|---|---|
| 17730, 17731, 17732 | devtool interface, load balancer, sign-in callback |
| 17753 | DNS of the devtool |
| 17780 | demo issuer |
| 17710 | files server of the `cdn` backend |
| 17900, 17901 | S3 storage and its console |
| 17222 | SFTP server |
| 17432, 17306, 17017, 17379 | PostgreSQL, MariaDB, MongoDB, Redis |
| 17400, 17453, 17455 | ACME authority, its DNS, its management API |
| 17443 | server keeping its own certificate |
| 17801, 17802, 17803 | API, front, second API instance |

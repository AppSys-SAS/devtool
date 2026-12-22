---
description: A complete workspace showing every feature of the devtool, running entirely in its own folder with Docker.
---

# Complete demo

A workspace that uses every setting of the devtool, to try it before writing your own configuration, or
to see a feature at work next to its configuration. Two hello world apps run behind the load balancer,
the environment is shared through five kinds of backends, agents connect to the MCP server, and the
certificates are renewed by a script and by a real ACME authority running locally.

Nothing is written in `~/.config` or `~/.cache`. The configuration, your sign-in and the record of what
was synchronized stay in `devtool/`; the certificates, keys, cache and local environment in `data/`; the
databases and the copies of the `cdn`, `s3` and `sftp` backends in the containers and volumes of the
Docker project `devtool-example`.

[Download the demo](/devtool/examples/demo.zip){target="_self" download}

## Run it

You need Docker with Docker Compose (Podman works too), Node.js 24 or later, `git`, `curl`, `openssl`
and `ssh-keygen`. The GitHub CLI signed in (`gh auth login`) lets the pull requests and issues be read.

```bash
npm install
npm start
```

`npm start` makes the certificates and keys of the demo, starts its containers, fills them, then starts
the devtool, whose interface is on `http://127.0.0.1:17730`. Sign in from the sidebar with any user
name: the identity provider of the demo is a test server accepting everyone. `npm run stop` stops the
containers, `npm run reset` removes them with their volumes, `data/`, your sign-in and the
synchronization record; the images stay.

The first start downloads the images and builds the files server of the `cdn` backend from the main
branch of the devtool repository, which takes a few minutes.

The [README](#the-files) explains how to trust the certificate authority of the demo, the opt-in 1Password
command and every port, all of them between 17000 and 17999 so that the demo runs next to your own
devtool.

## What it covers

<demo-screenshot name="environment" alt="The Environment page of the demo, its items on five kinds of backends" />

| Feature | Where to see it | Documentation |
|---|---|---|
| Files, includes, personal file, paths, variables | `devtool/config.yml` includes `projects/*.yml`; `config.local.yml` holds the workspace and the personal settings; the home page shows no warning | [Files and merging](/configuration/overview) |
| Name, icon, ports, cache, shell, notifications | the tab title and icon; the cache in `data/cache` | [The devtool](/configuration/devtool) |
| Sidebar | Environment, Configs and sign-in links, the root integrations as an icon and a row, sections in manual order, icons and lines of sections and projects, the Sidebar card in the Server settings of the home page | [The devtool](/configuration/devtool), [Sections](/configuration/sections) |
| Home page | what needs attention, what runs but the stack, the tools with a command of the stack, the pull requests of `vuejs/core` ready to merge or in draft, five at most, and the issues of the person | [The home page](/configuration/devtool#the-home-page) |
| Sections | Apps (started and stopped from its header), Shop (never folded), Tools, Playground (missing, with a button creating it), Uncategorized; each folds, remembered by the browser | [Sections](/configuration/sections) |
| Worktrees | the Shop section: `data/shop` is a git repository with the worktree `feature-login`; its menu switches to it, the storefront runs there on a port of its own at `storefront-feature-login.localhost`, `cart.localhost` stays with the section until the worktree serves it, and the local file `storefront/.env` is copied on demand | [Worktrees](/configuration/worktrees) |
| Ports and variables | the storefront names its port `http` once, its hosts with `%{ADT:WORKTREE:-}`, its branch and folders with `%{ADT:BRANCH}`, `%{ADT:DIR}` and `%{ADT:ROOT}` | [Variables](/configuration/overview#variables) |
| Projects | the main command of each project, a missing project with a button creating it, environment variables inherited by the commands | [Projects](/configuration/projects) |
| Commands and their inputs | the API project: choices as buttons and as a list, checkbox, text, inline forms, inputs on the page of the command, a command asking a question in a dialog, a detached command, a shell | [Commands and scripts](/configuration/commands) |
| Scripts | the Scripts card of the API: `scripts/` and `tools/`, described by their header, filtered by name | [Commands and scripts](/configuration/commands) |
| Automation and value blocks | `unless`, `answers`, values read from files, from a command and from your sign-in, masked in the terminal; an opt-in command reading 1Password | [Automation](/configuration/automation) |
| Services | `app.localhost`, `api.localhost` (two instances in turn, with headers and cookies added to its requests), `s3.localhost`, `web.demo.test`, on the load balancer | [Services](/configuration/services) |
| Certificates | the Certificates card: `localhost` renewed by a script, `demo.test` renewed by lego from the local ACME authority; `npm run devtool -- cert renew` | [Certificates](/configuration/certificates) |
| Passthrough and DNS | `secure.localhost` keeps its own certificate; `dig @127.0.0.1 -p 17753 web.demo.test` | [Network and DNS](/configuration/network) |
| Sign-in | the sign-in state of the sidebar, `npm run devtool -- login`, the groups used by the environment | [Sign-in](/configuration/auth) |
| Folders of files | the Config folder of the API, the public files of the front (hidden ones shown), the handbook with its Markdown preview | [Files](/configuration/files) |
| Agent skills | the skill editor of the Tools section; skills served over MCP by name and by pattern, every skill by another folder | [Agent skills](/agents/skills) |
| Integrations | web pages at the root (all on the home page), on the Apps section and on projects; pull requests of `vuejs/core`, issues of the devtool repository | [Integrations](/configuration/integrations) |
| Coding agents | Review, analyze and fix buttons, the agent chooser, prompts of their own | [Coding agents](/agents/coding-agents) |
| Agent permissions | the Agents page: levels by category, section, project, command and item, clients and shell rules, requests, history, grants, edit mode | [Agent permissions](/configuration/mcp), [MCP server](/agents/mcp-server) |
| Environment | the Environment page grouped by type: files, databases (PostgreSQL, MariaDB, MongoDB, devtool and native formats), buckets and Redis, pulls on a schedule | [Environment](/configuration/environment/) |
| Backends | `cdn` (the [CDN server example](/examples/cdn-server)), `s3`, two `sftp` (password, key), `git`, two `scripts`: `shelf`, writable, sized and encrypted, and `archive`, read-only, slow and without sizes | [Backends](/configuration/environment/backends) |
| Encryption | a backend key, a backend password, item passwords, rules by path, a password typed in a dialog | [Encryption](/configuration/environment/encryption) |
| Who may pull and push | groups on backends and items, a backend refusing every push | [Environment](/configuration/environment/) |
| Command line | `npm run devtool -- <command>`: `env pull`, `env push`, `env file`, `cert renew`, `login` | [CLI](/reference/cli) |

A test of the repository checks that the configuration of the demo uses every key of the
[configuration schema](/configuration/reference) at least once, and that the devtool loads it without a
warning.

## Screenshots

Every screenshot of this documentation is taken from the demo, in the light and the dark theme, by
`pnpm build && pnpm screenshots` at the root of the repository. It runs a fresh copy of the demo in
`/tmp/devtool-demo` and starts the containers of the demo from scratch: they are shared by every copy
of the demo, so any other copy loses the data of its containers.

### Home page and projects

<demo-screenshot name="server" alt="The home page: what needs attention, what runs, the tools and the pull requests, above the settings of the server" />
<demo-screenshot name="certificates" alt="The Certificates card of the home page, one certificate renewed on its own, the other by its button" />
<demo-screenshot name="project" alt="A project: its main command in a terminal, its services and commands next to it" />
<demo-screenshot name="command-dialog" alt="The dialog of a command asking for its inputs: buttons, a dropdown, a checkbox and a text" />
<demo-screenshot name="command-page" alt="A command with form: page, its input asked on its own page" />
<demo-screenshot name="scripts" alt="The Scripts card of a project, each script described by its header" />
<demo-screenshot name="terminal" alt="A terminal printing values read from the sign-in, masked" />

### Worktrees

<demo-screenshot name="worktrees" alt="The worktree menu of a section header, the folder of the section and its worktree feature-login" />
<demo-screenshot name="worktree-project" alt="A project in the worktree feature-login, running on its own port and host, serving a shared host" />
<demo-screenshot name="worktree-files" alt="The local files a worktree is missing, listed before they are copied" />

### Files and integrations

<demo-screenshot name="markdown" alt="A folder of files, a Markdown file and its preview" />
<demo-screenshot name="skills" alt="The editor of agent skills, a skill shown as a form" />
<demo-screenshot name="pull-requests" alt="The open pull requests of a repository, with their filters" />
<demo-screenshot name="pull-request" alt="A pull request opened in the devtool, with its Review button" />
<demo-screenshot name="agent-chooser" alt="The choice of the agent reviewing a pull request" />

### Environment

<demo-screenshot name="environment-tables" alt="A database of the Environment page, some of its tables chosen" />
<demo-screenshot name="environment-password" alt="The dialog asking the password of a file during a push" />
<demo-screenshot name="configs" alt="The Configs page, a personal .local.yml override open" />

### Agents

<demo-screenshot name="agents-connection" alt="The Connection tab of the Agents page, with the setup of an agent" />
<demo-screenshot name="agents-request" alt="A request of an agent waiting for your answer on the Agents page" />
<demo-screenshot name="agents-history" alt="The history of the calls of the agents" />
<demo-screenshot name="agents-grants" alt="The grants given to agents for their session or always" />
<demo-screenshot name="agents-permissions" alt="The effective permission of every action, in the edit mode" />

## The files

::: code-group

<<< @/examples/demo/README.md

<<< @/examples/demo/package.json

<<< @/examples/demo/devtool/config.yml

<<< @/examples/demo/devtool/projects/apps.yml

<<< @/examples/demo/devtool/projects/tools.yml

<<< @/examples/demo/devtool/config.local.yml

<<< @/examples/demo/tools/stack/docker-compose.yml

<<< @/examples/demo/tools/stack/setup.sh

:::

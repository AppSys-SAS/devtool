---
description: Run the projects of every git worktree next to those of your main folder, each on ports and hosts of its own.
---

# Worktrees

A git worktree is a second working copy of a repository, on another branch, in another folder: you, or a
coding agent, work on a feature there while the main folder stays on its own branch. The devtool runs the
projects of each worktree next to those of the main folder: same commands, same services, each worktree on
ports and hosts of its own, so two branches of an API run at the same time.

## Offer the worktrees of a section

```yaml [config.yml]
sections:
  acme:
    path: acme
    worktrees: true
projects:
  api:
    section: acme
    ports: { http: 3000 }
    commands:
      dev: { args: [ pnpm, dev ], env: { PORT: "%{ADT:PORT:http}" } }
    services:
      api: { host: "api%{ADT:WORKTREE:-}.example.dev", target: "%{ADT:PORT:http}" }
```

The devtool lists the worktrees of the repository of each project of the section, with
`git worktree list`, and makes a copy of the section in each of them:

- the copy holds the projects of that repository, each in its folder in the worktree;
- each project of the copy gets its own ports, the hosts its variables build, and the settings, commands
  and permissions of the project itself;
- a worktree created or removed while the devtool runs shows or goes at once, and its copy follows what
  git checks out in it, such as its first files, another branch or a pull: its branch and projects change
  once git is done. A pull or reset that keeps the branch is seen through the reflog of the worktree: with
  `core.logAllRefUpdates=false`, reload the configuration after one.

The folder of the section is the one your configuration names: it is never listed as a worktree of its own.
A project in no git repository, or whose folder is missing from a worktree (a project another branch adds
or removes), has no copy there.

### Several sections in one repository

The projects of a monorepo are often spread over several sections. Their worktrees are those of the
repository, whatever the section: every section of the repository declaring `worktrees` gets a copy in each
worktree, and the sidebar switches them together. A project with a git repository of its own, such as a
repository cloned inside another one, has the worktrees of its own repository.

### Leave a project out

A project every worktree shares, such as a stack of databases run by Docker, stays out of the worktrees
with `worktrees: false`:

```yaml [config.yml]
projects:
  stack:
    section: acme
    worktrees: false
    commands:
      up: { args: [ docker, compose, up ] }
```

## Ports

A project declares its ports by name, and its settings name them with `%{ADT:PORT:<name>}`. In the folder
of the section, a port is the one written. In a worktree, the devtool gives it a free port of
`adt.worktrees.ports`, kept while the worktree exists, so a restart finds the same port.

```yaml [config.yml]
adt:
  worktrees:
    ports: 20000-29999
```

The app must take its port from what the devtool passes: an argument, such as `--port`, or a variable of its
environment, such as `PORT`. An app reading its port from its own configuration only listens on the same port
in every worktree: two copies cannot run at once, and the hosts of a worktree reach the wrong one.

A project left without a port, the range being full, is left out of that worktree, with a warning.

## Hosts

The hosts of a worktree are built by the variable `%{ADT:WORKTREE:<prefix>:<suffix>}`: empty in the folder of
the section, the prefix, the name of the worktree and the suffix in a worktree. You choose the form:

| Host | Folder of the section | Worktree `feature-login` |
|---|---|---|
| `api%{ADT:WORKTREE:-}.example.dev` | `api.example.dev` | `api-feature-login.example.dev` |
| `%{ADT:WORKTREE::-}api.example.dev` | `api.example.dev` | `feature-login-api.example.dev` |
| `api%{ADT:WORKTREE:.}.example.dev` | `api.example.dev` | `api.feature-login.example.dev` |

The name of a worktree is the name of its folder, made a host label: lower-case letters, digits and dashes.

### Keep the host of the section too

Browsers, mobile apps, OAuth redirects and cookies often know a single host. `%{ADT:WORKTREE_SHARED:<prefix>:<suffix>}`
builds the same hosts as `%{ADT:WORKTREE}`, and in a worktree keeps the host of the section as a
[shared host](#serve-the-hosts-of-the-section-from-a-worktree) of the service: the section serves it until the
worktree does.

```yaml [config.yml]
projects:
  api:
    section: acme
    ports: { http: 3000 }
    services:
      api: { host: "api%{ADT:WORKTREE_SHARED:-}.example.dev", target: "%{ADT:PORT:http}" }
```

| | Folder of the section | Worktree `feature-login` |
|---|---|---|
| Hosts of the service | `api.example.dev` | `api-feature-login.example.dev`, then `api.example.dev`, shared |
| `%{ADT:HOST:api}`, `%{ADT:URL:api}` | `api.example.dev` | `api-feature-login.example.dev` |

Outside the hosts of services, it gives what `%{ADT:WORKTREE}` gives.

::: warning Certificates cover one level
A certificate for `*.example.dev` serves `api-feature-login.example.dev`, not `api.feature-login.example.dev`.
Prefer a separator keeping the hosts at the level your certificate covers, or add the names to it. The
[local DNS](/configuration/network#the-local-dns) answers `*.example.dev` at any depth.
:::

## Services calling each other

The projects of a worktree reach each other through variables, replaced in the worktree by the hosts and
ports of its own copies:

```yaml [config.yml]
projects:
  web:
    section: acme
    commands:
      dev:
        args: [ pnpm, dev ]
        env:
          API_URL: "%{ADT:URL:api}"
          API_HOST: "%{ADT:HOST:api}"
          API_PORT: "%{ADT:PORT:api:http}"
```

The app must read them: a URL written in its own configuration file keeps calling the main folder. For
those apps, a worktree can serve the hosts of the section itself.

## Choose where a dependency comes from

Each variable naming another project is a dependency of the project: the folder of that project
(`%{ADT:DIR:<project>}`), one of its ports (`%{ADT:PORT:<project>:<name>}`), or the hosts of one of its services
(`%{ADT:HOST:<project>:<service>}` and `%{ADT:URL:<project>:<service>}`, one dependency for both). By default, its
value comes from the copy of that project in the same worktree, or from the folder of the section when the worktree
holds no copy of it.

The page of a project lists its dependencies in the **Dependencies** tab of its panel, with the value each one gives,
and lets you take it from somewhere else: `base`, the folder of the section, or any worktree holding a copy of the
project. The choice holds for that project, in that place, for that dependency only: another project taking the same
value keeps its own. It works both ways: `web` in a worktree can call the `api` of the section, and `web` in the
section can call the `api` of a worktree.

The menu at the top of the tab changes every dependency of the project at once, and the one next to **From** those
taken from that project, when it gives several. Each worktree tells how many of them it can give, such as `8 of 12`:
the others stay as they are. The menu shows `mixed` when they come from different places, and **Reset to default**
forgets the choices made.

Say `web`, in the worktree `feature-login`, must call the `balancer` of the section while `balancer` has a copy
in `feature-login` too: on the page of `web` in `feature-login`, take `balancer · service balancer` from `base`.
Unlike [serving a shared host](#serve-the-hosts-of-the-section-from-a-worktree), the other projects keep their
values: only the settings of `web` change, the targets of its own services included, so a host of `web` whose
target names a port of `balancer` reaches the copy chosen. The hosts of the services of `web` never change: they
keep the values of its own place.

A command running already keeps the values it was started with: its terminal tells you the configuration gives
it others, and restarting it takes them. The choices are kept in `worktrees.json`, and forgotten with the worktree
they were made in or name. A worktree chosen that no longer holds a copy of the project shows under the
dependency, the default value being used, and **Reset** forgets the choice.

## Serve the hosts of the section from a worktree

A host written without `%{ADT:WORKTREE}`, or the host of the section a host written with
`%{ADT:WORKTREE_SHARED}` keeps, is shared: the folder of the section and every worktree declare it. Each shared
host is served by the section until you choose a worktree to serve it, in the page of the project in that worktree:
**Serve here**, on the row of the host, serves that host alone; **Serve every shared host here**, under the
services, serves every shared host of the project. The worktree menu of the sidebar serves every shared host of
the worktree.

Say two apps call each other at `ws.example.dev` and `balancer.example.dev`, written in their own
configuration files. Serve both hosts from the worktree `feature-login`: the apps of the worktree, and your
browser, now reach the copies of that worktree, without changing the apps. **Give back** returns a host to the
section, **Give the shared hosts back** every host the worktree serves; a worktree removed gives them back on its
own.

## Local files

A worktree holds what git tracks, not the files git ignores, such as a `.env` or a local configuration file:
the apps of a new worktree often cannot start without them. List them in `worktrees.copy`, relative to the
root of the repository:

```yaml [config.yml]
sections:
  acme:
    path: acme
    worktrees:
      copy: [ "services/*/.env", "services/*/config/settings.local.js" ]
```

**Copy the local files**, in the worktree menu of the sidebar, lists the files a worktree is missing, then
copies each one from the same place in the working tree holding the folder of the section, the patterns
read from the root of that repository, not from the folder of the section. Each section copies the files its
own `worktrees.copy` lists. A file already in the worktree is never written over, links and files reached
through a linked folder are never copied, and nothing is written outside the worktree. An agent copying them
is refused, and the copy undone, when a copied file would become a file the configuration is read from.

<demo-screenshot name="worktree-files" alt="The local files a worktree is missing, listed before they are copied" />

## In the sidebar

The header of a section offering worktrees shows a menu, `base` until you choose a worktree. Choosing one
shows the projects of the section in that worktree; the sections of the same repository switch with it, and
the choice is remembered. Each worktree, and the folder of the section, keeps the last page of a section, a project
or a terminal opened in it: choosing it again opens that page, or its project, else its section, once the page is
gone. A terminal of a project running in the folder of a worktree belongs to that worktree, shown only while it is
chosen; the button with stacked sheets, at the bottom of the sidebar, shows the terminals of every worktree at once,
a project running in another one listed under itself with the name of that worktree beside it, `base` for the folder
of the section.
A green dot on the menu tells another worktree, or the folder of the section, runs a command.

<demo-screenshot name="worktrees" alt="The worktree menu of a section header, the folder of the section and its worktree feature-login" />

While the folder of the section shows, a project running in worktrees shows how many, unless the terminals of every
worktree are listed, and a project whose host a worktree serves shows it too. Opening the page of a copy shows its worktree, its ports and its
shared hosts. `adt.sidebar.worktrees: false` hides the menu.

<demo-screenshot name="worktree-project" alt="A project in the worktree feature-login, running on its own port and host, serving a shared host" />

## Remove a worktree

**Remove the worktree…**, in the worktree menu of the sidebar, first tells what would be lost: the changes it holds
that no commit has (files changed, added, removed or not tracked), or that nothing is uncommitted, the files git
ignores in it, such as a `.env`, and the commands running in it. Once you confirm, the window closes and the removal
goes on behind: the card of the worktree on the Git page shows it running, then why it failed if it did. The commands
of the worktree are stopped and their terminals closed, then git removes its folder, what it holds included. Its branch and the
commits of the branch are kept. A command run `detached` is handed to the system like a process started by hand:
the devtool never stops it, and stop it yourself if it still runs in the worktree.

A worktree removed outside the devtool, with `git worktree remove`, leaves the sidebar too, and the commands
running in it are stopped and their terminals closed. A worktree folder deleted by hand leaves the sidebar the next
time the configuration is read.

## Coding agents

The MCP server lists the copies of the sections as `<section>@<worktree>`, with the folder of their worktree:
an agent working in a worktree finds its own copy by its folder, then runs its commands, reads its terminals
and learns its URLs like those of any section. `copy_worktree_files` copies the local files of a worktree and
`serve_from` chooses who serves the shared hosts of a service, every one or those it names, each asking you first as the
[permissions](/configuration/mcp) of the section say. `serve_from` answers `applied: true` once the load
balancer of the devtool serves the change, and `false` when a load balancer running in another process is to
apply it as it reads it. `list_projects` gives the dependencies of each project, and `choose_dependency` chooses
where one comes from, asking you first like `serve_from`.

## Things to know

- Databases, caches and queues the projects use are shared by every worktree unless their names vary, such
  as `"app%{ADT:WORKTREE:_}"`: a migration run in a worktree changes the data of every other one.
- Apps checking the origin of requests (OAuth redirects, CORS, trusted origins) may refuse the hosts of a
  worktree until you allow them, or until the worktree serves the host of the section, kept with
  `%{ADT:WORKTREE_SHARED}`.
- The settings of a copy are those of the configuration the devtool reads: a project only declared on the
  branch of a worktree has no copy until that configuration declares it.
- The pull requests and issues of a project stay with the project itself, not its copies.

## Reference

| Key | Type | Default | Description |
|---|---|---|---|
| `sections.<slug>.worktrees` | `true`, `false` or `{ copy }` | `false` | Copies of the section in the worktrees of the repositories of its projects. |
| `sections.<slug>.worktrees.copy` | list of globs | none | Local files copied on demand to a worktree, relative to the root of the repository. |
| `projects.<slug>.worktrees` | `false` | | Leaves the project out of the worktrees. |
| `projects.<slug>.ports.<name>` | port | none | A port of the project, a free one of `adt.worktrees.ports` in a worktree. |
| `adt.worktrees.ports` | `<from>-<to>` | `20000-29999` | Ports given to the worktrees. |
| `adt.sidebar.worktrees` | boolean | `true` | The worktree menu of the sections. |

The ports given are kept in `worktrees.json` of the configuration folder, with the worktree serving each
shared host and the copies chosen for dependencies; a worktree chosen for every host of a service at once, as older versions kept it, is forgotten: serve
those hosts again. Devtools sharing the folder change it in turn through `worktrees.json.lock`: a change that cannot
write the file, or finds the lock held for more than 5 seconds, fails and names the file; remove a lock no running
devtool holds.

### Warnings

- `projects[<section>].worktrees: must be true, false or { copy: [ <patterns> ] }`
- `projects[<section>].worktrees.copy: "<pattern>" <problem>, it is left out`
- `projects[<section>].directories[<project>].worktrees: must be false, leaving the project out of the worktrees, or true`
- `projects[<section>].directories[<project>]: no port of adt.worktrees.ports is left for the worktree <name>, the project is left out of it`
- `projects[<section>].worktrees: the worktrees of <folder> cannot be listed: <error>`
- `git: cannot tell where folders sit in git, their worktrees, branch and root are left out: <error>`
- `adt.worktrees.ports: must be <from>-<to>, ports between 1 and 65535, 20000-29999 is used`
- `adt.worktrees: the ports of the worktrees cannot be given, those given before are used: <error>`
- `projects[<section>].directories[<project>]: no port is given yet for the worktree <name>, the project is left out of it`
- `adt.worktrees: the hosts served by worktrees cannot be read: <error>`
- `projects[<copy>].directories[<project>].services[<service>]: <host> is a host of another service of the sections, the worktree does not serve it and what calls it reaches that service`

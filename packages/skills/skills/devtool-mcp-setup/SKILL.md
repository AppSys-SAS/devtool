---
name: devtool-mcp-setup
description: Connects a coding agent to the MCP server of the devtool (a local development environment running terminals, commands, scripts, a load balancer and files) and configures what agents may do in it with adt.mcp. Use when the devtool tools are missing, when a devtool call is refused, or when the user asks to allow, restrict or review what agents can do in the devtool.
---

# Devtool MCP server: connection and permissions

The devtool server (`devtool server`) exposes an MCP server over Streamable HTTP at
`http://127.0.0.1:<adt.ports.server>/mcp` (port 6730 by default). It only answers this machine; requests
relayed by its load balancer or sent by web pages of other hosts are refused.

## Connect an agent

1. The server must be enabled in the devtool configuration (`config.yml` or `config.local.yml` of the
   configuration folder, `~/.config/appsys/devtool` by default):

   ```yaml
   adt:
     mcp:
       enabled: true
   ```

   The devtool reloads its configuration from the reload button of its sidebar; nothing else restarts.
2. Declare the server to the agent, as a Streamable HTTP server named after `adt.name` (`appsys-devtool`
   by default; replace 6730 by `adt.ports.server` when it is changed); see
   [Agent configurations](#agent-configurations).
3. The first tool call of a new agent opens a request in the devtool interface ("New client"): the user
   accepts it for the session or always. The interface must be open in a browser, otherwise the call is
   refused with "no devtool interface is open". The request shows the name the agent gives: add it to
   `adt.mcp.clients.allow` to accept that agent without asking.

## Agent configurations

Each one declares the server for every project of the user, under the default `adt.name`. The
Connection tab of the Agents page gives the same configurations, with the name and port of the running
devtool.

| Agent | Command, or file and configuration |
| --- | --- |
| Claude Code | `claude mcp add --scope user --transport http appsys-devtool http://127.0.0.1:6730/mcp` |
| Codex | `codex mcp add appsys-devtool --url http://127.0.0.1:6730/mcp` |
| Gemini CLI | `gemini mcp add -s user -t http appsys-devtool http://127.0.0.1:6730/mcp` |
| opencode | `opencode mcp add appsys-devtool --global --url http://127.0.0.1:6730/mcp` |
| GitHub Copilot (VS Code, CLI) | `copilot mcp add --transport http appsys-devtool http://127.0.0.1:6730/mcp` |
| Cline | `cline mcp add appsys-devtool http://127.0.0.1:6730/mcp --transport http --yes` |
| Qwen Code | `qwen mcp add --scope user --transport http appsys-devtool http://127.0.0.1:6730/mcp` |
| Cursor | `~/.cursor/mcp.json`: `{ "mcpServers": { "appsys-devtool": { "url": "http://127.0.0.1:6730/mcp" } } }` |
| Windsurf | `~/.config/devin/mcp_config.json` (or the file Cascade opens with Open MCP config file): `{ "mcpServers": { "appsys-devtool": { "serverUrl": "http://127.0.0.1:6730/mcp" } } }` |
| Zed | `~/.config/zed/settings.json`: `{ "context_servers": { "appsys-devtool": { "url": "http://127.0.0.1:6730/mcp" } } }` |
| Junie | `~/.junie/mcp/mcp.json`: `{ "mcpServers": { "appsys-devtool": { "url": "http://127.0.0.1:6730/mcp" } } }` |
| JetBrains AI Assistant | Settings > Tools > AI Assistant > Model Context Protocol (MCP) > Add, global, Streamable HTTP: `{ "mcpServers": { "appsys-devtool": { "url": "http://127.0.0.1:6730/mcp" } } }` |
| Warp | `~/.warp/.mcp.json`: `{ "mcpServers": { "appsys-devtool": { "url": "http://127.0.0.1:6730/mcp" } } }` |

Mistral Vibe, in `~/.vibe/config.toml` (`vibe mcp add` registers the server with OAuth):

```toml
[[mcp_servers]]
name = "appsys-devtool"
transport = "streamable-http"
url = "http://127.0.0.1:6730/mcp"
```

Claude Desktop only runs local stdio servers: in
`~/Library/Application Support/Claude/claude_desktop_config.json`, through the `mcp-remote` bridge, then
restart it:

```json
{ "mcpServers": { "appsys-devtool": { "command": "npx", "args": ["-y", "mcp-remote", "http://127.0.0.1:6730/mcp", "--transport", "http-only"] } } }
```

The formats change between releases of the agents: check their documentation when a server does not
show up.

The Agents page of the interface (robot icon next to the bookmark icon of the sidebar) shows these
configurations, the sessions, the history of every call, the grants and the effective permissions.

## How calls are decided

1. The client: `adt.mcp.clients` (`deny` patterns, then clients accepted always, then `allow` patterns,
   then `level`, `ask` by default).
2. The rule of what the call acts on, one level per action:
   - `read`: see a command, a terminal, a file
   - `run`: start a command, a script, a section, a restore, a sync
   - `input`: type into a terminal
   - `control`: stop, restart, close, resize a terminal, free a port, reload the configuration
   - `write`: change files
3. Levels: `allow` (no question), `ask` (a request in the interface, with a browser notification when
   `adt.mcp.notifications` is on), `keys` (keys of YAML / JSON / TOML / XML / .env files without their values; `read`
   and `write` of `adt.mcp.files`, of the folders of files, of `environment.mcp` and of the files of the
   environment only), `deny` (refused, and hidden from listings when it is `read`).
4. A grant given from a request or from the history ("This session", "Always") turns `ask` into `allow`
   for that call; a `deny` of the configuration always prevails.

## Configuration reference

`mcp` takes the same form everywhere, from the most general to the most precise, the most precise one
declared winning action by action:

- commands and restores: `adt.mcp.default`, `adt.mcp.commands`, section, project, command;
- scripts: `adt.mcp.default`, `adt.mcp.scripts`, section, project, folder of scripts, script;
- folders of files: `adt.mcp.default`, `adt.mcp.files`, section, project, folder of files;
- terminals a person opened without a command: `adt.mcp.default`, `adt.mcp.terminals`;
- certificates: `adt.mcp.default`, `adt.mcp.certificates`, `loadBalancers.<name>.mcp`;
- `port_owners` (read) and `reload_config` (control): `adt.mcp.default`, `adt.mcp.devtool`;
- configuration files and copies of the environment: `adt.mcp.default`, `environment.mcp`, the `mcp` of
  each item of `environment.files`, `databases`, `buckets` and `redis`.

`notify_user` is always allowed. The Permissions tab of the Agents page shows the level of every action
with the setting it comes from, and its Edit mode changes them in `config.local.yml` (Personal) or in the
file declaring each setting (Shared).

```yaml
adt:
  mcp:
    enabled: true
    notifications: true
    timeout: 120                 # seconds before a request without answer is refused
    default: { read: allow, run: ask, input: ask, control: ask, write: ask }
    commands: { run: allow }     # commands of the configuration
    scripts: { run: ask }        # executables of the folders of scripts
    files: { read: keys }        # folders of files of the projects
    terminals: { input: ask }    # terminals a person opened without a command
    certificates: { run: ask }
    devtool: { control: ask }    # port_owners (read), reload_config (control)
    clients: { level: ask, allow: [ claude-code ], deny: [] }
    ownTerminals: allow          # typing into and controlling the terminals an agent started itself
    shell:                       # run_shell, command lines outside the configuration
      level: ask                 # deny when absent
      allow: [ "git status*", "pnpm test*" ]
      deny: [ "rm *" ]
sections:
  front:
    mcp: allow                   # short form: every action
projects:
  web:
    section: front
    mcp: { input: deny }         # object form: only the actions named
    commands:
      dev: { name: Dev server, args: [ pnpm, dev ], mcp: { run: allow, control: allow } }
    scripts:
      - path: scripts
        mcp: { run: ask }
        scripts:
          deploy.sh: { mcp: deny }
    files:
      settings: { path: config, mcp: { read: keys, write: keys } }
environment:
  mcp: { read: keys, run: ask }
  files:
    - { path: api/api.env, mcp: { write: deny } }
  databases:
    - { path: api/db.gz, engine: postgres, container: postgres, mcp: { run: deny } }
```

Agents never change the files the configuration of the devtool is read from (`devtool/config.yml`, its
`.local.yml` and the files they include), whatever space of files they go through: a change that would
alter them, such as a file an include would then read, is undone and refused.

## When a call is refused

The error says why: the user denied it, nobody answered in time, no interface is open, or a setting
refuses it (its name is given, such as `projects.web.files.settings allows the keys of the file only`).
Do not retry the same call unchanged: use another mode (`keys`), ask the user to change the setting
named, or to open the devtool interface.

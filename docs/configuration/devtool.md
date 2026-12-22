---
description: Settings of the devtool itself under adt - name, icon, ports, cache, desktop applications, shell, notifications, colors and the sidebar.
---

# The devtool (`adt`)

The `adt` map holds the settings of the devtool itself rather than of your projects: the name it shows,
its icon, the ports it listens on, the default shell of your commands, its colors and what the sidebar shows.
Every setting has a sensible default, so you only add what you want to change.

```yaml [config.yml]
adt:
  displayName: Acme Devtool
  icon: assets/icon.svg
```

Agents have their own pages: [Agent permissions (MCP)](/configuration/mcp) covers `adt.mcp`, and
[Coding agents](/agents/coding-agents) covers `adt.agents` and `adt.agentActions`.

## Name and icon

The devtool shows `displayName` in the browser tab, the sidebar, the notifications and, on macOS, as the
name of its application. `name` identifies it to programs: it names the MCP server agents connect to,
and the macOS application. By default it is the display name in lowercase with hyphens, so
`Acme Devtool` gives `acme-devtool`.

```yaml [config.yml]
adt:
  displayName: Acme Devtool
  name: acme-devtool
  icon: assets/icon.svg
```

`icon` is an SVG, PNG, JPEG or ICNS file, relative to the configuration folder. It becomes the favicon,
the icon of the notifications and the icon of the macOS application.

### The macOS application

On macOS, `devtool server` starts the server again, detached, inside a small application named after
`displayName`. The devtool builds it in its cache folder: its executable is a link to Node and its icon is
`adt.icon`. The process you started only relays its stop to the application and ends with it.

Why: macOS and 1Password name the process at the top of the tree. With the application, a 1Password
prompt says "Acme Devtool" for everything the devtool runs, including your own commands calling `op`.

## Ports and access

Set `adt.httpVersion` to `1` to serve HTTP/1.1 only or `2` (default) to prefer HTTP/2 with HTTP/1.1 fallback.
This applies to new TLS connections. Plain HTTP uses HTTP/1.1. Passthrough destinations negotiate their own protocol.

The devtool listens on two ports:

| Port | Default | Listens on | Serves |
|---|---|---|---|
| `adt.ports.server` | `6730` | `127.0.0.1` | The interface and the MCP server |
| `adt.ports.loadBalancer` | `6731` | every interface | Your [services](/configuration/services), over HTTPS once you declare a [certificate](/configuration/certificates) |

```yaml [config.local.yml]
adt:
  ports:
    server: 7730
    loadBalancer: 7731
```

`devtool server -g <port>` and `-l <port>` override them for one run.

The interface opens your services on the port of the load balancer. When browsers reach it on another
port, such as `443` through [`devtool proxy`](/reference/cli), set it as `adt.ports.public`: the links
then become `https://web.example.dev` instead of `https://web.example.dev:6731`.

```yaml [config.local.yml]
adt:
  ports:
    public: 443
```

To open the interface on a host name through the load balancer, for instance from a phone on your
network, give it `host`, and `access: network` to let other machines in:

```yaml [config.local.yml]
adt:
  host: devtool.example.dev
  access: network
```

`devtool server --ssl devtool.example.dev` sets `host` for one run.

::: warning Who gets in
`access` is checked against the address of the connection, never against a forwarded header. With
`network`, anyone who can reach your machine can open the interface and run your commands. Keep `local`
unless you need it.

Whatever `access`, the interface talks to the devtool only from its own pages: on this machine at the
port of the server or of the interface server, and on `host` through the load balancer, on its public
port, its own port or the default port. A page of any other site open in your browser cannot drive it.
:::

## The cache folder

`cacheDir` holds what the devtool rebuilds or keeps between runs. You rarely need to change it.

- the macOS application and its icons (`app-icons/`);
- lego, the certificate tool, and the accounts and certificates it manages (`lego/`, `acme/`);
- the history of agent calls and the permissions you granted (`mcp-history.jsonl`, `mcp-grants.json`,
  `mcp-clients.json`).

Every command receives the folder as `APPSYS_DEVTOOL_CACHE_DIR`, so a `docker-compose.yml` of your
environment can keep its volumes there.

## Desktop applications

The [desktop app](https://github.com/AppSys-SAS/devtool-desktop/releases/latest) shows the devtools running on
your machine; the [home page](#the-home-page) links to its last version.

Several devtools can run on one machine, each with its own configuration and ports. So that a desktop
application can find them, a running devtool lists itself in a file of
`$XDG_STATE_HOME/appsys/devtool/instances` (`~/.local/state/appsys/devtool/instances` by default), named
after its process: `<pid>.json`, one line of JSON. It writes the file once it listens, again when its
configuration changes, and removes it when it exits or is stopped by `SIGINT`, `SIGTERM` or `SIGHUP` (it then
exits with code 130, 143 or 129). A
devtool killed before it could remove its file (`SIGKILL`, a crash) leaves it behind: the next devtool started
removes the files of the processes that no longer run.

```json [~/.local/state/appsys/devtool/instances/48213.json]
{"format":1,"pid":48213,"name":"acme-devtool","displayName":"Acme Devtool","version":"1.2.0","startedAt":"2026-12-03T09:12:44.031Z","uiUrl":"https://devtool.example.dev","localUrl":"http://127.0.0.1:6730","serverPort":6730}
```

`uiUrl` opens the interface as a browser does, so that the integrations it embeds accept it: the address of
`host` through the load balancer, built like the addresses of the services (`https` once a certificate is
declared, `ports.public` else `ports.loadBalancer`), when the devtool has a `host` one of its certificates
serves, or that needs none. Otherwise it is `localUrl`. `localUrl` opens the interface on this machine without
the load balancer, for when `uiUrl` does not load (the host not resolved, the load balancer stopped): the
configured server of the interface, else `http://127.0.0.1:<serverPort>`.

`http://127.0.0.1:<serverPort>/devtool.json` answers every key but `serverPort`, as they are at the time of
the request: an application checks there that the devtool still runs and is the one of the file, its `pid`
and `startedAt` being the same, and takes the `uiUrl` and `localUrl` it answers, which follow the
configuration even when the file could not be written again. Before opening the `uiUrl`, an application checks
it the same way at `/devtool.json` of its origin, which the load balancer always sends to the devtool itself,
and falls back to the `localUrl`, checked likewise, when it answers another `pid` or `startedAt`, or nothing:
an address that no longer serves this devtool, whatever happened to the load balancer, its port or the host, is
then never opened. The check tells what the address serves when it is made, not what a later request reaches. An interface served by another server, as in the development mode of the devtool (its interface is set at startup, never by a key of the configuration), forwards `/devtool.json` to the devtool for its
`localUrl` to pass, as the development server of the interface does. A new `format` means the file changed in a
way older applications cannot read.

`exposeToDesktop: false` keeps a devtool out of the list: it removes its file when the configuration is
changed while it runs, and `/devtool.json` answers 404.

```yaml [config.yml]
adt:
  exposeToDesktop: false
```

## Shell and notifications

Commands run in a shell: `adt.shell`, else your `$SHELL`, else the first of `/bin/zsh`, `/bin/bash`
and `/bin/sh`. A project or a command can choose another one.

`notifications` sends a system notification when a command ends. It is on by default, and is the default
of every section, project and command, which can turn it off for themselves.

```yaml [config.yml]
adt:
  shell: /bin/bash
  notifications: false
```

### Terminal history

`adt.terminals` sets how much output each terminal keeps:

```yaml [config.yml]
adt:
  terminals:
    history: 16
    scrollback: 20000
```

- `history` is the output the server keeps for each terminal, in megabytes of text (about a million characters
  each), from 1 to 32. Agents read all of it; opening a terminal, or reloading the page, shows it again in the interface, within its `scrollback`.
  Beyond it, the oldest output is dropped.
- `scrollback` is the number of lines a terminal of the interface keeps above its screen.

A terminal opened in the interface stays open until its command is closed, so that coming back to it shows it at
once, where it was scrolled. It receives the output at the pace the browser shows it: a command writing faster
never waits for the interface, and a page that falls behind so far that the output it missed is dropped beyond
`history` gets the latest output instead. Terminals never opened in the page only mark their unread output.

`Cmd+F` (macOS) or `Ctrl+F` searches the terminal shown, from 3 characters, starting from its latest output:
`Enter` goes to the previous match, `Shift+Enter` to the next one, and `Esc` closes the search. Every match is
highlighted, in the terminal and on its scrollbar, and the search can match case, whole words or a regular
expression.

### What your commands receive

Besides their own `env`, commands get:

| Variable | Value |
|---|---|
| `APPSYS_DEVTOOL` | `true`, to tell a script it runs inside the devtool |
| `APPSYS_DEVTOOL_CACHE_DIR` | The [cache folder](#the-cache-folder) |
| `FORCE_COLOR` | `3`, so tools keep their colors in the terminal |
| `TERM` | `xterm-256color` |

## Colors

The two buttons at the bottom of the sidebar set the colors of the interface. The first one switches the mode:
automatic (that of the system), light, then dark. The second one opens the menu of the palettes, grouped by
family. Each browser keeps its own mode and palette, so everyone on a shared devtool picks their own.

A palette colors the whole interface: the page, the terminals and the file editor. `Default` keeps the colors of
the devtool, with black terminals and the light or dark editor of Monaco. Some palettes exist in one mode only,
marked in the menu: while one of them is shown, it imposes its mode and the mode button is disabled.

The page gives the color of its sidebar, in the palette and mode shown, as its theme color (`<meta
name="theme-color">`), so that a browser or a desktop application showing the devtool can color its own frame
alike.

| Family | Palettes |
|---|---|
| Devtool | `default`, `coffee`, `appsys` |
| VS Code | `vscode`, `vscode-classic`, `catppuccin`, `nord`, `rose-pine`, `tokyo-night` |
| JetBrains | `jetbrains-islands`, `jetbrains-new-ui`, `jetbrains-classic`, then the Material Theme UI ones: `material-oceanic`, `material-darker`, `material-palenight`, `material-deep-ocean`, `atom-one`, `github`, `solarized`, `owl`, `horizon`, `prism`; dark only: `dracula`, `monokai-pro`, `synthwave-84`, `cobalt2`, `shades-of-purple`, `noctis`, `moonlight`, `arc-dark`, `omni`, `winter-is-coming`, `material-forest`, `material-volcano`, `material-space`; light only: `material-sky-blue`, `material-sandy-beach` |

### The palette of the team

`palette` is the palette of the browsers that chose none, and of those whose palette is no longer offered.
`builtinPalettes` lists the built-in palettes the menu offers; `default` is always among them.

```yaml [config.yml]
adt:
  palette: nord
  builtinPalettes: [ nord, catppuccin, jetbrains-islands, dracula ]
```

### Your own palettes

`palettes` adds palettes to the menu, under their `family` (`Custom` by default). A palette gives its colors in
`light`, in `dark` or in both; with one mode only, it imposes it. Only that is required: every color left out is
derived from those given, so three colors make a coherent palette.

```yaml [config.yml]
adt:
  palettes:
    dusk:
      name: Dusk
      family: Team
      dark:
        background: '#1b1d2b'
        foreground: '#e2e4f3'
        primary: '#f0a05a'
```

A palette can also be as detailed as a built-in one: the colors of the interface, of the terminals (`terminal`)
and of the editor (`editor`, with its `syntax`). The built-in palettes are written in this very format, in
[`builtin-palettes.ts`](https://github.com/AppSys-SAS/devtool/blob/main/packages/shared/src/builtin-palettes.ts):
copy one into `palettes` to start from it. A palette with the slug of a built-in one replaces it, and keeps its
name and its family unless it gives its own.

```yaml [config.yml]
adt:
  palettes:
    harbor:
      name: Harbor
      family: Team
      dark:
        background: '#0f1720'
        foreground: '#d9e2ec'
        card: '#16212c'
        primary: '#5aa9e6'
        mutedForeground: '#8fa3b5'
        border: '#2a3a4a'
        terminal:
          background: '#0b121a'
          cursor: '#5aa9e6'
          selection: '#24415c'
          info: { background: '#263646', foreground: '#5aa9e6' }
          ansi: [ '#1e2b38', '#f07178', '#7fd18b', '#e6c07b', '#5aa9e6', '#c792ea', '#56c2c6', '#d9e2ec',
                  '#52677a', '#ff8b92', '#9be3a5', '#f2d49b', '#82c4f5', '#ddb0f5', '#7fdde0', '#ffffff' ]
        editor:
          lineHighlight: '#131e29'
          lineNumber: '#52677a'
          syntax: { keyword: '#c792ea', string: '#7fd18b', number: '#f78c6c', comment: '#5f7488', type: '#e6c07b' }
          styles: { comment: italic }
```

Colors are CSS colors: `#rrggbb`, `rgb()`, `oklch()`, `color-mix()`... A value the browser does not read as a
color is left out, and derived like a missing one. What is derived:

- `card` is the `background`; `popover` and `sidebar` are the `card`.
- The quiet surfaces mix the text into the card: `muted` and `secondary` 8 % (dark) or 4 % (light), `accent` and
  `sidebarAccent` 14 % or 8 %, `border` and `sidebarBorder` 12 % or 13 %, `input` 18 % or 13 %, `mutedForeground`
  65 % or 52 %. These shares stay close to the colors of `Default`.
- `ring` and `sidebarPrimary` are the `primary`, `sidebarRing` is the `ring`. The text on `primary` and on `valid`
  is white or near black, whichever reads better, and `sidebarPrimaryForeground` is the `primaryForeground`;
  `destructiveForeground` is the `destructive`; every other text color is the `foreground`.
- `destructive` and `valid` keep those of `Default`, as do `background`, `foreground` and `primary` when a mode
  gives none.
- The terminals take the colors of the editor, else the background and text of the page; their cursor is the
  `primary`, their selection 30 % of the `primary` over their background, the lines the devtool writes the `accent`
  and the `primary`, their ANSI colors those of xterm on a dark background and of the IntelliJ Light console on a
  light one.
- The editor takes the colors of the terminals; without `syntax`, it colors the code as Monaco does on a dark or
  light background.

### Colors of the terminals and of the editor

`terminals.colors` and `editor.colors` keep the terminals or the editor apart from the palette shown:

```yaml [config.yml]
adt:
  terminals:
    colors: black
  editor:
    colors: palette:dracula
```

- `palette`, the default, takes the colors of the palette shown.
- `black` gives the terminals the colors of xterm and the editor the dark theme of Monaco (`vs-dark`).
- `white` gives the terminals the colors of the IntelliJ Light console and the editor the light theme of Monaco (`vs`).
- `palette:<slug>` takes those of a palette, built-in or of `palettes`, in the mode shown when it has both.

## The sidebar

`adt.sidebar` shows optional links and root integrations, all hidden by default, and orders the sections:

```yaml [config.yml]
adt:
  sidebar:
    environment: true
    configs: true
    git: true
    login: true
    sort: manual
    order: [ acme, tools ]
    icons: [ integration:status ]
    lines: [ integration:mail, integration:db ]
```

- `environment`, `configs` and `git` add links to the Environment, Configs and [Git](/configuration/git)
  pages. The pages stay reachable by their address either way, the Git page showing pull requests and issues alone
  while `git` is off.
- `icons` and `lines` show [root integrations](/configuration/integrations#where-you-declare-them):
  `icons` on a row of their own under the Environment and Configs links, going on to further rows when
  they do not fit, then `lines` as rows under them, in the order given. A
  root integration listed in neither stays out of the sidebar; the [home page](#the-home-page) lists them all.
- `login` shows whether you are signed in with the [identity provider](/configuration/auth).
- `sort` orders the sections: `config` (the order of your files), `name`, or `manual`. With `manual`,
  the slugs of `order` come first, then the others in the order of your files.
- `sort` is also the default order of the content of every [section](/configuration/sections#ordering-the-content).
- `worktrees: false` hides the worktree menu of the sections offering [worktrees](/configuration/worktrees);
  their projects still run in every worktree. `adt.worktrees.ports` sets the ports given to them.

::: tip Order by drag and drop
**Edit** on the Sidebar card, in the **Server settings** of the home page, opens a window changing these orders:
choose the file to write (Personal or Shared), drag the items, then save.
:::

## The home page

The home page, behind the name of the devtool at the bottom of the sidebar, shows what matters now in blocks:
what needs your attention, what runs, your tools, your pull requests. **Server settings**, under them, holds the
rest: the configuration read again, the order of the sidebar, and the root integrations, setup and certificates the
blocks do not show.

Without `adt.home`, it shows what needs attention, what runs, every root integration, and the pull requests
waiting for your review or written by you. Declare `adt.home` to choose:

```yaml [config.yml]
adt:
  home:
    attention: { type: attention, size: half }
    running: { type: running, size: half, ignore: [ section:tools ] }
    tools:
      type: links
      name: Tools
      links: [ integration:mail, integration:db, command:shop/seed ]
    reviews:
      type: pullRequests
      name: To review
      only: [ project:shop ]
      limit: 10
      filters:
        review-requested: { name: Review requested, reviewer: true }
        mine: { name: Mine, author: true }
```

Each entry is a block, as many of the same type as you want, in the order shown. A block takes the width of the page,
or half of it with `size: half`: two half blocks in a row are side by side, one alone on its row takes the whole
width, and a narrow window shows one block under the other. A block with nothing to show is left out; one of pull
requests or issues stays as long as it has a repository to read.

| `type` | Shows |
|---|---|
| `attention` | Commands that failed or run with [values the configuration changed](/configuration/commands), the [setup](/configuration/bootstrap) to finish, certificates to renew, warnings of the configuration. |
| `running` | Commands running, by section, with the address of their project, and buttons to restart and stop them. |
| `links` | Buttons: `integration:<slug>` opens a root integration, `command:<project>/<command>` runs a command and tells whether it runs. Without `links`, every root integration. |
| `pullRequests`, `issues` | Items of every repository of your [integrations](/configuration/integrations#pull-requests-and-issues), by the filter keeping them, as the Git page lists them, with when they were read and a button to read them again. |

- `filters` says which items show and why, with the [criteria of the integrations](/configuration/integrations#filter).
  Each filter is a group, in their order; an item several filters keep shows once, under the first one.
- `only` and `ignore` name sections, `section:<slug>`, and projects, `project:<slug>`; `ignore` wins. A repository
  is named by the section or project declaring its integration, a worktree follows its section, and a terminal of
  no section is left out by `only`. Certificates and warnings always need attention. A name this machine does not have
  is ignored.
- `limit` keeps the first rows of a block, the others behind **more**. Every row shows by default.

Items are read with those of their integration, every `refresh` minutes: the 50 open ones changed last and, when a
repository has more of them or a filter names another `state`, the 30 changed last each filter keeps in each state.

## Reference

### `adt`

| Key | Type | Default | Description |
|---|---|---|---|
| `displayName` | text without `/` | `AppSys Devtool` | Name shown in the tab, the sidebar, the notifications and the macOS app. |
| `name` | lowercase letters, digits, `-`, `_` | the display name in lowercase | Name of the MCP server and identifier of the macOS app. |
| `icon` | path to `.svg`, `.png`, `.jpg`, `.jpeg` or `.icns` | none | Favicon, notification and app icon, relative to the configuration folder. |
| `cacheDir` | path | `~/.cache/appsys/devtool` | Folder the devtool keeps its own files in. |
| `host` | host name | none | Host serving the interface through the load balancer. |
| `access` | `local` or `network` | `local` | Who may open the interface through `host`. |
| `ports.server` | port | `6730` | Port of the interface and the MCP server, on `127.0.0.1`. |
| `ports.loadBalancer` | port | `6731` | Port of the load balancer, on every interface. |
| `ports.public` | port | `ports.loadBalancer` | Port browsers reach the load balancer on; the interface opens services on it. |
| `httpVersion` | `1` or `2` | `2` | Highest HTTP version the load balancer offers on TLS connections: `1` for HTTP/1.1 only, `2` for HTTP/2 with HTTP/1.1 for older clients. |
| `shell` | path | `$SHELL` | Default shell of the commands. |
| `notifications` | boolean | `true` | Notify when a command ends. |
| `exposeToDesktop` | boolean | `true` | List the running devtool for the desktop applications of the machine. |
| `terminals.history` | whole number of megabytes, from 1 to 32 | `8` | Output kept for each terminal, read by agents and shown again on opening it within `scrollback`. |
| `terminals.scrollback` | whole number of lines | `10000` | Lines a terminal of the interface keeps above its screen. |
| `terminals.colors` | `palette`, `black`, `white` or `palette:<slug>` | `palette` | Colors of the terminals. |
| `editor.colors` | `palette`, `black`, `white` or `palette:<slug>` | `palette` | Colors of the file editor. |
| `palette` | palette slug | `default` | Palette of the browsers choosing none. |
| `builtinPalettes` | list of built-in palette slugs | all | Built-in palettes offered, `default` always among them. |
| `palettes` | map of palettes by slug | | See below. |
| `sidebar` | map | | See below. |
| `home` | map of blocks by slug | see [The home page](#the-home-page) | Blocks of the home page, below. |
| `git` | map | | Repositories of the Git page. See [The Git page](/configuration/git). |
| `mcp` | map | | See [Agent permissions (MCP)](/configuration/mcp). |
| `agents`, `agentActions` | map | | See [Coding agents](/agents/coding-agents). |

### `adt.palettes.<slug>`

Every key is optional, except `light` or `dark`. Each color is a CSS color; see
[what is derived](#your-own-palettes) from the colors given.

| Key | Type | Default | Description |
|---|---|---|---|
| `name` | text | the slug | Name in the menu. |
| `family` | text | `Custom` | Group of the menu. |
| `light`, `dark` | map | | Colors of the mode. |

The colors of a mode:

| Key | Description |
|---|---|
| `background`, `foreground` | Page and text. |
| `card`, `cardForeground` | Panels and cards. |
| `popover`, `popoverForeground` | Menus. |
| `primary`, `primaryForeground` | Main buttons, links and focus. |
| `secondary`, `secondaryForeground` | Secondary buttons. |
| `muted`, `mutedForeground` | Quiet surfaces and secondary text. |
| `accent`, `accentForeground` | Hovered rows and buttons. |
| `destructive`, `destructiveForeground` | Errors. |
| `valid`, `validForeground` | Successes. |
| `border`, `input`, `ring` | Borders, borders of the fields and focus ring. |
| `sidebar`, `sidebarForeground`, `sidebarPrimary`, `sidebarPrimaryForeground`, `sidebarAccent`, `sidebarAccentForeground`, `sidebarBorder`, `sidebarRing` | The same, for the sidebar. |
| `terminal` | Colors of the terminals, below. |
| `editor` | Colors of the file editor, below. |

`terminal`:

| Key | Description |
|---|---|
| `background`, `foreground`, `cursor`, `selection` | Colors of the terminal. |
| `info` | `background` and `foreground` of the lines the devtool writes, such as the command run. |
| `ansi` | The 16 ANSI colors: black, red, green, yellow, blue, magenta, cyan, white, then their bright variants. |

`editor`:

| Key | Description |
|---|---|
| `background`, `foreground`, `selection`, `cursor` | Colors of the editor. |
| `lineHighlight`, `lineHighlightStyle` | Line of the cursor, as its background (`fill`, the default) or its border (`border`). |
| `lineNumber`, `lineNumberActive` | Line numbers, and the number of the line of the cursor. |
| `brackets` | Up to 6 colors of the nested brackets, from the outermost; the deeper levels keep the colors of Monaco. |
| `syntax` | Colors by kind of text: `keyword`, `control` (`if`, `return`...), `string`, `escape`, `regexp`, `number`, `comment`, `docComment`, `type`, `function` (commands of shell scripts), `variable`, `constant`, `literal` (`true`, `false`, `null` of JSON and YAML), `delimiter`, `operator`, `tag`, `tagPunctuation`, `attribute`, `key` (keys of JSON), `yamlKey`, `yamlValue`, `anchor`, `annotation`, `heading`, `link`, `code` (the last three of Markdown), `invalid`. |
| `styles` | Font styles by kind of text, the kinds of `syntax`: `italic`, `bold`, `underline`, `strikethrough`, or several separated by spaces. A kind with a style and no `syntax` color keeps the color of Monaco. |

### `adt.sidebar`

| Key | Type | Default | Description |
|---|---|---|---|
| `environment` | boolean | `false` | Link to the Environment page. |
| `configs` | boolean | `false` | Link to the Configs page. |
| `git` | boolean | `false` | Link to the Git page, and git on its repositories. See [The Git page](/configuration/git#without-git). |
| `login` | boolean | `false` | Sign-in state. |
| `sort` | `config`, `name` or `manual` | `config` | Order of the sections, and default order of their content. |
| `order` | list of section slugs | `[]` | With `manual`, the sections shown first. |
| `icons` | list of `integration:<slug>` | `[]` | Root integrations shown as icons on rows under the links. |
| `lines` | list of `integration:<slug>` | `[]` | Root integrations shown as rows under the links. |
| `worktrees` | boolean | `true` | Worktree menu of the sections. See [Worktrees](/configuration/worktrees#in-the-sidebar). |

### `adt.home.<slug>`

| Key | Type | Default | Description |
|---|---|---|---|
| `type` | `attention`, `running`, `links`, `pullRequests` or `issues` | required | What the block shows. |
| `name` | text | the one of its type | Title of the block. |
| `size` | `full` or `half` | `full` | Width of the block: the whole page, or half of it. |
| `limit` | whole number, 1 or more | every row | Rows shown before **more**. Not for `links`. |
| `only` | list of `section:<slug>` or `project:<slug>` | all | The only sections and projects shown. Not for `links`. |
| `ignore` | list of `section:<slug>` or `project:<slug>` | `[]` | Sections and projects left out. Not for `links`. |
| `links` | list of `integration:<slug>` or `command:<project>/<command>` | every root integration | Buttons of a block of `links`. |
| `filters` | map of a `name` and [criteria](/configuration/integrations#filter) | Review requested and Mine; for issues Assigned and Mine | Items of a block of `pullRequests` or `issues`. |

### `adt.worktrees`

| Key | Type | Default | Description |
|---|---|---|---|
| `ports` | `<from>-<to>` | `20000-29999` | Ports given to the projects of the worktrees. See [Worktrees](/configuration/worktrees#ports). |

### Warnings

- `adt.displayName: must be a text without /`
- `adt.name: must hold lowercase letters, digits, - and _ only`
- `adt.icon: must be a .svg, .png, .jpg, .jpeg, .icns file`, or `<path> does not exist`
- `adt.access: must be local or network, local is used`
- `adt.shell: is not a string`
- `adt.exposeToDesktop: must be true or false, true is used`
- `adt.terminals: must be a map`
- `adt.terminals.history: must be a whole number of megabytes from 1 to 32, 8 is used`
- `adt.terminals.scrollback: must be a whole number of lines, 10000 is used`
- `adt.terminals.colors: must be palette, black, white or palette:<slug>, palette is used`, or
  `<slug> names no palette, palette is used` (same for `adt.editor.colors`)
- `adt.editor: must be a map`
- `adt.palette: <slug> names no palette offered, default is used`, or `is not a string, default is used`
- `adt.builtinPalettes: must be a list of built-in palettes, all are offered`, or `<slug> names no built-in palette`
- `adt.palettes: must be a map of palettes`
- `adt.palettes.default: is the palette of the devtool, it cannot be replaced`
- `adt.palettes.<slug>: must be a map`, or `needs light or dark colors` (the palette is left out)
- `adt.palettes.<slug>.name: must be a text` (same for `family`)
- `adt.palettes.<slug>.<key>: is unknown` (same for the keys of the modes, of `terminal`, `info`, `editor`,
  `syntax` and `styles`)
- `adt.palettes.<slug>.<mode>.<key>: is not a string` (same for the colors of `terminal`, `info`, `editor` and
  `syntax`)
- `adt.palettes.<slug>.<mode>: must be a map of colors` (same for `terminal`, `info`, `editor` and `syntax`)
- `adt.palettes.<slug>.<mode>.terminal.ansi: must be a list of 16 colors`
- `adt.palettes.<slug>.<mode>.editor.lineHighlightStyle: must be fill or border`
- `adt.palettes.<slug>.<mode>.editor.brackets: must be a list of 1 to 6 colors`
- `adt.palettes.<slug>.<mode>.editor.styles: must be a map of font styles`
- `adt.palettes.<slug>.<mode>.editor.styles.<key>: must be italic, bold, underline, strikethrough or several of
  them separated by spaces`
- `adt.sidebar.<key>: is not a boolean`
- `adt.sidebar.sort: must be config, name, manual`
- `adt.sidebar.order: must be a list`, or `<slug> names nothing here`
- `adt.sidebar.icons: must be a list of <type>:<slug>` (same for `lines`)
- `adt.sidebar.icons[<index>]: <entry> names no integration of the configuration`, or `must be <type>:<slug>`
  (same for `lines`)
- `adt.home: must be a map of blocks, the default blocks are shown`
- `adt.home.<slug>.type: must be attention, running, links, pullRequests, issues` (the block is left out)
- `adt.home.<slug>.<key>: is no setting of a block of type <type>`
- `adt.home.<slug>.size: must be full or half, full is used`
- `adt.home.<slug>.limit: must be a whole number of rows, 1 or more, every row is shown`
- `adt.home.<slug>.only: must be a list of section:<slug> or project:<slug>` (same for `ignore`), or
  `adt.home.<slug>.only[<index>]: must be section:<slug> or project:<slug>`
- `adt.home.<slug>.links: must be a list of integration:<slug> or command:<project>/<command>`, or
  `adt.home.<slug>.links[<index>]: must be integration:<slug> or command:<project>/<command>`, `<entry> names no
  integration of the configuration`, `<entry> names no command of the project <project>`
- `adt.home.<slug>.filters`: the warnings of the [filters of an integration](/configuration/integrations#warnings)

An invalid port or `notifications` value is ignored without a warning: the default is used.

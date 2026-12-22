---
description: Show web tools, pull requests and issues inside the devtool, and start coding agents on them.
---

# Integrations

An integration brings an outside tool into the devtool: a web page such as a mail catcher or a database
console, or the open pull requests and issues of a repository. Use them so you never leave the devtool to
check a mail, review a pull request or hand an issue to a coding agent.

```yaml [config.yml]
adt:
  sidebar:
    lines: [ integration:mail ]
integrations:
  mail: { name: Mailpit, icon: mdi:email, url: "https://mail.example.dev" }
projects:
  web:
    integrations:
      pulls: { name: Pull requests, type: pullRequests, token: "{{ $(gh auth token) }}" }
    lines: [ integration:pulls ]
```

This adds a Mailpit button to the home page and a row under Env in the sidebar, and a Pull requests
row under the `web` project.

## Where you declare them

An integration lives in one of three places, and that decides where it shows:

| Declared in | Shown in |
|---|---|
| `integrations` (root) | the [home page](/configuration/devtool#the-home-page), and the top of the sidebar with `adt.sidebar.icons` and `lines` |
| `sections.<slug>.integrations` | the page of the section, and its header with `icons` and `lines` |
| `projects.<slug>.integrations` | the side panel of the project, and its row with `icons` and `lines` |

A root integration shows in the sidebar only when [`adt.sidebar`](/configuration/devtool#the-sidebar) lists
it: `icons` puts it as an icon on the rows under the Env and Configs links, `lines` as a row under
those icons. The home page
shows every root integration, listed or not: in its blocks, else under **Server settings**.

Pull requests and issues need a folder to work in, so they are refused at the root: declare them on a
section or a project.

## Web pages

A web integration needs a `name` and an http or https `url`. By default it opens inside the devtool, in a
frame. To let the page load there, the load balancer removes its `X-Frame-Options` header and sets
`frame-ancestors` to the devtool host. Set `embed: false` to open it in a new tab instead, which you need
for pages that are not served by your load balancer and refuse frames. On a project, `rightSidebar: false` gives the
page the whole width, without the right sidebar of the project.

```yaml [config.yml]
sections:
  acme:
    integrations:
      grafana: { name: Grafana, icon: simple-icons:grafana, url: "https://grafana.example.dev" }
      docs: { name: Docs, url: "https://docs.example.com", embed: false }
    icons: [ integration:grafana ]
    lines: [ integration:docs ]
```

A section header only lists its own integrations in `icons` and `lines`. Projects can also show commands,
files and services there: see [Projects](/configuration/projects).

## Pull requests and issues

With `type: pullRequests` or `type: issues`, the integration lists the pull requests or issues of a
repository. It works with GitHub (github.com and GitHub Enterprise Server) and GitLab.

1. **Repository.** `url` defaults to the `origin` remote of the folder of the section or project, so most
   of the time you leave it out. You can also give a web address or any remote form
   (`https://...`, `ssh://...`, `git@host:group/repo.git`).
2. **Forge.** `provider` is guessed from a host named `github.com`, `github.*`, `gitlab.com` or
   `gitlab.*`. For another host, set `provider: github` or `provider: gitlab`.
3. **Token.** GitHub always needs a `token`. GitLab reads the items of public projects without one, but not
   their timeline. The token is read with [value blocks](/configuration/automation), once per run of the
   server, and again after a change of the configuration or when the forge refuses it. `opAccount` names the
   1Password account of its `op://` blocks; `unless` and `answers` are not applied to the token.

```yaml [config.yml]
projects:
  api:
    integrations:
      pulls: { name: Pull requests, type: pullRequests, token: "{{ $(gh auth token) }}" }
      issues: { name: Issues, type: issues, token: "{{ op://Dev/GitHub/token }}", refresh: 10 }
    lines: [ integration:pulls, integration:issues ]
```

### What you see

The integration opens the tab of its repository on [the Git page](/configuration/git#pull-requests-and-issues), or a
page of its own when the Git page does not show that repository.

The tab counts are read again every `refresh` minutes (5 by default) once an interface is open, and from its
Reload button. Set `refresh: 0` to read them only from the button. The list shown is read when it opens, then as
often as its refresh menu says: off, or from every 10 seconds to every hour, every minute by default, one choice for
the pull requests and one for the issues of every repository, kept by the browser. Its tabs are the [filters](#tabs-and-the-sidebar-count):
by default Open, Merged, Closed, All, Mine and Review requested for pull requests, Open, Closed, All, Assigned and Mine for issues.

A click on a title opens the item in the devtool: labels, branches and checks or assignees, the
description, and the timeline, most recent first. The timeline holds comments, threads with their replies,
reviews with their discussions on the code (file, line, excerpt of the change, replies, resolved ones
folded), commits grouped as pushed, and changes of labels, assignees, title, state and references. The last
30 events are read when it opens; **Load previous events** reads the others, up to 1000.

<demo-screenshot name="pull-requests" alt="The open pull requests of a repository, with their filters" />

<demo-screenshot name="pull-request" alt="A pull request opened in the devtool, with its Review button" />

Markdown is shown with its HTML once sanitized: no scripts, no event handlers, no `javascript:` links.
Task lists show as read-only checkboxes and links open in a new tab.

::: warning GitLab limits
GitLab shows only running checks, read from the merge status of each merge request, and the devtool tells
its changes from its system notes. Without a token, the timeline of a GitLab item is not read. The excerpt
of a discussion on the code is read from the version of the merge request it was written on: one more read
of the versions, then one per version the discussions shown point to. When one fails, the discussion shows
without its excerpt.
:::

### Tabs and the sidebar count

`filters` declares the tabs of the list, in order, each one a name and **criteria**. The first tab is
selected when the page opens.

```yaml [config.yml]
projects:
  api:
    integrations:
      pulls:
        name: Pull requests
        type: pullRequests
        filters:
          open: { name: Open }
          review-requested: { name: Review requested, reviewer: true, badge: true }
          mine: { name: Mine, author: true }
          merged: { name: Merged, state: merged }
          to-review: { name: To review, labels: [ to-review ], reviewer: true, badge: true }
```

The criteria all have to match:

- `state`: `open`, `closed`, `merged` (pull requests only), or a list of them. **Open by default**: a tab
  never shows closed items unless it says so.
- `labels`: labels the item must all have.
- `author`: `true` for the items you wrote, `false` for those of others.
- `reviewer`: `true` for the pull requests waiting for your review, `false` for the others.
- `assignee`: `true` for the items assigned to you, `false` for the others.
- `draft`: `true` for the draft pull requests, `false` for the others.

Only the open items are read by default. The 50 last changed closed or merged items are read too as soon as
a filter or an [action of agents](#coding-agents-on-pull-requests-and-issues) names that state, in one more
request on GitHub and in one more request per state on GitLab. When only those other states cannot be read,
the open items are still shown, with why the others are missing.

Declaring `filters` replaces the default tabs. To keep them, copy them before yours:

```yaml [config.yml]
projects:
  api:
    integrations:
      pulls:
        name: Pull requests
        type: pullRequests
        filters:
          open: { name: Open }
          review-requested: { name: Review requested, reviewer: true, badge: true }
          mine: { name: Mine, author: true }
          draft: { name: Draft, draft: true }
          merged: { name: Merged, state: merged }
      issues:
        name: Issues
        type: issues
        filters:
          open: { name: Open }
          assigned: { name: Assigned, assignee: true, badge: true }
          mine: { name: Mine, author: true }
          closed: { name: Closed, state: closed }
```

The sidebar counts the items kept by at least one filter with `badge: true`, each item once, next to the
icon in `icons` and at the right of the row in `lines`. By default, those are the pull requests waiting for
your review and the issues assigned to you. When your `filters` hold no `badge: true`, nothing is counted, and
`badge: false` on the integration never counts.

## Coding agents on pull requests and issues

Each integration can offer buttons that start a coding agent on an item, in the folder of the section or
project. There are none by default, because they start a program that can change your code:

- `agentActions: true` offers the default actions of its kind: **Review** and **Fix** (answer the review
  threads, without committing) for pull requests, **Analyze** and **Fix** for issues.
- A map picks and shapes them: the slug of a default action takes it (`true` as is, or with the fields
  you give replacing its own), any other slug is a new action with its `name`, `prompt` and `icon`
  (`lucide:bot` by default).

The criteria of [filters](#tabs-and-the-sidebar-count) become **conditions**: the button only shows on the
items that match them, the open ones when none is given.

```yaml [config.yml]
adt:
  agents:
    claude: { name: Claude Code, icon: simple-icons:claude, args: [ claude, "%{ADT:PROMPT}" ] }
projects:
  web:
    integrations:
      pulls:
        name: Pull requests
        type: pullRequests
        token: "{{ $(gh auth token) }}"
        agentActions:
          review: { labels: [ to-review ] }
          fix: { labels: [ to-fix ], author: true }
          explain: { name: Explain, icon: "lucide:book-open", prompt: "Explain what %{ADT:PR_URL} changes." }
      issues: { name: Issues, type: issues, token: "{{ $(gh auth token) }}", agentActions: true }
    lines: [ integration:pulls, integration:issues ]
```

In the list, a button shows its icon, its name in its tooltip; on the page of an item, its icon and name.
You also need at least one agent in `adt.agents`. [Coding agents](/agents/coding-agents) shows how to
declare Claude Code, Codex, Gemini CLI, Copilot, Cursor and many other agents, how to write prompts and how
to change the default actions of every integration with `adt.agentActions`.

## Reference

### Integration

`integrations.<slug>`, `sections.<slug>.integrations.<slug>`, `projects.<slug>.integrations.<slug>`

| Key | Type | Default | Description |
|---|---|---|---|
| `name` | string | required | Name shown in the sidebar and the pages. |
| `icon` | Iconify name | `lucide:app-window`, `lucide:git-pull-request`, `lucide:circle-dot` | Icon, `prefix:name`. |
| `type` | `web`, `pullRequests`, `issues` | `web` | What the integration shows. |
| `url` | string | origin remote (forges) | Web: required, the http(s) page. Forges: the repository. |
| `embed` | boolean | `true` | Web: show it inside the devtool. Always `false` for forges. |
| `rightSidebar` | boolean | `true` | On a project: keep its right sidebar beside the page. `false` leaves out both the sidebar and the button that shows it. |
| `provider` | `github`, `gitlab` | guessed | Forge of the repository. |
| `token` | string | none | Access token, read with value blocks. |
| `opAccount` | string | none | 1Password account used to read `op://` blocks of the token. |
| `refresh` | number | `5` | Minutes between two reads, `0` for the button only. |
| `badge` | boolean | `true` | Count in the sidebar the items kept by the filters with `badge: true`. |
| `filters` | map | Open, Merged, Closed, All, Mine, Review requested; for issues Open, Closed, All, Assigned, Mine | Forges: the tabs of the list, see [Filter](#filter). |
| `agentActions` | `true`, `false` or map | none | Forges: buttons starting an agent, see [Action of agents](#action-of-agents). |
| `mcp` | level or levels | inherited | Forges: whether agents may read its items (`read`), see [Agent permissions](/configuration/mcp#from-general-to-precise). |

### Filter

`<integration>.filters.<slug>`, also its slug in the address (`?tab=<slug>`)

| Key | Type | Default | Description |
|---|---|---|---|
| `name` | string | required | Name of the tab. |
| `badge` | boolean | `false` | Count the items it keeps in the sidebar. |
| `state` | `open`, `closed`, `merged` or a list | `open` | States kept; `merged` for pull requests only. |
| `labels` | list of strings | none | Labels the item must all have. |
| `author` | boolean | either | `true`: you wrote it; `false`: someone else did. |
| `reviewer` | boolean | either | Pull requests: your review is requested, or not. |
| `assignee` | boolean | either | Assigned to you, or not. |
| `draft` | boolean | either | Pull requests: a draft, or not. |

### Action of agents

`<integration>.agentActions.<slug>`, `adt.agentActions.<kind>.<slug>`

| Key | Type | Default | Description |
|---|---|---|---|
| `name` | string | default action, else required | Name of the button. |
| `icon` | Iconify name | default action, else `lucide:bot` | Icon of the button. |
| `prompt` | string | default action, else required | Prompt of the agent, see [Prompts](/agents/coding-agents#prompts). |
| `state`, `labels`, `author`, `reviewer`, `assignee`, `draft` | as in [Filter](#filter) | open items | Conditions of the items the button shows on. |

`true` in place of the map takes a default action as is. The agents and their prompts have their own
[reference](/agents/coding-agents#reference).

### Warnings

The home page shows these warnings, and the integration is left out:

- `must be a map of integrations`, `name: is not a string`
- `type: must be web or pullRequests or issues`
- `url: must be an http or https URL` (web)
- `<type> needs a section or a project, whose folder the agents work in` (forge at the root)
- `url: is missing and <path> has no origin remote`, `url: must name a repository`
- `provider: cannot be guessed from <host>, set one of github, gitlab`
- `refresh: must be a number of minutes, 0 to read on demand only`
- `badge: must be true or false`, `token: is not a string`

These warnings leave out one filter or one action only, the integration kept:

- `filters.<slug>: is not a slug (a-z0-9-/_.)`, and the same for `agentActions.<slug>`
- `filters.<slug>: must be a map of a name, badge and criteria`, `filters.<slug>.name: is not a string`,
  `filters.<slug>.name: is empty`, `filters.<slug>.badge: must be true or false`
- `<filter or action>.state: must be open, closed, merged or a list of them` (`open, closed` for issues)
- `<filter or action>.labels: must be a list of labels`
- `<filter or action>.<criterion>: must be true or false`
- `<filter or action>.reviewer: only applies to pull requests`, and the same for `draft`
- `<filter or action>.<key>: is not a criterion, expected state, labels, author, reviewer, assignee, draft`
  (`state, labels, author, assignee` for issues)
- `agentActions.<slug>: must be true or a map of a name, icon, prompt and criteria` (a default action)
- `agentActions.<slug>: must be a map of a name, icon, prompt and criteria, <slug> being no default action of <kind>`
- `agentActions.<slug>.name: is not a string` or `is empty`, and the same for `prompt` and `icon`

And these keep the integration as it is:

- `filters: must be a map of filters, the default filters are shown`, `filters: holds no valid filter, the
  default filters are shown`
- `agentActions: must be true, false or a map of actions` (no button)
- `agentReview`, `agentAnalyze`, `agentFix`, `agentPrompts: is replaced by agentActions` (ignored)

The warnings of `adt.agents` and `adt.agentActions` are listed with the
[coding agents](/agents/coding-agents#warnings).

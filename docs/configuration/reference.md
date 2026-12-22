---
description: Every key of the devtool configuration, with its type, its default and the page that explains it.
---

# All keys

Every key the devtool reads, grouped by top-level key. `<slug>` stands for a name you choose. Follow the
links for explanations and examples.

The same keys are described by a JSON Schema, which gives completion and checks in your editor: add this
first line to your configuration files.

```yaml [config.yml]
# yaml-language-server: $schema=https://appsys-sas.github.io/devtool/schema/config.json
workspace: ~/Workspace
```

The schema is also published with the npm package, as `@appsys-sas/devtool/dist/schema/config.schema.json`.

A setting of type rules is one level for every action, or levels by action: `read`, `run`, `input`, `control`,
`write`. A level is `allow`, `ask` or `deny`, and `keys` in the settings of files only, for `read` and `write`.
See [Agent permissions](/configuration/mcp).

Texts of the sections, projects and integrations may hold variables replaced when the configuration is read,
such as `%{ADT:PORT:http}` or `%{ADT:URL:api}`: see [Variables](/configuration/overview#variables).

## Root

| Key | Type | Default | Page |
|---|---|---|---|
| `workspace` | string | none | [Files and merging](/configuration/overview) |
| `sectionPath` | string | `.` | [Files and merging](/configuration/overview) |
| `include` | list of strings | none | [Files and merging](/configuration/overview) |
| `adt` | map | | [The devtool](/configuration/devtool) |
| `sections` | map | | [Sections](/configuration/sections) |
| `projects` | map | | [Projects](/configuration/projects) |
| `integrations` | map | | [Integrations](/configuration/integrations) |
| `bootstrap` | map | | [Bootstrap](/configuration/bootstrap) |
| `loadBalancers` | map | | [Certificates](/configuration/certificates) |
| `passthrough` | list | | [Network and DNS](/configuration/network) |
| `dns` | map | | [Network and DNS](/configuration/network) |
| `environment` | map | | [Environment](/configuration/environment/) |
| `auth` | map | | [Sign-in](/configuration/auth) |

## adt

| Key | Type | Default | Page |
|---|---|---|---|
| `adt.displayName` | string | `AppSys Devtool` | [The devtool](/configuration/devtool) |
| `adt.name` | string | display name in lowercase | [The devtool](/configuration/devtool) |
| `adt.icon` | path | none | [The devtool](/configuration/devtool) |
| `adt.cacheDir` | path | `~/.cache/appsys/devtool` | [The devtool](/configuration/devtool) |
| `adt.host` | string | none | [The devtool](/configuration/devtool) |
| `adt.access` | `local`, `network` | `local` | [Network and DNS](/configuration/network) |
| `adt.httpVersion` | `1`, `2` | `2` | [The devtool](/configuration/devtool) |
| `adt.ports.server` | integer | `6730` | [The devtool](/configuration/devtool) |
| `adt.ports.loadBalancer` | integer | `6731` | [The devtool](/configuration/devtool) |
| `adt.ports.public` | integer | `adt.ports.loadBalancer` | [The devtool](/configuration/devtool) |
| `adt.shell` | string | `$SHELL` | [The devtool](/configuration/devtool) |
| `adt.notifications` | boolean | `true` | [The devtool](/configuration/devtool) |
| `adt.exposeToDesktop` | boolean | `true` | [The devtool](/configuration/devtool#desktop-applications) |
| `adt.sidebar.environment` | boolean | `false` | [The devtool](/configuration/devtool) |
| `adt.sidebar.configs` | boolean | `false` | [The devtool](/configuration/devtool) |
| `adt.sidebar.git` | boolean | `false` | [The Git page](/configuration/git) |
| `adt.sidebar.login` | boolean | `false` | [The devtool](/configuration/devtool) |
| `adt.sidebar.sort` | `config`, `name`, `manual` | `config` | [The devtool](/configuration/devtool) |
| `adt.sidebar.order` | list of section slugs | none | [The devtool](/configuration/devtool) |
| `adt.sidebar.icons`, `adt.sidebar.lines` | list of `integration:<slug>` | none | [The devtool](/configuration/devtool#the-sidebar) |
| `adt.sidebar.worktrees` | boolean | `true` | [Worktrees](/configuration/worktrees#in-the-sidebar) |
| `adt.home.<slug>.type` | `attention`, `running`, `links`, `pullRequests`, `issues` | required | [The home page](/configuration/devtool#the-home-page) |
| `adt.home.<slug>.name`, `.limit` | string, integer | the title of its type, every row | [The home page](/configuration/devtool#the-home-page) |
| `adt.home.<slug>.size` | `full`, `half` | `full` | [The home page](/configuration/devtool#the-home-page) |
| `adt.home.<slug>.only`, `.ignore` | list of `section:<slug>`, `project:<slug>` | none | [The home page](/configuration/devtool#the-home-page) |
| `adt.home.<slug>.links` | list of `integration:<slug>`, `command:<project>/<command>` | every root integration | [The home page](/configuration/devtool#the-home-page) |
| `adt.home.<slug>.filters.<slug>.name`, `.state`, `.labels`, `.author`, `.reviewer`, `.assignee`, `.draft` | filter | Review requested and Mine, or Assigned and Mine | [The home page](/configuration/devtool#the-home-page) |
| `adt.worktrees.ports` | `<from>-<to>` | `20000-29999` | [Worktrees](/configuration/worktrees#ports) |
| `adt.git.repositories[]` | folder or `{ path, integrations, restore }` | none | [The Git page](/configuration/git#more-repositories) |
| `adt.git.repositories[].path` | folder | required | [The Git page](/configuration/git#more-repositories) |
| `adt.git.repositories[].integrations.<slug>` | integration | the ones of its projects | [The Git page](/configuration/git#pull-requests-and-issues) |
| `adt.git.repositories[].restore.name`, `.args` | string, list | `Restore` | [The Git page](/configuration/git#a-repository-missing-on-this-machine) |
| `adt.git.ignore` | list of folders | none | [The Git page](/configuration/git#hide-a-repository) |
| `adt.git.list` | boolean | the repositories git is on for | [The Git page](/configuration/git#without-git) |
| `adt.git.conflictPrompt` | text | asks to resolve and stage the files | [The Git page](/configuration/git#conflicts) |
| `adt.git.sort`, `adt.git.order` | `config`, `name` or `manual`; list | `config` | [The Git page](/configuration/git#order-and-groups) |
| `adt.git.groups[].name`, `.repositories` | string, list | none | [The Git page](/configuration/git#order-and-groups) |
| `adt.terminals.history` | megabytes | `8` | [The devtool](/configuration/devtool) |
| `adt.terminals.scrollback` | lines | `10000` | [The devtool](/configuration/devtool) |
| `adt.terminals.colors`, `adt.editor.colors` | `palette`, `black`, `white` or `palette:<slug>` | `palette` | [The devtool](/configuration/devtool#colors-of-the-terminals-and-of-the-editor) |
| `adt.palette` | palette slug | `default` | [The devtool](/configuration/devtool) |
| `adt.builtinPalettes` | list of built-in palette slugs | every one | [The devtool](/configuration/devtool) |
| `adt.palettes.<slug>.name`, `.family`, `.light`, `.dark` | | | [The devtool](/configuration/devtool) |
| `adt.agents.<slug>.name` | string | required | [Coding agents](/agents/coding-agents#declare-an-agent) |
| `adt.agents.<slug>.icon` | Iconify name | `lucide:bot` | [Coding agents](/agents/coding-agents#declare-an-agent) |
| `adt.agents.<slug>.args` | list | none | [Coding agents](/agents/coding-agents#agents-by-tool) |
| `adt.agents.<slug>.url` | string | none | [Coding agents](/agents/coding-agents#open-an-application-instead) |
| `adt.agents.<slug>.env` | map or list of maps | none | [Coding agents](/agents/coding-agents#api-keys-from-your-secrets) |
| `adt.agents.<slug>.opAccount`, `.unless`, `.answers` | | | [Automation](/configuration/automation) |
| `adt.agentActions.pullRequests.<slug>`, `adt.agentActions.issues.<slug>` | `true` or action | built-in | [Coding agents](/agents/coding-agents#prompts) |
| `adt.agentActions.pullRequests.review`, `.fix`, `adt.agentActions.issues.analyze`, `.fix` | `true` or action | the default actions, the only ones `true` takes | [Coding agents](/agents/coding-agents#prompts) |
| `adt.agentActions.pullRequests.<slug>.name`, `.icon`, `.prompt`, `.state`, `.labels`, `.author`, `.reviewer`, `.assignee`, `.draft` | action | the default action | [Coding agents](/agents/coding-agents#prompts) |
| `adt.agentActions.issues.<slug>.name`, `.icon`, `.prompt`, `.state`, `.labels`, `.author`, `.assignee` | action | the default action | [Coding agents](/agents/coding-agents#prompts) |
| `adt.mcp.enabled` | boolean | `false` | [Agent permissions](/configuration/mcp) |
| `adt.mcp.notifications` | boolean | `adt.notifications` | [Agent permissions](/configuration/mcp) |
| `adt.mcp.skills` | boolean | `true` | [Agent skills](/agents/skills#serve-them-over-mcp) |
| `adt.mcp.timeout` | integer | `120` | [Agent permissions](/configuration/mcp) |
| `adt.mcp.ownTerminals` | `allow`, `ask` | `allow` | [Agent permissions](/configuration/mcp#agents-and-shell-commands) |
| `adt.mcp.default` | rules | read allow, others ask | [Agent permissions](/configuration/mcp#from-general-to-precise) |
| `adt.mcp.commands`, `.scripts`, `.files`, `.terminals`, `.certificates`, `.devtool`, `.integrations` | rules | `adt.mcp.default` | [Agent permissions](/configuration/mcp#from-general-to-precise) |
| `adt.mcp.clients.level`, `.allow`, `.deny` | level, lists | `ask` | [Agent permissions](/configuration/mcp#agents-and-shell-commands) |
| `adt.mcp.shell.level`, `.allow`, `.deny` | level, lists | `deny` | [Agent permissions](/configuration/mcp#agents-and-shell-commands) |

## sections.&lt;slug&gt;

| Key | Type | Default | Page |
|---|---|---|---|
| `name` | string | the slug | [Sections](/configuration/sections) |
| `description` | string | none | [Sections](/configuration/sections) |
| `path` | string | `sectionPath` | [Sections](/configuration/sections) |
| `restore.name`, `restore.args` | string, list | `Restore` | [Sections](/configuration/sections) |
| `notifications` | boolean | `adt.notifications` | [Sections](/configuration/sections) |
| `mcp` | rules | `adt.mcp.default` | [Agent permissions](/configuration/mcp) |
| `integrations.<slug>` | map | | [Integrations](/configuration/integrations) |
| `icons`, `lines` | list of `integration:<slug>` | none | [Sections](/configuration/sections) |
| `sort` | `config`, `name`, `manual` | `adt.sidebar.sort` | [Sections](/configuration/sections) |
| `order` | list | none | [Sections](/configuration/sections) |
| `collapsible` | boolean | `false` | [Sections](/configuration/sections#folding-a-section) |
| `git` | boolean | `true` | [The Git page](/configuration/git#without-git) |
| `gitList` | boolean | `adt.git.list` | [The Git page](/configuration/git#without-git) |
| `worktrees` | `true`, `false` or `{ copy }` | `false` | [Worktrees](/configuration/worktrees) |
| `worktrees.copy` | list of globs | none | [Worktrees](/configuration/worktrees#local-files) |
| `meta.icon` | Iconify name | `lucide:folder-tree` | [Sections](/configuration/sections) |

## projects.&lt;slug&gt;

| Key | Type | Default | Page |
|---|---|---|---|
| `section` | section slug | `uncategorized` | [Projects](/configuration/projects) |
| `name` | string | the slug | [Projects](/configuration/projects) |
| `description` | string | none | [Projects](/configuration/projects) |
| `path` | string | the slug | [Projects](/configuration/projects) |
| `restore.name`, `restore.args` | string, list | `Restore` | [Projects](/configuration/projects) |
| `notifications` | boolean | section | [Projects](/configuration/projects) |
| `env` | map or list of maps | none | [Projects](/configuration/projects) |
| `shell` | string | `adt.shell` | [Projects](/configuration/projects) |
| `killSignal` | string | `SIGTERM` | [Projects](/configuration/projects) |
| `mcp` | rules | section | [Agent permissions](/configuration/mcp) |
| `default.action` | shortcut | none | [Projects](/configuration/projects) |
| `default.trigger` | `icon`, `row`, `row-icon` | `icon` | [Projects](/configuration/projects) |
| `default.icon` | `own` or Iconify name | by type | [Projects](/configuration/projects) |
| `icons`, `lines` | list of shortcuts | none | [Projects](/configuration/projects) |
| `ports.<name>` | port | none | [Projects](/configuration/projects#ports) |
| `worktrees` | `false` | `true` in a section offering worktrees | [Worktrees](/configuration/worktrees#leave-a-project-out) |
| `git` | boolean | section | [The Git page](/configuration/git#without-git) |
| `gitList` | boolean | section | [The Git page](/configuration/git#without-git) |
| `meta.icon` | Iconify name | `lucide:folder-tree` | [Projects](/configuration/projects) |
| `commands.<slug>.name` | string | the slug | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.args` | list of strings, numbers, inputs | required | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.env` | map or list of maps | none | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.shell` | string | project | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.killSignal` | string | `SIGTERM` | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.detached` | boolean | `false` | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.prompt` | boolean | `false` | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.startWithSection` | boolean | `false` | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.form` | `dialog`, `inline`, `inlineExpanded`, `page` | `dialog` | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.notifications` | boolean | project | [Commands and scripts](/configuration/commands) |
| `commands.<slug>.opAccount`, `.unless`, `.answers` | | | [Automation](/configuration/automation) |
| `commands.<slug>.mcp` | rules | `adt.mcp.commands` | [Agent permissions](/configuration/mcp) |
| `commands.<slug>.meta.icon` | Iconify name | `ph:terminal` | [Commands and scripts](/configuration/commands) |
| `scripts[]` | path or map | none | [Commands and scripts](/configuration/commands) |
| `scripts[].path`, `.prompt`, `.form`, `.only`, `.mcp` | | `form: inline` | [Commands and scripts](/configuration/commands) |
| `scripts[].scripts.<file>.prompt`, `.args`, `.form`, `.mcp` | | | [Commands and scripts](/configuration/commands) |
| `services.<slug>.host`, `.hosts` | string or list | required | [Services](/configuration/services) |
| `services.<slug>.target` | port, `host:port`, URL or list | required | [Services](/configuration/services) |
| `services.<slug>.tls`, `.preserveHost` | boolean | `false` | [Services](/configuration/services) |
| `services.<slug>.path`, `.pathNot`, `.prefix` | string | none | [Services](/configuration/services) |
| `services.<slug>.headers`, `.cookies` | map of texts | none | [Services](/configuration/services#add-headers-and-cookies-headers-cookies) |
| `services.<slug>.opAccount` | string | none | [Services](/configuration/services#add-headers-and-cookies-headers-cookies) |
| `services.<slug>.access` | `local`, `network` | `local` | [Services](/configuration/services) |
| `services.<slug>.meta.icon` | Iconify name | `lucide:globe` | [Services](/configuration/services) |
| `files.<slug>.name` | string | the slug | [Files](/configuration/files) |
| `files.<slug>.path` | string | required | [Files](/configuration/files) |
| `files.<slug>.type` | `files`, `agentSkills` | `files` | [Files](/configuration/files) |
| `files.<slug>.restore` | command slug | none | [Files](/configuration/files) |
| `files.<slug>.commands` | list of command slugs | none | [Files](/configuration/files) |
| `files.<slug>.mcp` | rules | `adt.mcp.files` | [Agent permissions](/configuration/mcp) |
| `files.<slug>.showHidden` | boolean | `false` | [Files](/configuration/files#reference) |
| `files.<slug>.include` | list of globs | every file | [Files](/configuration/files#show-only-some-files) |
| `files.<slug>.exclude` | list of globs | none | [Files](/configuration/files#show-only-some-files) |
| `files.<slug>.mcpSkills` | `true`, list of globs | `false` | [Agent skills](/agents/skills#serve-them-over-mcp) |
| `integrations.<slug>` | map | | [Integrations](/configuration/integrations) |

## integrations.&lt;slug&gt;

Also under `sections.<slug>.integrations.<slug>`, `projects.<slug>.integrations.<slug>` and `adt.git.repositories[].integrations.<slug>`.

| Key | Type | Default | Page |
|---|---|---|---|
| `name` | string | required | [Integrations](/configuration/integrations#integration) |
| `icon` | Iconify name | by type | [Integrations](/configuration/integrations#integration) |
| `type` | `web`, `pullRequests`, `issues` | `web` | [Integrations](/configuration/integrations#integration) |
| `url` | string | origin remote for forges | [Integrations](/configuration/integrations#integration) |
| `embed`, `rightSidebar` | boolean | `true` | [Integrations](/configuration/integrations#web-pages) |
| `provider` | `github`, `gitlab` | guessed | [Integrations](/configuration/integrations#pull-requests-and-issues) |
| `token`, `opAccount` | string | none | [Integrations](/configuration/integrations#pull-requests-and-issues) |
| `refresh` | number | `5` | [Integrations](/configuration/integrations#what-you-see) |
| `badge` | boolean | `true` | [Integrations](/configuration/integrations#tabs-and-the-sidebar-count) |
| `filters.<slug>` | filter | Open, Merged, Closed, All, Mine, Review requested; for issues Open, Closed, All, Assigned, Mine | [Integrations](/configuration/integrations#filter) |
| `filters.<slug>.name`, `.badge` | string, boolean | required, `false` | [Integrations](/configuration/integrations#filter) |
| `filters.<slug>.state`, `.labels`, `.author`, `.reviewer`, `.assignee`, `.draft` | criteria | `state: open` | [Integrations](/configuration/integrations#filter) |
| `agentActions` | `true`, `false` or map of actions | none | [Integrations](/configuration/integrations#action-of-agents) |
| `agentActions.<slug>.name`, `.icon`, `.prompt`, `.state`, `.labels`, `.author`, `.reviewer`, `.assignee`, `.draft` | | the default action; `reviewer` and `draft` for pull requests only | [Integrations](/configuration/integrations#action-of-agents) |
| `mcp` | rules | `adt.mcp.integrations` | [Agent permissions](/configuration/mcp) |
| `unless`, `answers` | | not applied to the token | [Integrations](/configuration/integrations#pull-requests-and-issues) |

## loadBalancers.&lt;domain&gt;

| Key | Type | Default | Page |
|---|---|---|---|
| `crt`, `key` | path or PEM | required | [Certificates](/configuration/certificates) |
| `warn` | integer | `30` | [Certificates](/configuration/certificates) |
| `mcp` | rules | `adt.mcp.certificates` | [Agent permissions](/configuration/mcp) |
| `acme.trigger` | `button`, `auto`, `both` | `button` | [Certificates](/configuration/certificates) |
| `acme.before` | integer | `30` | [Certificates](/configuration/certificates) |
| `acme.lego.<option>` | value, boolean or list | none | [Certificates](/configuration/certificates) |
| `acme.command` | list | none | [Certificates](/configuration/certificates) |
| `acme.env` | map | none | [Certificates](/configuration/certificates) |
| `acme.opAccount`, `.unless`, `.answers` | | | [Automation](/configuration/automation) |

## bootstrap

| Key | Type | Default | Page |
|---|---|---|---|
| `bootstrap.<slug>.action`, `.check` | `command:<project>/<command>` or a list | required | [Bootstrap](/configuration/bootstrap#the-action-and-its-check) |
| `bootstrap.<slug>.startup` | boolean | `false` | [Bootstrap](/configuration/bootstrap#when-it-is-checked) |
| `bootstrap.<slug>.cron` | string | none | [Bootstrap](/configuration/bootstrap#when-it-is-checked) |
| `bootstrap.<slug>.confirm` | boolean | `true` | [Bootstrap](/configuration/bootstrap#run-without-asking) |
| `bootstrap.<slug>.prompt` | boolean | the `prompt` of the command | [Bootstrap](/configuration/bootstrap#dialog-or-terminal) |
| `bootstrap.<slug>.name` | string | the command, else the slug | [Bootstrap](/configuration/bootstrap) |
| `bootstrap.<slug>.path` | path | `workspace`, else the home folder | [Bootstrap](/configuration/bootstrap#the-action-and-its-check) |
| `bootstrap.<slug>.env` | map | none | [Bootstrap](/configuration/bootstrap#the-action-and-its-check) |

## passthrough[] and dns

| Key | Type | Default | Page |
|---|---|---|---|
| `passthrough[].hosts` | list of hosts or `*.<domain>` | required | [Network and DNS](/configuration/network) |
| `passthrough[].target` | `host:port` | required | [Network and DNS](/configuration/network) |
| `passthrough[].access` | `local`, `network` | `local` | [Network and DNS](/configuration/network) |
| `dns.enabled` | boolean | `true` | [Network and DNS](/configuration/network#turn-it-off-or-move-it) |
| `dns.port` | integer | `53` | [Network and DNS](/configuration/network) |
| `dns.access` | `local`, `network` | `local` | [Network and DNS](/configuration/network) |
| `dns.upstream` | `<host>[:<port>]` | the system | [Network and DNS](/configuration/network#chain-several-devtools) |
| `dns.records.<slug>.names` | list of hosts or `*.<domain>` | required | [Network and DNS](/configuration/network) |
| `dns.records.<slug>.address` | IPv4 or `auto` | required | [Network and DNS](/configuration/network) |

## environment

| Key | Type | Default | Page |
|---|---|---|---|
| `environment.folder` | path | parent of the configuration folder | [Environment](/configuration/environment/#the-environment-folder) |
| `environment.backends.<name>.type` | `cdn`, `s3`, `sftp`, `git`, `scripts` | required | [Backends](/configuration/environment/backends) |
| `environment.backends.<name>.default` | boolean | `false` | [Backends](/configuration/environment/backends#the-default-backend) |
| `environment.backends.<name>.encryption.key`, `.encryption.password`, `.encryption.prompt` | one of them | none | [Encryption](/configuration/environment/encryption) |
| `environment.backends.<name>.groups.pull`, `.push` | list of groups or `false` | everyone | [Backends](/configuration/environment/backends) |
| `environment.sections.by` | `folder`, `type` | `folder` | [Environment](/configuration/environment/) |
| `environment.sections.names` | map of texts | none | [Environment](/configuration/environment/) |
| `environment.backends.<name>.url` (cdn) | string | required | [CDN](/configuration/environment/cdn) |
| `environment.backends.<name>.bucket`, `.prefix`, `.endpoint`, `.region`, `.accessKeyId`, `.secretAccessKey`, `.pathStyle` (s3) | | `bucket` required | [S3](/configuration/environment/s3) |
| `environment.backends.<name>.host`, `.port`, `.username`, `.path`, `.privateKey`, `.passphrase`, `.password` (sftp) | | `host`, `username` required | [SFTP](/configuration/environment/sftp) |
| `environment.backends.<name>.url`, `.branch`, `.path` (git) | | `url` required | [Git](/configuration/environment/git) |
| `environment.backends.<name>.list`, `.download`, `.upload`, `.remove`, `.cwd`, `.env` (scripts) | | commands required | [Scripts](/configuration/environment/scripts) |
| `environment.encryption[].paths` | list of globs | required | [Encryption](/configuration/environment/encryption#encrypt-files-by-path) |
| `environment.encryption[].key`, `.password`, `.prompt` | | one required | [Encryption](/configuration/environment/encryption#encrypt-files-by-path) |
| `environment.mcp` | rules | `adt.mcp.default` | [Agent permissions](/configuration/mcp) |
| `environment.files[]` | path or map | none | [Environment](/configuration/environment/#files) |
| `environment.files[].path`, `.display`, `.local`, `.sync` | | `true` | [Environment](/configuration/environment/#files) |
| `environment.files[].ignore` | list of key paths | none | [Environment](/configuration/environment/#ignored-keys) |
| `environment.databases[].path`, `.engine`, `.container` | | required | [Environment](/configuration/environment/#databases) |
| `environment.databases[].database` | string | the database of the image | [Environment](/configuration/environment/#databases) |
| `environment.databases[].format`, `environment.buckets[].format` | `devtool`, `native` | `devtool` | [Environment](/configuration/environment/#databases) |
| `environment.buckets[].path`, `.bucket` | | required | [Environment](/configuration/environment/#buckets-and-s3) |
| `environment.<list>[].groups.pull`, `.push` | list of groups or `false` | the backend | [Backends](/configuration/environment/backends) |
| `environment.redis[].path`, `.url` | | required | [Environment](/configuration/environment/#redis) |
| `environment.<list>[].pull.cron`, `.pull.startup` | string, boolean | none | [Environment](/configuration/environment/#pull-on-a-schedule) |
| `environment.<list>[].backend` | string | the default backend | [Backends](/configuration/environment/backends#choose-the-backend-of-an-item) |
| `environment.<list>[].encryption.key`, `.encryption.password`, `.encryption.prompt` | one of them | `environment.encryption` | [Encryption](/configuration/environment/encryption) |
| `environment.<list>[].mcp` | rules | `environment.mcp` | [Agent permissions](/configuration/mcp) |
| `environment.s3.endpoint`, `.accessKeyId`, `.secretAccessKey` | string | required | [Environment](/configuration/environment/#buckets-and-s3) |
| `environment.s3.region` | string | `us-east-1` | [Environment](/configuration/environment/#buckets-and-s3) |

## auth

| Key | Type | Default | Page |
|---|---|---|---|
| `auth.type` | `openid` | `openid` | [Sign-in](/configuration/auth) |
| `auth.name` | string | none | [Sign-in](/configuration/auth) |
| `auth.issuer` | string | required | [Sign-in](/configuration/auth) |
| `auth.clientId` | string | required | [Sign-in](/configuration/auth) |
| `auth.callbackPort` | integer | `6732` | [Sign-in](/configuration/auth) |
| `auth.scopes` | list of strings | `[ openid, offline_access, groups, profile ]` | [Sign-in](/configuration/auth#scopes) |

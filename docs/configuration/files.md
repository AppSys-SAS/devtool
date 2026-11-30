---
description: Edit the files of a project from the devtool, preview Markdown, and manage agent skills.
---

# Files

A folder of files gives a project an editor inside the devtool: configuration files, `.env` files,
documentation, prompts. You open it from the project page or from a button of the sidebar, without
switching to your IDE.

With `type: agentSkills`, the same folder becomes an editor of agent skills, the instructions coding
agents such as Claude Code or Codex load.

## A first folder of files

```yaml [config.yml]
projects:
  api:
    files:
      config: { name: Configuration, path: config }
```

`config` is the slug of the folder, `path` is relative to the project. The folder may not exist yet:
the devtool still lists it, and `restore` (below) can bring it back.

Files and folders whose name starts with a dot (`.env`, `.github`) are hidden. `showHidden: true` shows
them, for you and for the agents; `.git` stays hidden in any case, whatever the case of its name.

The page of a folder lists its files and edits them. A Markdown file (`.md`, `.markdown`) shows a
**Preview** button that renders it next to the editor; its YAML front matter is left out of the
preview. The preview is off until you turn it on.

<demo-screenshot name="markdown" alt="A folder of files, a Markdown file and its preview" />

## Show only some files

`include` and `exclude` narrow a folder to some of its files, with globs relative to `path`. Say a project
gathers the local configuration of a monorepo: its `.env` files, the `settings.local.*` files of its services
and a templates folder, without the sources nor anything else of the repository.

```yaml [config.yml]
projects:
  configs:
    name: Configs
    path: ~/code/shop
    files:
      local:
        name: Local configuration
        path: .
        include:
          - services/*/.env
          - services/*/.env.example
          - services/**/config/settings.local.*
          - .acme/templates/**
        exclude: [ "**/node_modules" ]
```

- With `include`, a file shows only when one of its globs matches its path, and a folder only when it
  can lead to such a file and holds something shown (or nothing at all). Without `include`, every file
  shows, as before.
- `exclude` hides what one of its globs matches, a folder with everything it holds, even when `include`
  matches it. The devtool never reads an excluded folder, nor, with `include`, a folder that cannot lead
  to an included file: a large `node_modules` costs nothing. Name the folder itself (`**/node_modules`):
  `**/node_modules/**` hides what it holds but still lists the folder.
- **Names starting with a dot.** In `include`, wildcards (`*`, `**`, `?`) never match a name starting
  with a dot unless `showHidden: true`, while a dot name written out matches: `services/*/.env` and
  `.acme/templates/**` reach the `.env` files and the templates with `showHidden` off, while the dot
  files inside the templates stay hidden. A dot name written out after two `**` (`a/**/b/**/.env`) may not
  match: write a narrower glob. With `include`, this rule replaces `showHidden`'s own hiding. `exclude`
  wildcards match dot names too (`*.key` hides `.ssh.key`). `.git` stays hidden in any case, whatever
  the case of its name.
- What the folder does not show is out of reach, for you and for the agents: reading, writing, creating,
  renaming or removing it is refused with `<path> is outside the include/exclude of <space>`, the same
  answer whether the path itself exists or not. Creating or moving something where it would not show
  is refused too. Something hidden still shows through what cannot be done because it lies there: a
  path going through a hidden file, or a creation over one, is refused or fails.
- With `include` or `exclude`, a folder holding a file or folder these patterns hide cannot be renamed
  nor removed from the page, which would move or delete it unseen; nor can a folder be moved where a
  file it shows would no longer show. What the page hides without them goes with the folder as before:
  dot files while `showHidden` is off (a `.DS_Store`, with `exclude` only), `.git` and what it holds,
  the items moved aside until a change is kept, symbolic links and special files (sockets, FIFOs). With
  `include`, a dot file no glob reaches counts as hidden by the patterns.
- Globs follow the syntax of the configuration `include` ([minimatch](https://github.com/isaacs/minimatch):
  `*`, `**`, `?`, `[abc]`, `{a,b}`) and are matched case-sensitively against the names as they are on
  the disk: another spelling of a path (another case on macOS, another Unicode form, `..`) leads to the
  same decision as the file itself. A glob naming a folder (`services/web`) shows no file in it: write
  `services/web/**`.
- A folder of `type: agentSkills` follows the same rules, and so does the catalog of its skills
  [served over MCP](/agents/skills#serve-them-over-mcp): a skill is served only when its `SKILL.md`
  shows, with the files of it that show.

## Open the files from the sidebar

Use the [shortcut](/configuration/projects) `files:<slug>`: as an icon of the project row, as a row under
it, or as what the project does by default.

```yaml [config.yml]
projects:
  secrets:
    path: ~/secrets
    default: { action: "files:env", trigger: row }
    files:
      env: { name: Environment files, path: . }
```

Here a click on the **secrets** row opens its files directly.

## Commands next to the files

`commands` shows buttons for some commands of the project on the page of the folder, for instance to
reload the configuration you just changed. `restore` names a command that brings the folder back when
it is missing, such as a `git clone` or a download.

```yaml [config.yml]
projects:
  secrets:
    path: ~/secrets
    commands:
      pull: { name: Pull secrets, args: [ ./pull.sh ] }
      check: { name: Check, args: [ ./check.sh ] }
    files:
      env: { name: Environment files, path: env, restore: pull, commands: [ check ] }
```

::: warning `default` is not a slug of files
A folder of files named `default` is refused, with the warning
`is replaced by default: { action: files:<slug> }`. Use another slug, and name it in the `default` of
the project.
:::

## Agent skills

An agent skill is a folder holding a `SKILL.md`: a YAML header with a `name` and a `description`, then
the instructions in Markdown. Agents read the description to decide when to load the skill.

```yaml [config.yml]
projects:
  agents:
    path: ~/.agents
    files:
      skills: { name: Skills, path: skills, type: agentSkills }
  api:
    files:
      skills: { name: Skills, path: .claude/skills, type: agentSkills }
```

```md [skills/release-notes/SKILL.md]
---
name: release-notes
description: Writes the release notes of a version from its merged pull requests.
---

List the pull requests merged since the last tag, group them by type, then...
```

With `type: agentSkills`, each folder at the root of `path` is one skill. The page lists the skills with
their description, and points out what does not follow the format:

- the file does not start with a YAML header between `---` lines, or the header is not a YAML map;
- `name` is missing, does not match the folder, or is not made of lowercase letters, digits and single
  hyphens (64 characters at most);
- `description` is missing, or longer than 1024 characters.

You edit a skill as a **form** (name, description, instructions) or as its **source**. Other keys of the
header are kept as they are. A `SKILL.md` whose header is not a YAML map is not saved. Creating a new
folder at the root creates a new skill, with its `SKILL.md`.

<demo-screenshot name="skills" alt="The editor of agent skills, a skill shown as a form" />

The `SKILL.md` file is found whatever the case of its name.

::: tip The devtool ships its own skills
The [agent skills](/agents/skills) of the devtool teach agents to use its MCP server. Declare their
folder with `type: agentSkills` to read and edit them here.
:::

## What agents may do with the files

`mcp` sets what agents connected to the [MCP server](/agents/mcp-server) may do with the folder. Folders
of files accept a level of their own, `keys`: agents see the keys of the files and the type of each
value, never the values, and change them with `update_keys` only. See
[Agent permissions](/configuration/mcp).

```yaml [config.yml]
projects:
  api:
    files:
      config: { name: Configuration, path: config, mcp: { read: keys, write: keys } }
```

## Reference

### `projects.<project>.files.<slug>`

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `name` | string | the slug | Title of the page. |
| `path` | string | required | Folder, relative to the project. It may not exist yet. |
| `type` | `files` or `agentSkills` | `files` | A plain editor, or one agent skill per folder. |
| `restore` | command slug | | Command of the project restoring the folder when it is missing. |
| `commands` | list of command slugs | | Commands of the project shown on the page. |
| `mcp` | level or levels | inherited | What agents may do; `keys` is allowed. |
| `showHidden` | boolean | `false` | Show the files and folders whose name starts with a dot (`.env`, `.github`...). `.git` is never shown. |
| `include` | list of globs | every file | [Show only the files](#show-only-some-files) matching one of them, relative to `path`. |
| `exclude` | list of globs | none | [Hide](#show-only-some-files) the files and folders matching one of them, even when `include` matches. |
| `mcpSkills` | `true` or list of globs | `false` | `agentSkills` only: [serve its skills over MCP](/agents/skills#serve-them-over-mcp). |

### Warnings

- `is replaced by default: { action: files:<slug> }`: a folder of files is named `default`.
- `type: must be files or agentSkills`: the folder is dropped.
- `include` or `exclude`: the folder is dropped, never shown with more files than asked.
  - `must be a list of glob patterns, such as [ "services/*/.env" ]`: not a list, or an item that is not a
    text or is empty.
  - `must list at least one glob pattern`: `include: []`.
  - `"<glob>" is a negation, which is not supported: list what to hide in exclude`: the glob starts with `!`.
  - `"<glob>" is absolute: write it relative to the folder of files`.
  - `"<glob>" goes up with ..: write it relative to the folder of files`.
  - `"<glob>" holds a backslash: separate folders with /`.
  - `"<glob>" holds an empty or . segment: write it such as services/*/.env, without ./, // nor a trailing /`:
    such a glob would never match.
  - `"<glob>" is not a valid glob: <why>`: the glob is refused by the matcher, such as one longer than
    64 KiB.
  - `"<glob>" expands to more than 1000 alternatives or 1000000 characters: split it`: its `{a,b}`
    braces multiply too much.
  - `"<glob>" holds braces that do not expand to alternatives: write complete sets such as {a,b}, or a shorter glob`:
    a `{` or `}` without its set, or a set the expansion gives up on. To reach a name holding braces,
    write `?` in their place (`file?1?.txt`).

  A glob longer than 80 characters is cut in the warning.

  These checks apply to each alternative of `{a,b}` as well.
- `showHidden: must be true or false`: hidden files stay hidden.
- `mcpSkills: only applies to files of type agentSkills`,
  `mcpSkills: must be true or a list of skill folders, such as [ review, "deploy-*" ]`: no skill is served.
- `restore: must name a command of the directory`.
- `commands: unknown commands <slugs>`: the unknown ones are left out.

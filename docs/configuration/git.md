---
description: The Git page - the repositories of your projects, their checkouts, history, pull requests and issues, and the git actions of every day.
---

# The Git page

The Git page lists the git repositories of your projects. For each one it shows its main folder and its
worktrees, its history, and its pull requests and issues. Turn it on, with its link in the sidebar:

```yaml [config.yml]
adt:
  sidebar:
    git: true
```

While it is off, the default, the devtool uses git on none of your repositories: the
[integrations](/configuration/integrations) listing pull requests and issues open the page of their repository
with those tabs alone. See [Without git](#without-git).

## What you see

The list on the left holds one row per repository, named after its `origin` repository on its forge
(`acme/shop`), else after its folder. A dot tells changes are not committed; the second row gives the
branch of the main folder, how far it is ahead (↑) and behind (↓), and how many pull requests and issues
wait for you, counted like in the sidebar.

A repository has these tabs:

- **Checkouts**: the main folder, then each worktree. Each one shows its branch, the branch it follows, its
  last commit and its changed files, as a list or as a tree of their folders. Click a file to see its diff;
  tick it to stage it, untick it to unstage it; the arrow at its right, or its menu on a right click, throws
  its changes away after a confirmation. In the diff of a file, **Stage**, **Unstage** or **Discard** act on the
  changed lines selected, or on the change the cursor is in, the other changes of the file left as they are; a file
  not tracked, renamed or in conflict is staged whole. A diff shows text files up to 10 MB on each side; an image
  (PNG, JPEG, GIF, WebP, BMP, ICO, AVIF), a video (MP4, MOV, WebM, OGV) or a PDF up to 100 MB shows its two versions
  side by side, read by the browser as it shows them, and the eye of a Markdown or SVG file shows them rendered
  rather than as code. The up and down arrows move from file to file in the lists of files. Write a message and **Commit**, or tick **Amend** to replace the last commit
  with what the index holds and the message, the last message given first. **Undo**, next to the last commit, takes
  it off the branch, its changes back in the index. The menu of a file not tracked adds it, its folder or every file
  of its extension to the `.gitignore` of the checkout; the menu of a tracked file shows its history (see
  [History of a file](#history-of-a-file)), and the menu of a tracked folder shows its history in Tree. **Open a
  terminal in the checkout**, in the menu of a file or on the card of the checkout, opens a terminal of the devtool
  at its root, among the terminals of the project leading to the repository (its copy in a worktree when the
  worktree holds one).
  **New worktree** adds one in
  `.worktrees/<name>` on a new branch; a worktree whose folder is gone can be removed from its card.
- **Stash**: the stashes of the repository, shared by its checkouts. **New stash** puts the changes of a
  checkout aside, with or without its untracked files, or only what is staged; **Keep the index** leaves what is
  staged in the index as well; **Apply**, **Pop** and **Drop** act on a stash; a file
  or a folder of a stash can be brought back alone, after a confirmation when it would lose changes, and the menu of
  a file shows its history from the checkout chosen.
- **Tree**: the history of every branch, drawn as a graph. Filter it by a text of the message, authors (you, as
  `user.email` of the repository, or anyone who committed, several at once), a period (the last hours, days, weeks,
  months or years, or an interval to the minute), a file or folder the commits change; **Clear** shows it all again.
  The view options show the picture of the author of each commit, from the forge of the repository when it has an
  integration of pull requests (its initials otherwise), and the **Avatar graph** draws each commit as that picture
  on wider, rounded lines. Rest the pointer on an author, here or in any other list of commits or branches, to see who
  they are on the forge, when it knows them.
  **Only its history**, next to the checkout chosen above the history, shows the history of the
  branch that checkout has checked out alone, and the changes it has not committed yet sit on top, on their own row:
  click it to stage them and commit, as in Checkouts. The **Branches** filter leaves merges out, and shows the history
  of every branch, remote branch and tag but those hidden: hide the local branches, the branches of a remote or the
  tags at once, or one branch or tag from its eye (in the filter, the Branches and Tags tabs) or the menu of its
  commit; tick branches, or **Show alone** a reference from the menu of its commit, to show only their history, or
  only the commits the default branch does not hold yet with **Only commits not on**. The
  commits only hidden references lead to are left out, the references hidden and shown alone are kept for each
  repository, and the **Alone** and **Hidden** tabs of the filter list them to show them again. Click a commit to see
  its files and their diff. Right-click
  it to cherry-pick it or revert it in the checkout chosen above the history, create a branch, a worktree or a tag
  (annotated when given a message) from it, check it out
  alone (detached HEAD), reset the branch of that checkout to it (soft keeps the changes staged, mixed keeps them
  unstaged, hard throws them away), or copy its hash or message. A merge commit is cherry-picked or reverted against
  its first parent. Cmd-click (Ctrl-click off macOS) a second commit, or **Mark for comparison** then **Compare
  with** from the menus, to see what changes from one to the other. The menu of a file of a commit shows its history
  from that commit.
  **Reflog** lists every place HEAD of the checkout was, to bring back a commit a reset or a deleted branch left:
  create a branch on it, or reset to it.
- **Branches**: the local branches and those of the remotes, as a tree of their names. Each one tells the
  branch it follows and how far, whether the default branch holds it (`merged`) and where it is checked out.
  Create a branch, rename one, switch the main folder to one, merge one into the branch of the main folder or rebase
  that branch onto one, make a local branch follow a branch of a remote or none, or delete branches: the local ones you
  select (**Remote gone** and **Merged** select them for you), or a branch of a remote on that remote. **Tags** lists
  the tags: create one on the commit of the main folder, push one to `origin` (or the only remote), delete one here
  or on that remote.
- **Pull requests** and **Issues**: the same lists as the integrations of its projects, with a **Files** tab
  on each pull request. Rest the pointer on a link to a pull request, an issue or a commit to see what it is, in any
  repository of a forge an integration reads.
- **Pipelines**: the last pipelines of the whole repository, or of the branch chosen above them, with their jobs,
  logs and artifacts. The Branches tab opens those of a branch from its row or its menu. Retry or cancel a pipeline
  or a job, or **Run a pipeline** on a branch, when the forge lets you: GitLab runs the pipeline of the branch; on
  GitHub, choose one of the workflows of the branch with the `workflow_dispatch` event and fill its inputs. This tab
  comes with an integration of pull requests and uses its token.

**Fetch** fetches every remote and forgets the branches gone from them. **Pull** and **Push** first show the
commits they would bring or send; with nothing known to bring, Pull fetches and fast-forwards at once, and
Push is off with nothing to send. Pull fast-forwards when it can, else **Rebase** replays your commits on
top of the remote branch and **Merge** merges it. Push sends the branch to the one it follows; a branch
following nothing is pushed to `origin` under its own name, and follows it afterwards; a branch following a remote
branch of another name is never pushed there, as git refuses by default. Once the branch and the
one it follows diverged (after an amend, an undo or a rebase of pushed commits), **Force push** replaces the remote
branch after a confirmation, with `--force-with-lease --force-if-includes`: git refuses when the remote branch holds
commits not fetched yet, so that nobody else's work is lost. A protected branch (see below) is never force pushed.

## History of a file

**Show the history of the file**, in the menu of a file of a checkout, of a commit, of a stash or of a pull request,
opens a window listing the commits that changed the file, the newest first, read by pages as the list scrolls, and
followed through its renames as `git log --follow` follows them. The history starts from the commit the checkout has
checked out, from the commit shown, or from the last commit of the pull request (the commit the main folder has
checked out when the repository does not hold it, as the window tells). Filter the commits by message, author or
hash, and move with the up and down arrows. For the commit chosen, **Diff** shows what it changed in the file, **File**
the file it gives, and **Against the working copy** that file against the one on disk in the checkout (the main folder
when none is chosen). **Show in Tree** opens the commit in the history of the repository, **Blame here** tells which
commit last changed each line of the file as that commit holds it, and **Restore this version** writes the file on
disk as that commit holds it, its index left as it is, after a confirmation that tells when its changes are lost.

## Conflicts

A pull, a stash applied or popped, a merge, rebase, cherry-pick or revert, started from the page or elsewhere, can
stop on conflicts. The checkout then shows the operation in progress and **Resolve** opens the conflict tool:

- the files in conflict on the left; for the one chosen, **Ours** (the checkout; during a rebase, the
  branch rebased onto), **Result** and **Theirs** (what is brought), the common ancestor with **Base**, and
  the result between the sides or under them;
- each conflict is highlighted in every column. Tick a whole side of it, or single lines in the margin, to
  build the result: the lines of the side ticked first come first, and unticking everything brings the
  conflict back. **Ours**, **Theirs**, **Both** and **Both, theirs first** resolve the conflict shown,
  **All ours** and **All theirs** every conflict left, keeping the lines git merged by itself. The result
  can also be edited by hand; **F7** and **Shift+F7** go from a conflict to the next;
- **Mark resolved** writes the result and stages the file, only while it is the file read: changed
  meanwhile, it must be read again. A binary file, or one deleted on a side, is resolved by taking one side
  whole or by deleting it;
- **Continue** ends the operation once no file conflicts (a merge is committed with its message), **Skip**
  leaves out the commit a rebase, cherry-pick or revert stopped on, and **Abort** brings the checkout back
  to how it was before, each after a confirmation when it loses work. The conflicts of a stash have no
  operation to continue: the stash is kept, drop it once resolved.

**Resolve with AI** starts one of your agents in the checkout on every file in conflict. Its prompt is
`adt.git.conflictPrompt`: `%{ADT:OPERATION}` gives the operation (`stash` for a stash), `%{ADT:BRANCH}` the
branch, `%{ADT:FILES}` the files in conflict, one per line. The default one asks the agent to resolve and
stage the files, and to leave continuing or aborting to you.

Every command changing a repository runs in the background, without a terminal: its checkout, or the
Branches tab for a change of a branch, shows it while it runs, with a **Stop** button, then how it ended and
what git wrote, until the next command or until you dismiss it. Git cannot ask anything there: a remote
needs a credential helper or an SSH agent (1Password included), and a password or passphrase typed by hand
makes the command fail with git's message. A command still running after 15 minutes is stopped.

Git keeps your work safe: it refuses to switch branch over changes it would lose, to pull a history that
diverged, or to add a worktree on a branch already checked out, and the page never forces any of these. Some
things lose work on purpose, each after a confirmation saying so: throwing away the changes of files, deleting
local branches whose commits no other branch or tag holds (the confirmation counting the commits lost with all of
them), resetting hard, force pushing, and aborting or skipping an operation in conflict. `main`, `master`, the
default branch of the repository and the branches its forge protects are never deleted, renamed or force pushed. One command at a time runs
in a checkout, whatever tab started it; **Stop** asks git to stop, so that it cleans up after itself, and kills
it a few seconds later only if it did not.

## Which repositories

The page shows the repository of the folder of every section and of every project. A repository several of them
lead to shows once.

### Without git

`git: false` on a section or a project turns git off for its repository, and `adt.sidebar.git: false` for every
repository. The page then shows its pull requests, issues and pipelines alone, opened from the links of their
integrations: no checkout, stash, tree or branch is shown or read, and no git action is offered. A
repository without such an integration is left out.

The closest setting wins: the project, else its section, else `adt.sidebar.git`, which turns git off for all
whatever they say. A section decides for the repository of its own folder when none of its projects leads to it.
When several projects lead to a repository, git stays on as long as it is on for one of them.

The list on the left shows the repositories git is on for. `gitList` on a project or a section, else
`adt.git.list`, says otherwise: `true` lists a repository git is off for, `false` leaves one out of the list, its page
opening from the links of its integrations.

```yaml [config.yml]
sections:
  tools:
    git: false
projects:
  infra:
    section: tools
    git: true
  website:
    section: tools
    gitList: true
```

Here the page shows `infra` whole, lists `website` with its pull requests and issues, and opens those of the other
projects of `tools` from their integrations only.

### Hide a repository

```yaml [config.yml]
adt:
  git:
    ignore:
      - vendor/legacy
```

`adt.git.ignore` hides a repository whatever its projects say; its integrations open on a page of their own.

### More repositories

`adt.git.repositories` adds repositories no project leads to. Folders are relative to your
[`workspace`](/configuration/overview#paths), `~/` stands for your home folder, and a folder anywhere in
the repository names it:

```yaml [config.yml]
adt:
  git:
    repositories:
      - docs-site
      - path: ~/projects/acme-infra
```

A folder that is not in a git repository is a warning of the configuration.

### A repository missing on this machine

A repository of `adt.git.repositories` whose folder is missing stays in the list, greyed. Give it a
`restore` command, like a [section](/configuration/sections#bringing-back-a-missing-folder), to clone it
from the page; `%{ADT:PATH}` stands for its folder:

```yaml [config.yml]
adt:
  git:
    repositories:
      - path: acme-infra
        restore: { name: Clone, args: [ git, clone, git@github.com:acme/infra.git, "%{ADT:PATH}" ] }
```

### Order and groups

The list orders its repositories as `adt.git.sort` says: `config`, the order the repositories are found in, `name`,
or `manual`, the identifiers of `adt.git.order` first. `adt.git.groups` shows them in groups of your own, in their
order; the repositories of no group come first. A repository is named by its identifier, the last part of its
address on the Git page:

```yaml [config.yml]
adt:
  git:
    sort: name
    groups:
      - name: Mobile
        repositories: [ android, ios ]
      - name: Tools
        repositories: [ docs-site, acme-infra ]
```

**Order** above the list changes both from the page: drag the repositories when sorted by hand, choose the group of
each, create, rename or remove groups, then save to your personal override or to the file declaring `adt.git`.

## Pull requests and issues

The tabs of a repository take the [integrations](/configuration/integrations) listing pull requests and
issues of its projects, one of each kind, and the links of these integrations open them. An entry of `adt.git.repositories` can declare its own, in the
same form; each one replaces the one of its kind its projects declare:

```yaml [config.yml]
adt:
  git:
    repositories:
      - path: acme-infra
        integrations:
          pulls: { name: Pull requests, type: pullRequests, token: "{{ op://Dev/GitHub/token }}" }
```

To show pull requests only on the Git page, declare the integration in the entry of the repository and
remove it from the project. To keep it on the project page but out of the sidebar, keep it on the project
and leave it out of the `icons` and `lines` of the project.

## Reference

### `adt.git`

| Key | Type | Default | Description |
|---|---|---|---|
| `repositories` | list of folders or `{ path, integrations, restore }` | `[]` | Repositories shown besides those of the projects. |
| `repositories[].path` | folder | required | A folder of the repository, relative to the workspace. |
| `repositories[].integrations` | map | the ones of its projects | Pull requests and issues of the repository, one of each kind. |
| `repositories[].restore` | `{ name, args }` | none | Command bringing back its missing folder. |
| `ignore` | list of folders | `[]` | Repositories never shown. |
| `list` | boolean | those git is on for | Whether the list shows a repository, see [Without git](#without-git). |
| `conflictPrompt` | text | asks to resolve and stage the files | Prompt of **Resolve with AI**, see [Conflicts](#conflicts). |
| `sort` | `config`, `name` or `manual` | `config` | Order of the repositories in the list, within each group. |
| `order` | list of identifiers | `[]` | With `sort: manual`, the repositories shown first. |
| `groups` | list of `{ name, repositories }` | `[]` | Groups of the list, in their order; the repositories of none come first. |

`sections.<slug>.git` and `projects.<slug>.git` (boolean, `true` by default) turn git on or off for their
repositories, `sections.<slug>.gitList` and `projects.<slug>.gitList` (boolean, `adt.git.list` by default) put them in
the list or leave them out of it.

### Warnings

- `adt.git: must be a map of repositories, ignore, list, conflictPrompt, sort, order and groups`
- `adt.git.list`, `projects[<slug>].gitList`, `projects[<slug>].directories[<slug>].gitList: must be true or false`
- `adt.git.sort: must be config, name, manual`, `adt.git.order: must be a list`
- `adt.git.groups: must be a list of { name, repositories }`, `adt.git.groups[<n>]: must be { name, repositories },
  a name that is not empty and a list of repositories`, `adt.git.groups[<n>].name: <name> names another group
  already`, `adt.git.groups[<n>].repositories: <identifier> is in an earlier group already`
- `adt.git.repositories: must be a list of folders or { path, integrations, restore }`,
  `adt.git.repositories[<n>]: must be a folder or { path, integrations, restore }`
- `adt.git.repositories[<n>].path: <folder> does not exist, a restore command can bring it back` (without
  `restore`), `<folder> is not in a git repository`, `must be a folder`
- `adt.git.repositories[<n>].integrations.<slug>.type: must be pullRequests or issues`
- `adt.git.ignore: must be a list of folders`
- `adt.git.ignore[<n>]: <folder> is not in a git repository`, `must be a folder`
- `adt.git.conflictPrompt: must be a text that is not empty`
- `adt.git.repositories[<n>].path` or `adt.git.ignore[<n>]`: `is relative to the workspace, which is not declared
  (workspace: <folder>)`

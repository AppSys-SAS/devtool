---
description: Store the environment in a git repository, one commit per push, with a history you can read and revert.
---

# Git

A `git` [backend](/configuration/environment/backends) stores the files in a git repository, for
teams that want every change of the environment in a history they can read and revert.

```yaml [config.yml]
environment:
  backends:
    history:
      type: git
      url: git@git.example.dev:acme/dev-environment.git
      branch: main
      path: environment
```

The devtool keeps a bare copy of the repository in its cache folder
(`<adt.cacheDir>/environment/git/`, in a folder named after a hash of the backend name, one process
using it at a time) and fetches the remote branch before each operation. Files are read from and
written to git itself, never through a working tree: their bytes stay exactly as pushed, whatever
your line ending settings or the `.gitattributes` and `.gitignore` of the repository, and a link
committed in the repository is not a file of the environment.
Each push makes one commit, `devtool: push api/config.yml`, and pushes it; when the remote refuses it
because someone pushed meanwhile, the devtool makes the commit again on what was pushed and pushes
again. A file that did not change makes no commit. The branch is created by the first push when the
repository does not have it.

It runs the `git` of your machine, 2.29 or later, with its credentials, never asking for them: an SSH key or agent, or
a credential helper, must let `git push` work without a prompt. Commits carry your git identity, or
`devtool <devtool@localhost>` when git has none, and are signed when your git signs commits
(`commit.gpgSign`); your git hooks, such as a global `core.hooksPath`, never run. An empty
repository using SHA-256 needs git 2.41 or later, the first version cloning it in its own format.

When someone changed a file in the repository between the moment the devtool read the branch and its
push, the push of that file is refused: pull it, then push it again.

::: warning Large files
Git keeps every version of every file forever. Database archives and bucket snapshots of a few
megabytes pushed every day make the repository grow fast; keep them on another backend.
:::

::: tip
Do not edit the copy in the cache folder: the devtool fetches the remote branch each time. Clone
the repository elsewhere to read its history.
:::

## Reference

### environment.backends.&lt;name&gt; (type: git)

| Key | Type | Default | Description |
|---|---|---|---|
| `type` | `git` | required | |
| `url` | string | required | Address of the repository, as `git clone` takes it; a relative local path is read from the folder of the configuration file. |
| `branch` | string | `main` | Branch holding the files. |
| `path` | string | root of the repository | Folder of the files in the repository; `.` or `/` for its root. |
| `default` | boolean | `false` | See [Backends](/configuration/environment/backends#the-default-backend). |
| `encryption` | map | none | See [Encryption](/configuration/environment/encryption). |

### Warnings

- `environment.backends.<name>.url: must be the address of the repository`
- `environment.backends.<name>.path: must be a folder inside the repository`

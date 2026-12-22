---
description: Check what the machine of each developer needs when the devtool starts, and propose the script that installs it.
---

# Bootstrap

A project often needs something on the machine of the developer: a tool, a token, a local settings file.
The bootstrap checks it when the devtool starts, or on a schedule, and proposes the script that fixes it
only when it is needed.

```yaml [config.yml]
projects:
  api:
    section: acme
    commands:
      setup: { name: Install the tools, args: [ ./scripts/setup.sh ] }
      check-setup: { args: [ ./scripts/check-setup.sh ] }

bootstrap:
  tools:
    action: command:api/setup
    check: command:api/check-setup
    startup: true
```

When the check fails, a **Setup to finish** window lists what is missing, with the reason the check gave and a
**Run** button. **Later** puts the list off until the next check. Once the action ends, its check runs again:
the entry disappears when the check succeeds, and comes back otherwise.

Without `bootstrap`, nothing is checked.

## Come back to it

- While something is left to do, a wrench at the bottom of the sidebar tells how many entries are, and opens the
  window again.
- What is left to do shows on the [home page](/configuration/devtool#the-home-page), among what needs attention, with
  what its check said and when.
- The **Setup** card, in the **Server settings** of the home page, lists the other entries, those in order included.
  **Run** starts an action whatever its check said, and **Check again** checks them all. An entry with
  `confirm: false` is run when its check fails, as at any other check.

## The action and its check

`action` and `check` take the same two forms:

- `command:<project>/<command>`, a command of a [project](/configuration/commands), run with the folder,
  environment and value blocks it declares;
- a command line of its own, as a list, for what belongs to no project.

```yaml [config.yml]
bootstrap:
  release-tool:
    name: Install the release tool
    path: ~/setup
    env: { CHANNEL: stable }
    action: [ node, install.mjs ]
    check: [ node, check.mjs ]
    startup: true
```

A command line runs in `path`, relative to your [`workspace`](/configuration/overview#paths), with `env`. A check
given as a command line runs where its action does and with the same environment: the folder and environment of the
command for an action `command:<project>/<command>`. The
[value blocks](/configuration/automation) of that environment are then read at each check: when the check does not
need the secrets of its action, make it a command of its own.

An entry naming a project that is not on the machine is ignored: nothing is checked nor proposed until the
project is there. The same configuration can then serve developers who do not have every repository.

### Write a check

A check answers with its exit code: `0` when nothing is to be done, any other code when the action is needed.
The last line it writes is shown as the reason.

```sh [scripts/check-setup.sh]
#!/bin/sh
command -v release-tool >/dev/null || { echo "release-tool is not installed"; exit 1; }
```

It runs without a terminal nor input and cannot ask anything. A check that cannot run (exit codes 126 and 127), that a
signal stops, or that takes more than two minutes says nothing: no action is proposed, and the Setup card tells why. An
entry already to do stays to do, and one whose action just failed or was stopped is to do. When a check needs the
network, exit with `0` if the network is down, so that nothing is proposed for the wrong reason.

What a check or its value blocks leave running in the background is stopped shortly after, except a process put in a
group of its own, as daemons and shells with job control (`set -m`) do.

## When it is checked

`startup: true` checks when the devtool starts, `cron` on a schedule while it runs. Both can be set.

```yaml [config.yml]
bootstrap:
  tools:
    action: command:api/setup
    check: command:api/check-setup
    startup: true
    cron: "0 9 * * *"
```

When items of the [environment](/configuration/environment/) are pulled at startup, the checks of the startup wait for
the end of that pull, done, failed or cancelled.

An entry whose action is running is not checked before its end, whoever started it.

## Dialog or terminal

An action opens its terminal, or a dialog with its questions when the command sets
[`prompt: true`](/configuration/commands). `prompt` on the entry decides for the bootstrap only: the command keeps
its own way when you start it by hand.

## Run without asking

`confirm: false` runs the action as soon as its check fails, without the window. Once it ended, the action
is not run again on its own until a check succeeds: the entry is proposed in the window instead. So is a command with a
[choice](/configuration/commands) to make and no default value; a text left without default is run empty.

## Your own entries

Entries of `config.local.yml` are merged with those of the team, so you can add yours there, or change one:

```yaml [config.local.yml]
bootstrap:
  tools:
    startup: false
    cron: "0 14 * * 1"
```

`cron: null` removes the schedule of the team.

## Reference

| Key | Type | Default | Description |
|---|---|---|---|
| `action` | `command:<project>/<command>` or list | required | What is run when the check fails. |
| `check` | `command:<project>/<command>` or list | required | Exit code `0`: nothing to do. |
| `startup` | boolean | `false` | Check when the devtool starts. |
| `cron` | string | none | Check on this schedule. |
| `confirm` | boolean | `true` | Propose the action; `false` runs it at once. |
| `prompt` | boolean | the `prompt` of the command, else `false` | Run in a dialog instead of a terminal. |
| `name` | string | the name of the command, else the slug | Name shown. |
| `path` | path | `workspace`, else the home folder | Folder of an action given as a list. |
| `env` | map | none | Environment of an action given as a list. |

### Warnings

- `is never checked, it needs startup: true or a cron`: the entry says neither.
- `names no command of the project <project>`: the project is there, but not the command.
- `is detached, nothing tells when it ends`: a `detached` command cannot be followed.
- `needs a default value for <input>`: a command used as a check has an input to choose and no default.
- `is not a cron expression`: fix the schedule, a date being none.
- `must be a map of strings`: a value of `env` is a number or a boolean, put it in quotes.

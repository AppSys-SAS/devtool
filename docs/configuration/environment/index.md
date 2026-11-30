---
description: Share configuration files, database copies, buckets and Redis data with your team through the backends of the environment.
---

# Environment

The environment is everything a project needs locally besides its code: configuration files, a copy of
its database, the files of its bucket, its Redis data. The devtool keeps it in one folder on your machine
and mirrors that folder on one or more [backends](/configuration/environment/backends): a CDN, a bucket, an SFTP
server, a git repository or your own scripts. A new developer gets a working setup with one command,
and anyone can share a fresh database copy with a push.

```yaml [config.yml]
environment:
  backends:
    team: { type: s3, bucket: acme-dev-environment }
  files: [ devtool/config.yml, api/config.yml ]
  databases:
    - { path: api/db.gz, engine: postgres, container: postgres }
```

Then, on any machine of the team:

```bash
devtool env pull --yes
```

## The environment folder

`environment.folder` is the local mirror, by default the parent of the configuration folder
(`~/.config/appsys`). A path `<path>` on a backend is `<environment folder>/<path>` on your machine. A
typical folder looks like this:

| Path | Content |
|---|---|
| `devtool/config.yml` | the shared devtool configuration |
| `devtool/docker-compose.yml` | containers of the environment (databases, mail, S3), run by a project of the configuration |
| `api/config.yml` | full configuration of an application |
| `api/db.gz` | archive of a local database: schema, then the rows of each table |
| `api/s3.gz` | snapshot of a local bucket, media types kept |
| `devtool/session.json`, `devtool/config.local.yml` | personal, never synchronized |

Only what `environment` declares is synchronized, the shared configuration itself included: list
`devtool/config.yml` in `files` to share it.

## Where the files go

Each item is stored by a backend: the one its `backend` names, else the default backend. Each item can
also be encrypted on your machine before it leaves it, with its own `encryption` or with the rules of
`environment.encryption`:

```yaml [config.yml]
environment:
  backends:
    team: { type: cdn, url: "https://files.example.dev", default: true }
    archive: { type: s3, bucket: acme-dev-environment }
  encryption:
    - { paths: [ "**/.env" ], prompt: true }
  files:
    - devtool/config.yml
    - web/.env
  databases:
    - { path: api/db.gz, engine: postgres, container: postgres, backend: archive }
```

[Backends](/configuration/environment/backends) describes each kind of storage and how to choose one, and
[Encryption](/configuration/environment/encryption) the secrets and the rules.

## Files

A file is a path, or a map when you need more:

```yaml [config.yml]
environment:
  files:
    - devtool/config.yml
    - { path: api/config.yml, local: false }
    - { path: devtool/docker-compose.yml, display: false }
    - { path: web/.env, sync: false }
```

- `display: false` keeps it out of the Configs page.
- `local: false` lists it without its personal `.local.yml` override.
- `sync: false` lists it but never synchronizes it with its backend.

::: tip Personal overrides
The Configs page lets you write a `.local.yml` next to a YAML file of the environment (`api/config.local.yml`
for `api/config.yml`). It stays on your machine, so you can change a value without touching the shared copy.
The files the configuration of the devtool [includes](/configuration/overview#including-other-files) are
listed too, in their folders (`~` for those of your home folder), when the configuration file including
them is loaded by the devtool and listed on the page: not with `display: false` on it, nor `local: false`
for its personal override, nor for a configuration given to the devtool another way.
:::

<demo-screenshot name="configs" alt="The Configs page, a personal .local.yml override open" />

### Ignored keys

Some tools write values of their own into a shared file: the last time a connection was used, a window
size. `ignore` leaves these keys out of the synchronization of a YAML, JSON, TOML, XML or `.env` file:

```yaml [config.yml]
environment:
  files:
    - { path: db-studio/connections.json, ignore: [ connections.*.lastUsedAt ] }
```

- A key is a dotted path. `*` stands for one key or one list index, `**` for any depth
  (`**.updatedAt`).
- Two copies that differ only by ignored keys are up to date: neither the Environment page nor the
  agents show a change.
- A pull keeps your values of the ignored keys, and a push keeps the ones of the backend. A new entry of a
  list arrives with its own values.

### Keys of XML and TOML files

The Environment page compares and merges YAML, JSON, TOML, XML and `.env` files key by key, and agents read
their keys without the values. The keys of the two formats it may be less obvious to name:

- **TOML:** a table is a map (`server.port`), an array of tables a list (`feature.0.name`).
- **XML:** the root element is the first key, each child element a key (`settings.database.url`), each
  attribute a key starting with `@` (`settings.server.@port`), and the text of an element holding
  attributes or children `#text`. Sibling elements sharing a name form a list
  (`settings.feature.*.@name`).

Changes keep the comments and the layout of the file.

## Databases

```yaml [config.yml]
environment:
  databases:
    - { path: api/db.gz, engine: postgres, container: postgres }
    - { path: shop/db.gz, engine: mariadb, container: mariadb }
    - { path: events/db.gz, engine: mongodb, container: mongo }
```

The devtool dumps and restores a database inside its Docker container (`docker exec`), with the
credentials found in the environment of that container. Foreign keys are not checked while rows are
loaded, so tables can come back in any order.

- `postgres` and `mariadb`: the official images.
- `mongodb`: its collections are its tables. The root credentials `MONGO_INITDB_ROOT_USERNAME` and
  `MONGO_INITDB_ROOT_PASSWORD` are used when set.

A pull drops and recreates the database. A push dumps it, then sends the archive.

A pull of a database, a bucket or a Redis database reads the whole archive first, so a truncated or
corrupted one changes nothing, and replaces the local copy of the archive, and records the item as
synchronized, only once its data is restored: after a restore that fails, the item still shows behind
its backend. A pull records an item as synchronized only when the copy of its backend was
listed before it ran and did not change meanwhile; otherwise its result says so, and the item stays
behind its backend. One transfer of an item runs at a time, whether from the CLI, the server or an
agent: another one, or saving the file in the Config tab, is refused until it ends, with
`<path> is in use` from the same process, or `<path> is in use by another process`. That second message names the lock, a file of
the `.devtool-locks` folder of the environment folder, which no item may use: remove it should a
transfer stopped abruptly leave it behind.

### Several databases in one container

The database is the one the image creates (`POSTGRES_DB`, `MARIADB_DATABASE`,
`MONGO_INITDB_DATABASE`), unless the item names another one with `database`. Several items can then share
a container:

```yaml [config.yml]
environment:
  databases:
    - { path: shop/catalog.gz, engine: mongodb, container: mongo, database: catalog }
    - { path: shop/orders.gz, engine: mongodb, container: mongo, database: orders }
```

Every operation of an item (tables, dump, reset, restore) touches its own database only.

### Native archives

By default the archive is the devtool's own format: the schema, then the rows of each table. With
`format: native`, it is the archive of the engine's own tools instead, which you can make or read
without the devtool:

| Engine | Archive | Restored with |
|---|---|---|
| `mongodb` | `mongodump --archive --gzip --db <database>` | `mongorestore --archive --gzip --drop` |
| `postgres` | `pg_dump -Fc <database>` | `pg_restore` |
| `mariadb` | `mariadb-dump <database>`, gzipped | `mariadb` |

```yaml [config.yml]
environment:
  databases:
    - { path: shop/catalog.archive.gz, engine: mongodb, container: mongo, database: catalog, format: native }
```

A native archive holds one database, dumped as the table shows: a MongoDB archive of several databases,
or a MariaDB dump made with `--databases`, is refused. Dumped from a database of another name, a
MongoDB or PostgreSQL archive is restored into the database of the item.

MongoDB dumps a database that does not exist as an empty archive: a push of a `mongodb` database
without collection is refused (`the database <name> has no collection`), and so is a pull of an archive
listing no collection.

The archive is sent whole into the container before anything changes, then restored there by the tool
of the engine: a pull interrupted while the archive is sent changes nothing. An archive the engine
refuses, because it is of another engine, truncated or corrupted, leaves the database as it was:

- `postgres` restores the archive into a new database, which takes the place of the database only once
  wholly restored, keeping its encoding, locale, locale provider and owner. Sequences keep the values of the archive.
  The privileges the archive grants apply to the roles the server has; those granted to other roles
  are skipped. Objects belong to `POSTGRES_USER`. Should the former database not be dropped once replaced, the pull succeeds and
  names it.
- `mongodb` restores the archive into a temporary database first, then saves the database and
  restores the archive into it, putting the saved copy back when that restore fails: a restore takes
  three times the time, and the room of two more copies of the database meanwhile.
- `mariadb` saves the database first, and puts it back when the server refuses a step of the restore.
  The dump is loaded in the sandbox mode of the client, without local files: it can neither run
  commands nor read files of the container. The sandbox mode needs MariaDB 10.5.25, 10.6.18, 10.11.8,
  11.4.2 or later. The database keeps its character set and collation. A
  database `mariadb-dump` cannot save, such as one holding a view of a dropped table, is not replaced
  (`the database could not be saved before its restore`): repair it, or drop it to restore the
  archive into a new database.

Should a saved database not be put back either, the error names the file of the container keeping
its dump. The temporary databases a restore creates are named `adt_staging_` or `adt_replaced_`
followed by 16 random hexadecimal digits; a restore drops no other database than the one it
replaces, and a pull that cannot drop a temporary database succeeds and names it. A pull replaces the
data of the database: stop the applications writing to it first, since what they write while the
pull runs may be lost, even when the database is put back.

A native archive is run by the engine with the rights of its administrator, as when you restore it
by hand: its statements may reach other databases of the container. Pull native archives only from
a backend whose pushes you trust, and restrict who may push them with [groups](#who-may-pull-and-push).

The tables you can choose are those holding rows: the partitions of a partitioned `postgres` table,
not the table itself. A pull of some tables restores only those, every one having to be in the
archive: their collections replaced for `mongodb`; their rows replaced in one transaction for
`postgres`, the sequences they own, or that the tables they inherit from or are partitions of own, set
after their highest value in the same transaction. A native `mariadb` archive is a SQL script,
restored whole only. A push always dumps the whole database: the tables of a native archive cannot be
replaced one by one.

## Buckets and S3

```yaml [config.yml]
environment:
  buckets:
    - { path: api/s3.gz, bucket: uploads }
  s3: { endpoint: "http://localhost:9000", accessKeyId: minioadmin, secretAccessKey: minioadmin }
```

A bucket is saved as a snapshot, media types kept. A pull stores every object of the snapshot, then
deletes the objects the bucket held before and the snapshot does not hold; an object the server refuses
to delete fails the pull, naming it. A key an S3 server could store under another key or refuse,
starting with `/` or holding an empty, `.` or `..` segment, is refused by a push and by a pull. `s3` tells where your local S3 server is;
`region` defaults to `us-east-1`.

With `format: native`, the snapshot is a `tar.gz` of the objects, the path of each file in the archive
being its key, without the `./` the tar command writes before it. A pull reads the whole archive first,
so a truncated or corrupted one leaves the bucket as it is, then stores every file with the media type
of its extension; a push writes the objects of the bucket to the archive, each behind `./`, as
`tar -czf uploads.tar.gz -C <folder> .` does. Folders of the archive are skipped; links, which have no
object to become, are refused.

```yaml [config.yml]
environment:
  buckets:
    - { path: api/uploads.tar.gz, bucket: uploads, format: native }
```

::: tip
On macOS, `tar` adds `._*` files holding extended attributes. Make the archive with
`COPYFILE_DISABLE=1 tar -czf uploads.tar.gz -C <folder> .` so they do not become objects.
:::

## Who may pull and push

`groups` lets only some developers pull or push, by the groups the [identity provider](/configuration/auth)
gives them. It goes on a [backend](/configuration/environment/backends), for all its items, or on an
item, which replaces the groups of its backend direction by direction. A direction a backend sets to
`false` stays refused for all its items:

```yaml [config.yml]
environment:
  backends:
    team:
      type: scripts
      list: [./dumps.sh, list]
      download: [./dumps.sh, download, "%{ADT:PATH}", "%{ADT:FILE}"]
      groups: { pull: [developers], push: false }
  databases:
    - { path: shop/orders.gz, engine: mongodb, container: mongo, database: orders, groups: { pull: [admins] } }
```

- a list of groups: the developer needs one of them, and must be signed in with `devtool login`;
- `false`: nobody, such as a backend serving archives read-only;
- left out: everyone.

A refused transfer stops before reaching the backend, from the CLI, the interface or an agent. Reading
the copy of a backend, to compare the keys of a configuration file for instance, needs the pull groups
too.
The Environment page hides Pull or Push when they are refused for the selected items, `devtool env`
without target skips the refused items, and a scheduled pull reports them as skipped.

Groups are checked by the devtool, from the groups of your session: they keep developers from
transferring by mistake, they do not replace the access rights of the backend itself. Give a backend
storing sensitive data credentials that only the right people hold.

## Redis

```yaml [config.yml]
environment:
  redis:
    - { path: api/redis.gz, url: "redis://localhost:6379/0" }
```

`url` names the server and the database number. You can pull or push a group of keys only, such as
`api/redis.gz:session:*`.

## Pull on a schedule

Any item can be pulled on its own while the server runs, with `pull`:

```yaml [config.yml]
environment:
  files:
    - { path: api/config.yml, pull: { startup: true } }
  databases:
    - { path: api/db.gz, engine: postgres, container: postgres, pull: { cron: "0 8 * * 1-5" } }
```

- `cron`: a cron expression, here every weekday at 8:00.
- `startup: true`: when the server starts.

To keep your work safe, a scheduled pull skips an item in two cases, and reports it on the Environment
page:

- its copy on its backend did not change since the last sync (nothing to do);
- its local copy changed since the last sync, or was never synchronized.

::: warning
For a database, a bucket or Redis, only the local archive is compared. Data you changed in the database
itself is replaced by the pull.
:::

## Pull and push by hand

```bash
devtool env pull                          # everything
devtool env pull api/config.yml api/db.gz # some items
devtool env pull api/db.gz:public.user,public.session
devtool env push -i                       # choose items and tables
```

- `devtool env pull [targets...]` restores the databases, buckets and Redis data from the copies of
  their backends, then replaces the local copies, and replaces the local configuration files. It asks
  before replacing local data, unless you pass `--yes`.
- `devtool env push [targets...]` dumps the local databases, buckets and Redis data, then sends the local
  copies to their backends. You need write rights on them.
- A target is a path, tables of a database (`api/db.gz:public.user,public.session`) or key groups of a
  Redis database (`api/redis.gz:session:*`). A table is emptied and reloaded on pull; its rows are
  replaced in the stored archive on push. Without target, the whole environment is synchronized.
- `-i` chooses items, tables and key groups interactively.

The Environment page shows the same actions, with the state of each item, its backend and whether it is
encrypted. **Refresh** lists the copies of the backends again; a backend that fails, or does not answer
within a minute, is named with the reason above the items, whose local copies stay shown. A checkbox
on each group, and one next to the number of items selected, selects all its items at once. While a pull or a push runs, each item shows the bytes its backend moved and its average speed since the transfer started, with the
size of the file and the percentage when it is known; for an encrypted file, the bytes of its content:

| Backend | Progress |
|---|---|
| `cdn`, `s3`, `sftp` | bytes sent and received, against the size of the file |
| `git` | bytes `git push` reports as written, compressed, so a file git compresses well moves fast to its end; on pull, the file is fetched while the backend lists its files, so only the copy out of the local copy of the repository is counted |
| `scripts` | on pull, the size of `%{ADT:FILE}` while the command writes it, against the size the `list` command gave; on push, the `progress: <bytes>` lines of the command, see [Scripts](/configuration/environment/scripts#progress) |

When the size of a file is not known, the page shows the bytes received and the speed with a moving bar.

<demo-screenshot name="environment" alt="The Environment page during a pull of a file of unknown size, with a conflict" />

<demo-screenshot name="environment-tables" alt="A database of the Environment page, some of its tables chosen" />

A pull can be cancelled while its file moves, a push until it ends, its dump included, item by item
or whole. A pulled archive goes to a temporary file next to the local copy, so a cancelled item keeps
its local data, its local copy and its synchronization record; once an archive is complete, its
restore always runs to its end. A pushed dump replaces the local copy only once stored, and every
backend replaces its copy only once the whole file is stored, so a failed or cancelled push leaves
both copies as they were, except when the backend may already have the file: once the whole file
was sent to a CDN backend, or handed to the HTTP client of an S3 backend (at once for a small file),
while git exchanges with its remote, or once the `upload` command of a scripts backend started.
Such a cancel says that the backend may have stored it all the same, and the refresh that follows
shows whether it did. An SFTP upload is cancelled only while its file is written or between the
renames that put it in place, so it never replaces the stored file; when its connection drops while
the server renames, the push fails saying the stored file may have been replaced.

A transfer also stops when its backend shows no activity for a minute: a listing that does not
answer, a download that sends nothing, an upload that, once it reported some progress, reports none
before it sent the whole file. A transfer that keeps moving data is never stopped, however long it
takes. Once the whole file is sent, the backend's own connection bounds the wait for its answer: S3
and SFTP give up after a minute of silence and the CDN after five minutes. A git backend is bounded by
git itself: an exchange that moves no data for a minute fails, its SSH connection must open and its
server keep answering within a minute (unless you set your own SSH command), and what git or SSH asks
you, such as approving a key or signing a commit, is never timed; cancel it to stop it.
The time the developer takes to type a password or to approve the reading of a secret is not counted;
what a backend reads before its first transfer must be given within five minutes, what it reads when
a transfer starts, such as the secrets of the `upload` command of a scripts backend, waits until you
give it or cancel the transfer. A failed or interrupted transfer
reports why; once the file is stored or restored, what fails afterwards, such as recording the item
as synchronized, is told without failing the transfer.

For databases, buckets and Redis databases, the page also offers:

- **Restore**: restores the local data from the local copy, without reaching the backend, the whole
  item or some of its tables or key groups.
- **Remove local copy**: deletes the local copy, whose data stays restored, to free the disk. The
  item stays up to date until the copy of its backend changes; a pull downloads a copy again.

The page groups the items by the first segment of their path: their first folder, or their file name
for an item at the root of the environment. `sections` groups them by type instead,
and renames groups:

```yaml
environment:
  sections:
    by: type                                  # folder (default) or type
    names: { database: Databases of the team } # a folder, or file, database, bucket, redis
```

`devtool server` never
downloads anything on its own: pulls are manual, or scheduled with `pull`. When the devtool configuration
itself is missing, the Environment page offers to pull it.

When a file is [encrypted](/configuration/environment/encryption) with `prompt: true`, `devtool env` asks its password
in the terminal, and the server in a dialog of the interface.

To read or change a single file of a backend, outside the items, use
[`devtool env file`](/reference/cli#devtool-env-file).

## First start of a developer

1. Write `config.local.yml` in `~/.config/appsys/devtool` with your `workspace` and the default
   [backend](/configuration/environment/backends) of the team in `environment.backends`, plus the
   [`auth`](/configuration/auth) section of your identity provider when that backend is a
   [CDN](/configuration/environment/cdn).
2. `devtool login`, to sign in with the identity provider, when there is one
3. `devtool env pull --yes`: it downloads the shared `devtool/config.yml` from the default backend
   first, then everything it declares
4. `devtool server`

## Reference

### environment

| Key | Type | Default | Description |
|---|---|---|---|
| `backends` | map | none | Where the files are stored, by name. See [Backends](/configuration/environment/backends). |
| `encryption` | list | none | Encryption rules by path pattern. See [Encryption](/configuration/environment/encryption). |
| `folder` | string | parent of the configuration folder | Local mirror of the files of the backends, relative to the configuration folder. |
| `sections` | map | `{ by: folder }` | How the Environment page groups the items: `by` is `folder` (first folder of the path) or `type`; `names` maps a folder, or `file`, `database`, `bucket`, `redis`, to the name shown. |
| `files` | list | none | Files synchronized and shown in Configs. |
| `databases` | list | none | Databases saved as archives. |
| `buckets` | list | none | S3 buckets saved as snapshots. |
| `redis` | list | none | Redis databases saved as dumps. |
| `s3` | map | none | The S3 server of the buckets. |
| `mcp` | [rules](/configuration/mcp) | `adt.mcp.default` | What agents may do with the environment. |

### environment.files[]

A path, or:

| Key | Type | Default | Description |
|---|---|---|---|
| `path` | string | required | Path in the environment folder. |
| `display` | boolean | `true` | List it in the Configs page. |
| `local` | boolean | `true` | Offer a personal `.local.yml` override. |
| `sync` | boolean | `true` | Synchronize it with its backend. |
| `backend` | string | the default backend | Name of the backend storing it. |
| `encryption` | map | `environment.encryption` | `{ key }`, `{ password }` or `{ prompt: true }`. |
| `ignore` | list | none | [Keys](#ignored-keys) left out of the synchronization, each copy keeping its values. |
| `pull` | map | none | Scheduled pull. |
| `groups` | map | the groups of its backend | [Who may pull and push](#who-may-pull-and-push) it. |
| `mcp` | rules | `environment.mcp` | Agent permissions; `keys` allowed. |

### environment.databases[]

| Key | Type | Default | Description |
|---|---|---|---|
| `path` | string | required | Archive in the environment folder. |
| `engine` | `postgres`, `mariadb`, `mongodb` | required | Database engine. |
| `container` | string | required | Docker container running it. |
| `database` | string | the database of the image | [Database of the container](#several-databases-in-one-container). |
| `format` | `devtool`, `native` | `devtool` | [Archive format](#native-archives). |
| `backend` | string | the default backend | Name of the backend storing it. |
| `encryption` | map | `environment.encryption` | `{ key }`, `{ password }` or `{ prompt: true }`. |
| `pull` | map | none | Scheduled pull. |
| `groups` | map | the groups of its backend | [Who may pull and push](#who-may-pull-and-push) it. |
| `mcp` | rules | `environment.mcp` | Agent permissions. |

### environment.buckets[]

| Key | Type | Default | Description |
|---|---|---|---|
| `path` | string | required | Snapshot in the environment folder. |
| `bucket` | string | required | Name of the bucket. |
| `format` | `devtool`, `native` | `devtool` | `native`: a `tar.gz` of the objects. |
| `backend` | string | the default backend | Name of the backend storing it. |
| `encryption` | map | `environment.encryption` | `{ key }`, `{ password }` or `{ prompt: true }`. |
| `pull` | map | none | Scheduled pull. |
| `groups` | map | the groups of its backend | [Who may pull and push](#who-may-pull-and-push) it. |
| `mcp` | rules | `environment.mcp` | Agent permissions. |

### environment.redis[]

| Key | Type | Default | Description |
|---|---|---|---|
| `path` | string | required | Dump in the environment folder. |
| `url` | string | required | `redis://host:port/<db>`. |
| `backend` | string | the default backend | Name of the backend storing it. |
| `encryption` | map | `environment.encryption` | `{ key }`, `{ password }` or `{ prompt: true }`. |
| `pull` | map | none | Scheduled pull. |
| `groups` | map | the groups of its backend | [Who may pull and push](#who-may-pull-and-push) it. |
| `mcp` | rules | `environment.mcp` | Agent permissions. |

### groups

| Key | Type | Default | Description |
|---|---|---|---|
| `pull` | list of groups, or `false` | everyone | Groups allowed to pull, the developer needing one of them; `false` for nobody. |
| `push` | list of groups, or `false` | everyone | Groups allowed to push, the developer needing one of them; `false` for nobody. |

### environment.s3

| Key | Type | Default | Description |
|---|---|---|---|
| `endpoint` | string | required | URL of the S3 server. |
| `accessKeyId` | string | required | Access key. |
| `secretAccessKey` | string | required | Secret key. |
| `region` | string | `us-east-1` | Region. |

### pull

| Key | Type | Default | Description |
|---|---|---|---|
| `cron` | string | none | Cron expression of the scheduled pull. |
| `startup` | boolean | `false` | Pull when the server starts. |

### Errors

Unlike the other settings, a mistake here is not a warning: the whole environment becomes invalid, the
Environment page shows the error and `devtool env` stops.

- `invalid file in the environment: <item>`, `invalid database in the environment: <item>`: a key has the
  wrong type, or a required one is missing. Only `files` accepts the short form of a plain path.
- `invalid pull of <path> in the environment: <value>`, `<path>: invalid pull cron "<cron>"`
- "the environment declares buckets without `s3` server": `s3` is missing, or lacks `endpoint`,
  `accessKeyId` or `secretAccessKey`.
- `invalid backend in the environment: ...`, `<path>: backend "<name>" is not declared in
  environment.backends`: see [Backends](/configuration/environment/backends#errors).
- `invalid encryption rule in the environment: ...`, `invalid encryption of <path> in the environment:
  ...`: see [Encryption](/configuration/environment/encryption#warnings-and-errors).
- `invalid ignore of <path> in the environment: must be a list of key paths, such as
  connections.*.lastUsedAt`, `... needs a YAML, JSON, TOML, XML or .env file`: see [Ignored keys](#ignored-keys).
- `invalid format of <path> in the environment: must be devtool or native`
- `invalid sections in the environment: ...`: `sections` takes only `by` and `names`; `by` is `folder`
  or `type`, and `names` maps texts to texts that are not blank.
- `invalid path of <path> in the environment: write it <canonical path>`: a path without `./`, leading
  `/` or `..` segments; `<path> is declared twice in the environment`: each item has its own path;
  `<path> and <path> differ only by letter case, Unicode form or path spelling`: a backend or a disk
  ignoring letter case, or taking `\` for `/`, would store them as one file (`api\.\config.yml` and
  `api/config.yml`, for instance).
- `invalid groups of <path> in the environment: ...`: `pull` and `push` take a non-empty list of groups,
  or `false`.

When a transfer is refused, the item reports why:

- `<direction> is disabled`;
- `<direction> needs one of the groups <groups>`, followed by `sign in with devtool login` when nobody
  is signed in;
- `... is a native archive: push the whole database`, for a push of some tables of a native archive;
- `... is a native mariadb archive: pull the whole database`, for a pull of some of its tables.

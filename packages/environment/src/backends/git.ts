import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pipeline, type Readable } from 'node:stream'
import { promisify } from 'node:util'
import { scratchPath, withFileLock } from '../directory.js'
import { BACKEND_IDLE_MS, type BackendContext, type BackendSettings, type BackendType, byteCounter, type EnvironmentBackend, lineReader, pathInside, PossiblyStoredError, readText, type RemoteFile, STDIO_GRACE_MS, type TransferOptions } from './backend.js'

const execFileAsync = promisify(execFile)
const queues = new Map<string, Promise<unknown>>()
const DEFAULT_IDENTITY = ['-c', 'user.name=devtool', '-c', 'user.email=devtool@localhost']
const PROGRESS_LINE = /^(Enumerating|Counting|Delta compression|Compressing|Writing|Total) /
const WRITTEN_PATTERN = /^Writing objects:.*?, (\d+(?:\.\d+)?) (bytes|KiB|MiB|GiB)/
const WRITTEN_ALL = /, done\.?$/
const UNIT_BYTES: Record<string, number> = { bytes: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 }
const IDLE_SECONDS = Math.max(1, Math.round(BACKEND_IDLE_MS / 1000))
const TRANSPORT_LIMITS = ['-c', 'http.lowSpeedLimit=1', '-c', `http.lowSpeedTime=${IDLE_SECONDS}`]
const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null']
const EXACT_PATHS = ['--literal-pathspecs', '-c', 'core.precomposeUnicode=false']
const REMOTE_COMMANDS = new Set(['clone', 'ls-remote', 'fetch', 'push'])
const SSH_COMMAND = `ssh -o ConnectTimeout=${IDLE_SECONDS} -o ServerAliveInterval=${Math.max(1, Math.round(IDLE_SECONDS / 4))} -o ServerAliveCountMax=3`
const COPY_WAIT_MS = 10 * 60_000
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
const CONFIG_VARIABLES = new Set(['GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT'])
const OTHER_FOREIGN_VARIABLES = ['GIT_NAMESPACE', 'GIT_GLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS']
const FILE_MODES = new Set(['100644', '100755'])
const TREE_ENTRY = /^(\d+) (\w+) ([0-9a-f]+) +(\d+|-)\t(.*)$/s
const NETWORK_ADDRESS = /^[a-z][a-z0-9+.-]*:\/\/|^[^/]*:/i
const TEXT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** Settings of a git repository storing the files, each push a commit. */
export interface GitSettings extends BackendSettings {
  type: 'git'
  /** Address of the repository, as `git clone` takes it. */
  url: string
  branch: string
  /** Folder of the files in the repository, canonical: empty for its root, else ending with `/`. */
  path: string
}

/** A file of a commit, as its tree holds it. */
interface StoredFile {
  /** Path from the root of the repository. */
  path: string
  mode: string
  /** Name of its content in the object store. */
  object: string
  size: number
}

/** How to run git, besides its arguments. */
interface GitOptions {
  /** Told each piece of the error output as git writes it. */
  onStderr?: (text: string) => void
  /** Stops git, which settles only once git exited. */
  signal?: AbortSignal
  /** Written to the standard input of git. */
  input?: string
  /** Index file git reads and writes instead of the one of the repository. */
  index?: string
  /** Folder git runs in, the copy of the repository unless told otherwise. */
  folder?: string
  /** New file receiving the standard output of git, which is then not kept in memory. */
  output?: string
}

/**
 * Splits the NUL-terminated output of git into its fields, decoded as UTF-8.
 * @param output The output of git.
 * @returns The fields, null for one that is not UTF-8 text.
 */
function textFields (output: Buffer): (string | null)[] {
  const fields: (string | null)[] = []
  let start = 0
  for (let end = output.indexOf(0); end !== -1; end = output.indexOf(0, start)) {
    try {
      fields.push(TEXT.decode(output.subarray(start, end)))
    } catch {
      fields.push(null)
    }
    start = end + 1
  }
  return fields
}

/**
 * Gives the address of a repository the same from any folder git runs in, a local path being read
 * from a folder.
 * @param url The address, as `git clone` takes it.
 * @param folder The folder a relative local path is read from.
 * @returns The address.
 */
function absoluteUrl (url: string, folder: string): string {
  return NETWORK_ADDRESS.test(url) ? url : path.resolve(folder, url)
}

/**
 * Files of the environment in a git repository, through a bare copy of it kept in the cache folder:
 * files are read from and written to the object store of git, never through a working tree, so their
 * bytes, names and links are the ones of the repository.
 * Its exchanges are bounded by git itself: one that moves no data for a while fails, one that moves
 * slowly runs to its end, and what git or SSH asks the developer is not timed.
 */
class GitBackend implements EnvironmentBackend {
  readonly boundsItself = true
  private _identity: Promise<string[]> | null = null
  private _sshCommand: Promise<Record<string, string>> | null = null
  private _foreignVariables: Promise<Set<string>> | null = null

  /**
   * @param _settings The repository, its branch and the folder of the files.
   * @param _folder The bare copy of the repository.
   * @param _cacheDir The cache folder of the devtool, holding the copies being read.
   */
  constructor (private readonly _settings: GitSettings, private readonly _folder: string, private readonly _cacheDir: string) {}

  /**
   * Lists the files of the folder, each dated and versioned by the last commit of the branch
   * changing it, merges included, the commits of merged branches left out; links, submodules and
   * names that are not text are no files.
   * @param signal Abandons the listing, stopping git.
   * @returns The files.
   */
  async list (signal?: AbortSignal): Promise<RemoteFile[]> {
    return this.serialize(async () => {
      const tip = await this.sync(signal)
      if (tip === null) {
        return []
      }
      const prefix = this._settings.path
      const depth = prefix.split('/').length - 1
      const folder = prefix === '' ? [] : ['--', prefix]
      const files = await this.filesAt(tip, folder, signal)
      const commits = new Map<string, { sha: string, date: Date }>()
      const entries = textFields(await this.run(['log', '-z', '--first-parent', '--root', '--no-show-signature', '--encoding=UTF-8', '-O/dev/null', '--format=%x00%H %cI', '--name-only', tip, ...folder], { signal }))
      let current = { sha: '', date: new Date(0) }
      let afterHeader = false
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index]
        if (entry === '') {
          const [sha, date] = (entries[++index] ?? '').split(' ')
          current = { sha, date: new Date(date) }
          afterHeader = true
          continue
        }
        const file = entry !== null && afterHeader ? entry.replace(/^\n/, '') : entry
        afterHeader = false
        if (file !== null && !commits.has(file)) {
          commits.set(file, current)
        }
      }
      return files.map(file => {
        const commit = commits.get(file.path)
        return { path: file.path.split('/').slice(depth).join('/'), size: file.size, updatedAt: commit?.date ?? new Date(0), version: commit?.sha ?? '' }
      })
    }, signal)
  }

  /**
   * Opens a stored file, its content streamed out of the object store into a temporary file so later
   * operations do not change it while it is read; a copy that cannot be removed once read is left to
   * the next process.
   * @param filePath The path of the file.
   * @param options Follows the bytes read from the copy, and abandons the download.
   * @returns Its content, or null when the repository holds no such file.
   */
  async download (filePath: string, { onProgress, signal }: TransferOptions = {}): Promise<Readable | null> {
    const copy = await this.serialize(async () => {
      const stored = this.pathOf(filePath)
      const file = await this.fileAt(await this.sync(signal), stored, signal)
      if (file === undefined) {
        return null
      }
      const temporary = await scratchPath(this._cacheDir, 'git')
      await this.run(['cat-file', 'blob', file.object], { signal, output: temporary }).catch(async (error: unknown) => {
        await fs.rm(temporary, { force: true }).catch(() => undefined)
        throw error
      })
      return { temporary, size: file.size }
    }, signal)
    if (copy === null) {
      return null
    }
    const content = createReadStream(copy.temporary)
    content.on('close', () => {
      fs.rm(copy.temporary, { force: true }).catch(() => undefined)
    })
    return pipeline(content, byteCounter(copy.size, onProgress), () => undefined)
  }

  /**
   * Stores the bytes of a local file at a path of the repository and pushes the commit, nothing
   * being committed when the file did not change; git refuses a path it cannot hold.
   * @param filePath The path of the file in the repository folder.
   * @param localFile The local file.
   * @param _mediaType Unused, a file of the repository having no media type.
   * @param options Follows the bytes git writes to the remote, the size of the file standing for the
   * total, which is told once git wrote every object, and cancels the push.
   */
  async upload (filePath: string, localFile: string, _mediaType: string, { onProgress, signal }: TransferOptions = {}): Promise<void> {
    await this.serialize(async () => {
      const tip = await this.sync(signal)
      const local = path.resolve(localFile)
      const { size } = await fs.stat(local)
      const object = (await this.git(['hash-object', '-w', '--no-filters', '--', local], { signal })).trim()
      await this.commitAndPush(tip, filePath, object, (bytes, all) => onProgress?.(all ? Math.max(bytes, size) : bytes, size), signal)
    }, signal)
  }

  /**
   * Removes a file from the repository and pushes the removal; a missing file counts as removed.
   * @param filePath The path of the file.
   */
  async remove (filePath: string): Promise<void> {
    await this.serialize(async () => {
      await this.commitAndPush(await this.sync(), filePath, null)
    })
  }

  /**
   * Keeps no connection open.
   */
  async close (): Promise<void> {
    await Promise.resolve()
  }

  /**
   * Brings the copy of the repository to the branch of the remote, creating the copy on first use
   * and in place of one an earlier devtool kept with a working tree.
   * @param signal Stops the exchanges with the remote, which leave the copy as it was.
   * @returns The last commit of the branch, null when the remote has no such branch yet.
   */
  private async sync (signal?: AbortSignal): Promise<string | null> {
    const bare = await fs.stat(path.join(this._folder, 'HEAD')).then(stat => stat.isFile(), () => false)
    const worktree = await fs.stat(path.join(this._folder, '.git')).then(() => true, () => false)
    if (bare && !worktree) {
      await this.git(['remote', 'set-url', 'origin', this._settings.url])
    } else {
      await fs.rm(this._folder, { recursive: true, force: true })
      await this.create(signal)
    }
    const { branch } = this._settings
    const ref = `refs/heads/${branch}`
    if (!(await this.git(['ls-remote', 'origin', ref], { signal })).split('\n').some(line => line.endsWith(`\t${ref}`))) {
      return null
    }
    await this.git(['fetch', '-q', '--no-tags', 'origin', `+${ref}:refs/remotes/origin/${branch}`], { signal })
    return (await this.git(['rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`])).trim()
  }

  /**
   * Creates the bare copy of the repository, in the object format of the remote, cloned aside then
   * moved in place, so that an interrupted creation leaves no copy. A repository of this machine is
   * read through git like any remote, never copied file by file while others may change it.
   * @param signal Stops the clone.
   */
  private async create (signal?: AbortSignal): Promise<void> {
    await fs.mkdir(path.dirname(this._folder), { recursive: true })
    const temporary = await scratchPath(this._cacheDir, 'git')
    await this.git(['clone', '-q', '--bare', '--no-local', '--single-branch', '--no-tags', '--', this._settings.url, temporary], { signal, folder: path.dirname(temporary) })
    await fs.rename(temporary, this._folder)
  }

  /**
   * Gives the files of a commit, links, submodules and names that are not text left out.
   * @param commit The commit, null for none.
   * @param paths The options and paths limiting the files, every file when empty.
   * @param signal Stops git.
   * @returns The files.
   */
  private async filesAt (commit: string | null, paths: string[], signal?: AbortSignal): Promise<StoredFile[]> {
    if (commit === null) {
      return []
    }
    const files: StoredFile[] = []
    for (const entry of textFields(await this.run(['ls-tree', '-r', '-z', '-l', '--full-tree', commit, ...paths], { signal }))) {
      const [, mode, type, object, size, file] = TREE_ENTRY.exec(entry ?? '') ?? []
      if (type === 'blob' && FILE_MODES.has(mode)) {
        files.push({ path: file, mode, object, size: Number(size) })
      }
    }
    return files
  }

  /**
   * Gives a file of a commit.
   * @param commit The commit, null for none.
   * @param stored The path of the file from the root of the repository.
   * @param signal Stops git.
   * @returns The file, undefined when the commit holds no such file.
   */
  private async fileAt (commit: string | null, stored: string, signal?: AbortSignal): Promise<StoredFile | undefined> {
    return (await this.filesAt(commit, ['--', stored], signal)).find(file => file.path === stored)
  }

  /**
   * Commits a new content of a file, or its removal, on the last commit of the branch and pushes it,
   * nothing being committed when the file is already so. When the push fails, the change is made
   * again on the last commit of the branch then, unless that commit changed the file meanwhile,
   * which is refused. A cancel stops git at any step; one that stops a push leaves the remote free
   * to take the commit still, which the next sync tells.
   * @param base The last commit of the branch, null when the remote has no such branch yet.
   * @param filePath The path of the file in the folder of the files.
   * @param object The new content of the file in the object store, null to remove the file.
   * @param onWritten Told the bytes git reports as written to the remote, as it writes them, and
   * whether it wrote them all.
   * @param signal Cancels the commit and the push.
   */
  private async commitAndPush (base: string | null, filePath: string, object: string | null, onWritten?: (bytes: number, all: boolean) => void, signal?: AbortSignal): Promise<void> {
    const stored = this.pathOf(filePath)
    const message = object === null ? `devtool: remove ${filePath}` : `devtool: push ${filePath}`
    const commit = await this.commitOn(base, stored, object, message, signal)
    if (commit === null) {
      return
    }
    try {
      await this.push(commit, onWritten, signal)
    } catch (error) {
      if (signal?.aborted) {
        throw error
      }
      const tip = await this.sync(signal)
      const before = (await this.fileAt(base, stored, signal))?.object ?? null
      const now = (await this.fileAt(tip, stored, signal))?.object ?? null
      if (now === object) {
        return
      }
      if (now !== before) {
        throw new Error(`${filePath} changed in ${this._settings.slug} meanwhile: pull it before changing it`, { cause: error })
      }
      const again = await this.commitOn(tip, stored, object, message, signal)
      if (again !== null) {
        await this.push(again, onWritten, signal)
      }
    }
  }

  /**
   * Makes the commit of a new content of a file, or of its removal, on a base, in an index of its
   * own, keeping the mode of a file it replaces; signed when git signs commits.
   * @param base The commit holding the files changed, null for none.
   * @param stored The path of the file from the root of the repository.
   * @param object The new content of the file in the object store, null to remove the file.
   * @param message The message of the commit.
   * @param signal Cancels the commit.
   * @returns The commit, null when the file is already so.
   */
  private async commitOn (base: string | null, stored: string, object: string | null, message: string, signal?: AbortSignal): Promise<string | null> {
    const existing = await this.fileAt(base, stored, signal)
    const update = object !== null
      ? { args: ['update-index', '--add', '--cacheinfo', `${existing?.mode ?? '100644'},${object},${stored}`] }
      : existing === undefined ? null : { args: ['update-index', '-z', '--index-info'], input: `0 ${existing.object}\t${stored}\0` }
    if (update === null) {
      return null
    }
    const index = await scratchPath(this._cacheDir, 'index')
    try {
      await this.git(base === null ? ['read-tree', '--empty'] : ['read-tree', base], { index, signal })
      const before = (await this.git(['write-tree'], { index, signal })).trim()
      await this.git(update.args, { index, signal, input: update.input })
      const tree = (await this.git(['write-tree'], { index, signal })).trim()
      if (tree === before) {
        return null
      }
      const signs = (await this.git(['config', '--type=bool', '--get', 'commit.gpgSign']).catch(() => '')).trim() === 'true'
      return (await this.git([...(await this.identity()), 'commit-tree', tree, ...(base === null ? [] : ['-p', base]), '-m', message, ...(signs ? ['-S'] : [])], { signal })).trim()
    } finally {
      await fs.rm(index, { force: true }).catch(() => undefined)
    }
  }

  /**
   * Pushes a commit as the last commit of the branch, a cancelled push telling that the remote may
   * still take it.
   * @param commit The commit.
   * @param onWritten Told the bytes git reports as written to the remote, and whether it wrote them all.
   * @param signal Cancels the push.
   */
  private async push (commit: string, onWritten?: (bytes: number, all: boolean) => void, signal?: AbortSignal): Promise<void> {
    /**
     * Reports the bytes of a "Writing objects" progress line of git, and whether git wrote them all.
     * @param line A complete line of the error output of git.
     */
    const onLine = (line: string): void => {
      const written = WRITTEN_PATTERN.exec(line)
      if (written) {
        onWritten?.(Math.round(Number(written[1]) * UNIT_BYTES[written[2]]), WRITTEN_ALL.test(line))
      }
    }
    signal?.throwIfAborted()
    await this.git(['push', '--progress', 'origin', `${commit}:refs/heads/${this._settings.branch}`], { onStderr: lineReader(onLine), signal }).catch((error: unknown) => {
      throw signal?.aborted ? new PossiblyStoredError(`the push to ${this._settings.slug} was cancelled while the remote may have taken the commit`, { cause: error }) : error
    })
  }

  /**
   * Gives the identity options of the commits: none when git knows the user, else a devtool identity.
   * @returns The options to give git.
   */
  private async identity (): Promise<string[]> {
    this._identity ??= this.git(['config', 'user.email']).then(() => [], () => DEFAULT_IDENTITY)
    return this._identity
  }

  /**
   * Gives the path of a file in the repository, refusing paths leaving the folder of the files.
   * @param filePath The path of the file in the folder of the files.
   * @returns The path from the root of the repository.
   */
  private pathOf (filePath: string): string {
    const relative = pathInside(filePath)
    if (relative === null) {
      throw new Error(`${filePath} leaves the folder of the repository`)
    }
    return this._settings.path + relative
  }

  /**
   * Gives the SSH command git runs to reach the remote, failing a connection that cannot be opened
   * or whose server stops answering, unless the developer chose their own.
   * @returns The environment variable setting it, none when the developer chose a command.
   */
  private async sshCommand (): Promise<Record<string, string>> {
    if (process.env.GIT_SSH_COMMAND !== undefined || process.env.GIT_SSH !== undefined) {
      return {}
    }
    this._sshCommand ??= this.git(['config', '--get', 'core.sshCommand'], { folder: path.dirname(this._folder) }).then(() => ({}), () => ({ GIT_SSH_COMMAND: SSH_COMMAND }))
    return this._sshCommand
  }

  /**
   * Runs git and gives its standard output as text.
   * @param args The arguments of git.
   * @param options How to run git, besides its arguments.
   * @returns The standard output.
   */
  private async git (args: string[], options: GitOptions = {}): Promise<string> {
    return (await this.run(args, options)).toString()
  }

  /**
   * Runs git on the copy of the repository, whatever repository the environment of the process points
   * git at, in the C locale so its messages read the same on every machine, taking paths byte for
   * byte rather than as patterns, never asking for credentials nor running hooks, its HTTP exchanges
   * with the remote failing once they move no data for a while. It ends at most a second after git
   * exited, whatever the programs git started still hold.
   * @param args The arguments of git.
   * @param options How to run git, besides its arguments.
   * @returns The standard output, empty when it went to a file.
   */
  private async run (args: string[], { onStderr, signal, input, index, folder = this._folder, output }: GitOptions = {}): Promise<Buffer> {
    const env = await this.environment(REMOTE_COMMANDS.has(args[0]), index).catch((error: unknown) => {
      throw this.failure(args, error)
    })
    signal?.throwIfAborted()
    const file = output === undefined ? null : await fs.open(output, 'wx', 0o600)
    try {
      signal?.throwIfAborted()
      const stdout = await new Promise<Buffer>((resolve, reject) => {
        const child = spawn('git', ['-C', folder, ...EXACT_PATHS, ...TRANSPORT_LIMITS, ...NO_HOOKS, ...args], { env, stdio: ['pipe', file?.fd ?? 'pipe', 'pipe'] })
        const chunks: Buffer[] = []
        const errors: Buffer[] = []
        let written = 0
        let complained = 0
        let grace: NodeJS.Timeout | undefined
        /**
         * Stops reading the output of git, which the programs git started may still hold once it exited.
         */
        const release = (): void => {
          child.stdout?.destroy()
          child.stderr?.destroy()
        }
        /**
         * Stops git, once the operation is cancelled or its output grew too large.
         */
        const stop = (): void => {
          child.kill()
          if (child.exitCode !== null || child.signalCode !== null) {
            release()
          }
        }
        child.stdin?.on('error', () => undefined)
        child.stdin?.end(input)
        child.stdout?.on('data', (chunk: Buffer) => {
          written += chunk.length
          if (written > MAX_OUTPUT_BYTES) {
            stop()
          } else {
            chunks.push(chunk)
          }
        })
        child.stderr?.on('data', (chunk: Buffer) => {
          complained += chunk.length
          if (complained > MAX_OUTPUT_BYTES) {
            stop()
            return
          }
          errors.push(chunk)
          onStderr?.(chunk.toString())
        })
        child.once('exit', () => {
          grace = setTimeout(release, signal?.aborted ? 0 : STDIO_GRACE_MS)
        })
        child.once('error', error => {
          signal?.removeEventListener('abort', stop)
          reject(error)
        })
        child.once('close', (code: number | null) => {
          clearTimeout(grace)
          signal?.removeEventListener('abort', stop)
          const overflow = Math.max(written, complained) > MAX_OUTPUT_BYTES
          if (code === 0 && !overflow) {
            resolve(Buffer.concat(chunks))
          } else {
            reject(Object.assign(new Error(overflow ? `git wrote more than ${MAX_OUTPUT_BYTES} bytes` : `git exited with ${code ?? 'a signal'}`), { stderr: overflow ? '' : Buffer.concat(errors).toString() }))
          }
        })
        signal?.addEventListener('abort', stop, { once: true })
      })
      signal?.throwIfAborted()
      return stdout
    } catch (error) {
      signal?.throwIfAborted()
      throw this.failure(args, error)
    } finally {
      await file?.close()
    }
  }

  /**
   * Gives the environment git runs in: the one of the process, in the C locale and never asking for
   * credentials, without the variables pointing git at another repository or making it read paths
   * as patterns, as git itself names them; those carrying configuration are kept, as git keeps them
   * when it runs in another repository.
   * @param remote Whether git reaches the remote, given then the SSH command bounding its exchanges.
   * @param index Index file git uses instead of the one of the repository.
   * @returns The variables.
   */
  private async environment (remote: boolean, index?: string): Promise<NodeJS.ProcessEnv> {
    this._foreignVariables ??= execFileAsync('git', ['rev-parse', '--local-env-vars']).then(({ stdout }) => {
      return new Set([...stdout.split('\n').filter(name => name !== '' && !CONFIG_VARIABLES.has(name)), ...OTHER_FOREIGN_VARIABLES])
    }, (error: unknown) => {
      this._foreignVariables = null
      throw error
    })
    const foreign = await this._foreignVariables
    return {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !foreign.has(name))),
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
      ...index === undefined ? {} : { GIT_INDEX_FILE: index },
      ...remote ? await this.sshCommand() : {}
    }
  }

  /**
   * Describes a failed run of git, naming the backend and the command, the identity options left out.
   * @param args The arguments of git.
   * @param error Why git failed, its error output told when it wrote one.
   * @returns The error to raise.
   */
  private failure (args: string[], error: unknown): Error {
    const stderr = (error as { stderr?: string }).stderr?.split(/[\r\n]+/).filter(line => line.trim() !== '' && !PROGRESS_LINE.test(line)).join('\n')
    const shown = args.filter((arg, index) => !arg.startsWith('user.') && !(arg === '-c' && args[index + 1]?.startsWith('user.')))
    return new Error(`git ${shown.join(' ')} failed for ${this._settings.slug}: ${stderr || (error as Error).message}`, { cause: error })
  }

  /**
   * Runs the operations on the copy of the repository one after the other, whichever backend of the
   * process uses it, and holding a lock that other processes using it wait for. An operation
   * cancelled while it waits gives up at once and never starts.
   * @param task The operation.
   * @param signal Cancels the operation.
   * @returns What the operation gives.
   */
  private async serialize<T> (task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    let started = false
    /**
     * Starts the operation once the earlier ones of the process ended and no other process uses the
     * copy of the repository, unless it was cancelled meanwhile.
     * @returns What the operation gives.
     */
    const start = async (): Promise<T> => {
      started = true
      signal?.throwIfAborted()
      return withFileLock(`${this._folder}.lock`, `the copy of the repository of ${this._settings.slug}`, task, COPY_WAIT_MS, signal)
    }
    const run = (queues.get(this._folder) ?? Promise.resolve()).then(start, start)
    queues.set(this._folder, run.catch(() => undefined))
    if (!signal) {
      return run
    }
    return new Promise<T>((resolve, reject) => {
      /**
       * Gives up an operation still waiting for the earlier ones of the process.
       */
      const abort = (): void => {
        if (!started) {
          reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)))
        }
      }
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) {
        abort()
      }
      run.finally(() => signal.removeEventListener('abort', abort)).then(resolve, reject)
    })
  }
}

/** A git repository, read and written with the git of the machine and its credentials. */
export const git: BackendType<GitSettings> = {
  type: 'git',

  readOptions (section, shared, setting) {
    const url = readText(section.url)
    if (url === null) {
      return { options: null, problems: [{ setting: `${setting}.url`, message: 'must be the address of the repository' }] }
    }
    const folder = pathInside(readText(section.path) ?? '')
    if (folder === null) {
      return { options: null, problems: [{ setting: `${setting}.path`, message: 'must be a folder inside the repository' }] }
    }
    return {
      options: { ...shared, type: 'git', url, branch: readText(section.branch) ?? 'main', path: folder === '' || folder.endsWith('/') ? folder : `${folder}/` },
      problems: []
    }
  },

  create (options, context: BackendContext) {
    const name = createHash('sha256').update(options.slug).digest('hex').slice(0, 16)
    return new GitBackend({ ...options, url: absoluteUrl(options.url, context.configFolder) }, path.join(context.cacheDir, 'environment', 'git', name), context.cacheDir)
  }
}

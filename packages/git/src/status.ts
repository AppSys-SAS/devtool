import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { GitChange, GitCommit, GitDiffContent } from '@appsys-sas/devtool-shared'
import { isConflict, MAX_CHANGE_BYTES } from '@appsys-sas/devtool-shared'
import { type ChangeDiff, findWorkingMedia, mediaChange, mediaTypeOf, revisionMedia } from './media.js'
import { findRevisions, readBlobs, type RevisionObject } from './objects.js'
import { repositoryOf } from './repository.js'
import { git, gitBytes, GIT_SCAN_TIMEOUT_MS, isGitRefusal } from './run.js'
import { BRANCH_PREFIX, unlessAbsent } from './worktrees.js'

export { MAX_CHANGE_BYTES }

const REMOTE_PREFIX = 'refs/remotes/'
/** How long a command writing the index or the working tree may run, a large set of files included, before it is stopped. */
export const INDEX_WRITE_TIMEOUT_MS = 120_000
/** How many first bytes of a file tell whether it is binary, as git reads them. */
export const BINARY_PROBE_BYTES = 8000
/** The fields of each kind of entry of `git status --porcelain=v2` before its path. */
const FIELDS_BEFORE_PATH: Record<string, number> = { 1: 8, 2: 9, u: 10 }
/** The fields `git log` writes for each commit, see {@link parseCommits}. */
export const COMMIT_FORMAT = '%H%x00%P%x00%an%x00%ct%x00%s'
/** The options of `git log` that keep its output as {@link COMMIT_FORMAT} writes it, whatever the configuration. */
export const LOG_OPTIONS = ['-z', '--no-show-signature', '--no-color', '--encoding=UTF-8']

/** What a checkout has checked out and the files it holds that its last commit does not. */
export interface CheckoutStatus {
  /** The commit checked out, empty before the first commit. */
  head: string
  /** The branch checked out, empty when HEAD is detached. */
  branch: string
  /** The branch it follows, such as `origin/main`, null when it follows none. */
  upstream: string | null
  /** How many commits it has that the branch it follows has not, null without one or when that branch is gone. */
  ahead: number | null
  /** How many commits the branch it follows has that it has not, null without one or when that branch is gone. */
  behind: number | null
  /** The files changed. */
  changes: GitChange[]
}

/** The branches and remotes of a repository. */
export interface GitBranches {
  /** The local branches, by name. */
  local: string[]
  /** The branches of the remotes, such as `origin/feat/login`. */
  remote: string[]
  /** The remotes, by name. */
  remotes: string[]
}

/** One side of a change of a file, as read. */
export type ChangeSide
  = | { kind: 'absent' }
    | { kind: 'folder' }
    | { kind: 'tooLarge', size: number }
    | { kind: 'bytes', bytes: Buffer }

/**
 * Gives what follows the first fields of an entry separated by spaces.
 * @param entry The entry.
 * @param count How many fields come first.
 * @returns The rest, empty when the entry has fewer fields.
 */
function afterFields (entry: string, count: number): string {
  let index = 0
  for (let field = 0; field < count; field++) {
    index = entry.indexOf(' ', index) + 1
    if (index === 0) {
      return ''
    }
  }
  return entry.slice(index)
}

/**
 * Reads what `git status --porcelain=v2 --branch -z` writes: headers naming the commit, the branch, the branch it
 * follows and how far apart they are, then one entry per file ended by a NUL, a renamed or copied file followed by a
 * field holding its former path; the `.` written for a side without change becomes a space, as in the short format.
 * @param output What git wrote.
 * @returns What the checkout holds.
 */
export function parseCheckoutStatus (output: string): CheckoutStatus {
  const status: CheckoutStatus = { head: '', branch: '', upstream: null, ahead: null, behind: null, changes: [] }
  const fields = output.split('\0')
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]
    const header = /^# branch\.(oid|head|upstream|ab) (.*)$/.exec(field)
    if (header) {
      const [, name, value] = header
      if (name === 'oid') {
        status.head = value === '(initial)' ? '' : value
      } else if (name === 'head') {
        status.branch = value === '(detached)' ? '' : value
      } else if (name === 'upstream') {
        status.upstream = value
      } else {
        const counts = /^\+(\d+) -(\d+)$/.exec(value)
        status.ahead = counts ? Number(counts[1]) : null
        status.behind = counts ? Number(counts[2]) : null
      }
      continue
    }
    if (field.startsWith('? ')) {
      const file = field.slice(2)
      status.changes.push({ status: '??', path: file, from: null, folder: file.endsWith('/') })
      continue
    }
    const kind = field.charAt(0)
    const count = FIELDS_BEFORE_PATH[kind] as number | undefined
    if (count === undefined || field.charAt(1) !== ' ') {
      continue
    }
    const [, letters, submodule] = field.split(' ')
    const file = afterFields(field, count)
    const from = kind === '2' ? fields[++index] ?? null : null
    if (file !== '' && letters?.length === 2) {
      status.changes.push({ status: letters.replaceAll('.', ' '), path: file, from, folder: submodule?.startsWith('S') ?? false })
    }
  }
  return status
}

/**
 * Reads what a checkout has checked out and the files it holds that its last commit does not, each file git does not
 * track listed on its own, a repository inside it as one entry, ignored files left out, without taking the optional
 * locks of the repository, so that a command run meanwhile is never refused.
 * @param folder The folder of the checkout.
 * @returns What it holds.
 * @throws When git cannot be run, refuses, does not answer in time or writes too much.
 */
export async function readCheckoutStatus (folder: string): Promise<CheckoutStatus> {
  return parseCheckoutStatus(await git(folder, ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignored=no'], { timeout: GIT_SCAN_TIMEOUT_MS }))
}

/**
 * Reads the commits `git log` writes with {@link COMMIT_FORMAT} and {@link LOG_OPTIONS}: the fields of each commit
 * each ended by a NUL, which none of them holds.
 * @param output What git wrote.
 * @param extra How many fields each commit has after those of {@link COMMIT_FORMAT}.
 * @returns Each commit, with its extra fields.
 */
export function parseCommits (output: string, extra = 0): { commit: GitCommit, fields: string[] }[] {
  const size = 5 + extra
  const fields = output.split('\0')
  const commits: { commit: GitCommit, fields: string[] }[] = []
  for (let index = 0; index + size <= fields.length; index += size) {
    const [hash, parents, author, seconds, subject, ...rest] = fields.slice(index, index + size)
    if (/^[0-9a-f]+$/.test(hash)) {
      commits.push({ commit: { hash, parents: parents.split(' ').filter(Boolean), author, date: Number(seconds) * 1000, subject }, fields: rest })
    }
  }
  return commits
}

/**
 * Reads commits of a repository with `git log`.
 * @param folder A folder of the repository.
 * @param args What to list, such as a range, and its options.
 * @returns The commits, as git orders them.
 * @throws When git cannot be run, refuses, does not answer in time or writes too much.
 */
export async function readCommits (folder: string, args: string[]): Promise<GitCommit[]> {
  return parseCommits(await git(folder, ['log', ...LOG_OPTIONS, `--format=${COMMIT_FORMAT}`, ...args, '--'])).map(entry => entry.commit)
}

/**
 * Reads the commit a checkout has checked out.
 * @param folder The folder of the checkout.
 * @returns The commit, null before the first commit.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function readLastCommit (folder: string): Promise<GitCommit | null> {
  const head = (await unlessAbsent(git(folder, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']))).trim()
  return head ? (await readCommits(folder, ['-1', head]))[0] ?? null : null
}

/**
 * Reads the branch of a remote a local branch follows, as the remote names it.
 * @param folder A folder of the repository.
 * @param branch The local branch.
 * @returns The remote and the reference of the branch on it, such as `refs/heads/dev`, null when it follows none.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readUpstream (folder: string, branch: string): Promise<{ remote: string, ref: string } | null> {
  const [remote = '', ref = ''] = (await git(folder, ['for-each-ref', '--format=%(upstream:remotename)%00%(upstream:remoteref)', `refs/heads/${branch}`])).trim().split('\0')
  return remote && ref ? { remote, ref } : null
}

/**
 * Lists the local branches of a repository, the branches of its remotes as it last fetched them, without the
 * references naming the default branch of a remote, and its remotes.
 * @param folder A folder of the repository.
 * @returns The branches and remotes, sorted by name.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function listBranches (folder: string): Promise<GitBranches> {
  const remotes = (await git(folder, ['remote'])).split('\n').filter(Boolean).sort()
  const refs = (await git(folder, ['for-each-ref', '--format=%(refname)%00%(symref)', BRANCH_PREFIX, REMOTE_PREFIX])).split('\n')
  const branches: GitBranches = { local: [], remote: [], remotes }
  for (const line of refs) {
    const [ref, symref] = line.split('\0')
    if (!ref || symref) {
      continue
    }
    if (ref.startsWith(BRANCH_PREFIX)) {
      branches.local.push(ref.slice(BRANCH_PREFIX.length))
    } else if (ref.startsWith(REMOTE_PREFIX)) {
      branches.remote.push(ref.slice(REMOTE_PREFIX.length))
    }
  }
  return branches
}

/**
 * Names a repository: the path of the repository of its `origin` remote on its forge, such as `acme/shop`, else the
 * name of the folder of its main working tree.
 * @param folder The main working tree of the repository.
 * @returns The name.
 * @throws When git cannot be run or does not answer in time.
 */
export async function repositoryName (folder: string): Promise<string> {
  const origin = (await git(folder, ['remote', 'get-url', 'origin']).catch((error: unknown) => {
    if (isGitRefusal(error)) {
      return ''
    }
    throw error
  })).trim()
  return (origin && repositoryOf(origin)?.path) || path.basename(folder)
}

/**
 * Tells whether git ignores a path of a checkout, through any of its rules.
 * @param folder The folder of the checkout.
 * @param target The path, from the root of the checkout, a folder ending with `/`.
 * @returns True when it is ignored.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function isIgnored (folder: string, target: string): Promise<boolean> {
  return git(folder, ['check-ignore', '-q', '--', target]).then(() => true, (error: unknown) => {
    if ((error as { code?: unknown }).code === 1) {
      return false
    }
    throw error
  })
}

/**
 * Tells which paths a pattern of an ignore file, alone, would not make git ignore, as git reads such a pattern from
 * `.gitignore` at the root of a checkout or from `info/exclude`: it is judged in an empty repository made apart without
 * any template, so that no rule of a real one, nor of the person, weighs in.
 * @param pattern The pattern, one line.
 * @param targets The paths, from the root of a checkout, a folder ending with `/`.
 * @returns The paths the pattern does not leave out, none when it leaves them all out.
 * @throws When git cannot be run, refuses otherwise or does not answer in time, or the repository cannot be made apart.
 */
export async function patternMisses (pattern: string, targets: readonly string[]): Promise<string[]> {
  if (!targets.length) {
    return []
  }
  const apart = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-pattern-'))
  try {
    const file = path.join(apart, 'exclude')
    await fs.writeFile(file, `${pattern}\n`)
    await git(apart, ['init', '-q', '--template=', 'repository'])
    const ignored = await git(path.join(apart, 'repository'), ['-c', `core.excludesFile=${file}`, 'check-ignore', '--no-index', '--stdin', '-z'], { input: targets.map(target => `${target}\0`).join('') }).then(output => new Set(output.split('\0')), (error: unknown) => {
      if ((error as { code?: unknown }).code === 1) {
        return new Set<string>()
      }
      throw error
    })
    return targets.filter(target => !ignored.has(target))
  } finally {
    await fs.rm(apart, { recursive: true, force: true })
  }
}

/**
 * Tells why git would refuse to take a file, or the files of a folder, out of the index of a checkout, as `git rm
 * --cached` does for a path it does not track or one whose staged content would be lost, by asking git without
 * changing anything.
 * @param folder The folder of the checkout.
 * @param target The path, from the root of the checkout.
 * @returns What git answers when it refuses, null when it would take the path out.
 * @throws When git cannot be run or does not answer in time.
 */
export async function untrackRefusal (folder: string, target: string): Promise<string | null> {
  return git(folder, ['--literal-pathspecs', 'rm', '--cached', '-r', '-n', '-q', '--', target]).then(() => null, (error: unknown) => {
    if (!isGitRefusal(error)) {
      throw error
    }
    const told = (error as { stderr?: unknown }).stderr
    return (typeof told === 'string' || Buffer.isBuffer(told) ? told.toString() : '').trim() || `git refuses to stop tracking ${target}`
  })
}

/**
 * Tells whether a name is one git accepts for a tag, never one git would read as an option.
 * @param folder A folder of the repository.
 * @param name The name.
 * @returns True when git accepts it.
 * @throws When git cannot be run or does not answer in time.
 */
export async function isTagName (folder: string, name: string): Promise<boolean> {
  return git(folder, ['check-ref-format', `refs/tags/${name}`]).then(() => !name.startsWith('-'), (error: unknown) => {
    if (isGitRefusal(error)) {
      return false
    }
    throw error
  })
}

/**
 * Tells whether a name is one git accepts for a new branch, as given, without expanding shorthands such as `@{-1}`.
 * @param folder A folder of the repository.
 * @param name The name.
 * @returns True when git accepts it as it is.
 * @throws When git cannot be run or does not answer in time.
 */
export async function isBranchName (folder: string, name: string): Promise<boolean> {
  return git(folder, ['check-ref-format', '--branch', name]).then(output => output.replace(/\n$/, '') === name, (error: unknown) => {
    if (isGitRefusal(error)) {
      return false
    }
    throw error
  })
}

/**
 * Gives the path of a file of the folder git keeps a repository in, such as `info/exclude`, as git places it.
 * @param folder A folder of the repository.
 * @param name The file, from the folder git keeps the repository in.
 * @returns Its absolute path.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function gitPath (folder: string, name: string): Promise<string> {
  return (await git(folder, ['rev-parse', '--path-format=absolute', '--git-path', name])).replace(/\n$/, '')
}

/** The most bytes of a template of commit messages read; a larger one is left aside. */
export const MAX_COMMIT_TEMPLATE_BYTES = 64 * 1024

/**
 * Reads the template of commit messages a checkout is configured with (`commit.template`), as VS Code offers it: the
 * path expanded by git and taken from the checkout when relative, its comment lines and runs of blank lines removed.
 * @param folder The folder of the checkout.
 * @returns The message it starts with, null when none is configured, git cannot expand its path, it cannot be read, is
 * too large or says nothing.
 * @throws When git cannot be run or does not answer in time.
 */
export async function readCommitTemplate (folder: string): Promise<string | null> {
  const configured = await git(folder, ['config', '--type=path', '--get', 'commit.template']).then(output => output.replace(/\n$/, ''), (error: unknown) => {
    if (isGitRefusal(error)) {
      return ''
    }
    throw error
  })
  if (!configured) {
    return null
  }
  const file = path.resolve(folder, configured)
  const text = await fs.stat(file).then(
    async stats => (stats.isFile() && stats.size <= MAX_COMMIT_TEMPLATE_BYTES ? fs.readFile(file, 'utf8') : ''),
    () => ''
  ).catch(() => '')
  const message = text
    .split(/\r?\n/)
    .filter(line => !/^\s*#/.test(line))
    .map(line => (line.trim() ? line : ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return message || null
}

/**
 * Reads a file as a revision of git names it, such as `HEAD:<path>` or `:0:<path>`, as git holds it, without any
 * filter or conversion, so that nothing is downloaded.
 * @param folder A folder of the repository.
 * @param revision The revision naming the file.
 * @returns The file, absent when the revision names nothing, a folder for a submodule or a tree.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function readRevisionSide (folder: string, revision: string): Promise<ChangeSide> {
  const [side] = await readRevisionSides(folder, [revision])
  return side
}

/**
 * Reads files as revisions of git name them, as {@link readRevisionSide} does, in two runs of git for all of them.
 * @param folder A folder of the repository.
 * @param revisions The revisions naming the files.
 * @returns The files, in the same order.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function readRevisionSides (folder: string, revisions: readonly string[]): Promise<ChangeSide[]> {
  return sidesOf(folder, await findRevisions(folder, revisions))
}

/**
 * Reads the files found as revisions, those larger than {@link MAX_CHANGE_BYTES} left unread, in one run of git.
 * @param folder A folder of the repository.
 * @param found What the revisions name.
 * @returns The files, in the same order: absent, a folder for anything but a file, too large, or their bytes.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
async function sidesOf (folder: string, found: readonly RevisionObject[]): Promise<ChangeSide[]> {
  const blobs = await readBlobs(folder, found.flatMap(entry => (entry.kind === 'blob' && entry.size <= MAX_CHANGE_BYTES ? [entry.object] : [])))
  return found.map((entry): ChangeSide => {
    if (entry.kind !== 'blob') {
      return { kind: entry.kind === 'absent' ? 'absent' : 'folder' }
    }
    const bytes = blobs.get(entry.object)
    return bytes ? { kind: 'bytes', bytes } : { kind: 'tooLarge', size: entry.size }
  })
}

/**
 * Reads a file on disk as git would hold it, a link giving the path it leads to and never followed.
 * @param file The path of the file.
 * @returns The file, absent when it is missing, a folder when it is not a file.
 * @throws When it cannot be read otherwise.
 */
export async function readWorkingSide (file: string): Promise<ChangeSide> {
  const stat = await fs.lstat(file).catch((error: unknown) => {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      return null
    }
    throw error
  })
  if (!stat) {
    return { kind: 'absent' }
  }
  if (stat.isSymbolicLink()) {
    return { kind: 'bytes', bytes: Buffer.from(await fs.readlink(file)) }
  }
  if (!stat.isFile()) {
    return { kind: 'folder' }
  }
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const opened = await handle.stat()
    if (!opened.isFile()) {
      return { kind: 'folder' }
    }
    if (opened.size > MAX_CHANGE_BYTES) {
      return { kind: 'tooLarge', size: opened.size }
    }
    const bytes = Buffer.allocUnsafe(MAX_CHANGE_BYTES + 1)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    return bytesRead > MAX_CHANGE_BYTES ? { kind: 'tooLarge', size: bytesRead } : { kind: 'bytes', bytes: Buffer.from(bytes.subarray(0, bytesRead)) }
  } finally {
    await handle.close()
  }
}

/**
 * Gives the size of a side of a change.
 * @param side The side.
 * @returns Its size in bytes, null when it is absent or a folder.
 */
function sizeOf (side: ChangeSide): number | null {
  return side.kind === 'bytes' ? side.bytes.length : side.kind === 'tooLarge' ? side.size : null
}

/**
 * Puts the two sides of a change together: both texts, or why neither is shown, one being a folder, too large or
 * binary, holding a NUL among its first bytes as git checks it.
 * @param before The side before.
 * @param after The side after.
 * @returns The diff.
 */
export function diffOf (before: ChangeSide, after: ChangeSide): GitDiffContent {
  if (before.kind === 'folder' || after.kind === 'folder') {
    return { kind: 'folder' }
  }
  const sizes = { beforeSize: sizeOf(before), afterSize: sizeOf(after) }
  if (before.kind === 'tooLarge' || after.kind === 'tooLarge') {
    return { kind: 'tooLarge', ...sizes }
  }
  const [first, second] = [before, after].map(side => (side.kind === 'bytes' ? side.bytes : Buffer.alloc(0)))
  if (first.subarray(0, BINARY_PROBE_BYTES).includes(0) || second.subarray(0, BINARY_PROBE_BYTES).includes(0)) {
    return { kind: 'binary', ...sizes }
  }
  return { kind: 'text', before: first.toString('utf8'), after: second.toString('utf8') }
}

/**
 * Runs a git command on paths of a checkout given on its standard input, each taken literally, never as a pattern.
 * @param folder The folder of the checkout.
 * @param args The command and its options, before the paths.
 * @param paths The paths, from the root of the checkout.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
async function onPaths (folder: string, args: string[], paths: readonly string[]): Promise<void> {
  await git(folder, ['--literal-pathspecs', ...args, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: paths.map(file => `${file}\0`).join(''), timeout: INDEX_WRITE_TIMEOUT_MS })
}

/**
 * Reads the version of a file the index of a checkout holds as git would write it in the folder, through the line
 * endings and filters of the file.
 * @param folder The folder of the checkout.
 * @param file The path of the file, from the root of the checkout.
 * @returns Its bytes.
 * @throws When the index holds no such file, or git cannot be run or does not answer in time.
 */
export async function readIndexCheckedOut (folder: string, file: string): Promise<Buffer> {
  return gitBytes(folder, ['cat-file', '--filters', `:0:${file}`])
}

/**
 * Puts a content in the index of a checkout as the version of a file: written as a blob, through the line endings and
 * filters of the file when it comes from the folder, then given to the entry of the file, the mode of its entry, else
 * of HEAD, kept.
 * @param folder The folder of the checkout.
 * @param file The path of the file, from the root of the checkout.
 * @param content The content.
 * @param fromFolder Whether the content is as the folder holds it, else as the index holds it.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function writeIndexContent (folder: string, file: string, content: string, fromFolder = true): Promise<void> {
  const hash = (await git(folder, ['hash-object', '-w', '--stdin', fromFolder ? `--path=${file}` : '--no-filters'], { input: content, timeout: INDEX_WRITE_TIMEOUT_MS })).trim()
  const modes = await readEntryModes(folder, file)
  await git(folder, ['update-index', '--add', '--cacheinfo', `${modes.index ?? modes.head ?? '100644'},${hash},${file}`], { timeout: INDEX_WRITE_TIMEOUT_MS })
}

/**
 * Reads the modes the index and the last commit of a checkout give a file, such as `100644`, `100755` for an
 * executable file, `120000` for a link or `160000` for a submodule.
 * @param folder The folder of the checkout.
 * @param file The path of the file, from the root of the checkout.
 * @returns Each mode, null where the file is not.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readEntryModes (folder: string, file: string): Promise<{ index: string | null, head: string | null }> {
  const modeOf = (entry: string): string | null => /^(\d{6}) /.exec(entry)?.[1] ?? null
  const index = await git(folder, ['--literal-pathspecs', 'ls-files', '--stage', '-z', '--', file])
  const head = await unlessAbsent(git(folder, ['--literal-pathspecs', 'ls-tree', '-z', 'HEAD', '--', file]))
  return { index: modeOf(index.split('\0')[0]), head: modeOf(head.split('\0')[0]) }
}

/**
 * Puts the changes of files of a checkout in its index, a removed file removed from it.
 * @param folder The folder of the checkout.
 * @param paths The paths, from the root of the checkout.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function stageChanges (folder: string, paths: readonly string[]): Promise<void> {
  await onPaths(folder, ['add', '-A'], paths)
}

/**
 * Takes the changes of files of a checkout out of its index, leaving the files on disk as they are, as VS Code does:
 * the index takes them back from the last commit, a file with no change in the index left as it is; before the first
 * commit, the files leave the index.
 * @param folder The folder of the checkout.
 * @param paths The paths, from the root of the checkout, a renamed file named by both of its paths.
 * @param initial Whether the checkout has no commit yet.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function unstageChanges (folder: string, paths: readonly string[], initial: boolean): Promise<void> {
  await onPaths(folder, initial ? ['rm', '--cached', '-r', '-q', '--ignore-unmatch'] : ['reset', '-q', 'HEAD'], paths)
}

/**
 * Brings files of a checkout back to what its index holds, losing their changes on disk.
 * @param folder The folder of the checkout.
 * @param paths The paths, from the root of the checkout, each tracked.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function restoreWorkingFiles (folder: string, paths: readonly string[]): Promise<void> {
  await onPaths(folder, ['restore', '--worktree'], paths)
}

/**
 * Takes files out of the index of a checkout, leaving them on disk.
 * @param folder The folder of the checkout.
 * @param paths The paths of the files, from the root of the checkout.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function removeFromIndex (folder: string, paths: readonly string[]): Promise<void> {
  await onPaths(folder, ['rm', '--cached', '-q'], paths)
}

/**
 * Reads the diff of a change of a checkout: in the index, the file in the last commit, under its former path when it
 * was renamed or copied, against the index; in the working tree, the index as it is now, nothing when it does not hold
 * the file, or the last commit for a conflict, against the file on disk. A folder has no diff; an image, a video or a
 * PDF that is not a link gives where both versions are read rather than their bytes.
 * @param folder The folder of the checkout.
 * @param change The change, as the status of the checkout lists it.
 * @param staged Whether the change in the index is read, else the one in the working tree.
 * @returns The diff.
 * @throws When git cannot be run, refuses or does not answer in time, or when the file on disk cannot be read.
 */
export async function readChangeDiff (folder: string, change: GitChange, staged: boolean): Promise<ChangeDiff> {
  if (change.folder) {
    return { kind: 'folder' }
  }
  let before = `:0:${change.path}`
  if (staged) {
    before = `HEAD:${change.from ?? change.path}`
  } else if (isConflict(change)) {
    before = `HEAD:${change.path}`
  }
  const after = staged ? `:0:${change.path}` : null
  const working = path.join(folder, change.path)
  const revisions = after === null ? [before] : [before, after]
  const found = await findRevisions(folder, revisions)
  const [first, second] = [found[0], after === null ? null : found[found.length - 1]]
  const mime = mediaTypeOf(change.path)
  if (mime) {
    const [beforeMedia, afterMedia = await findWorkingMedia(working)] = await revisionMedia(folder, revisions, found)
    const media = mediaChange(mime, beforeMedia, afterMedia)
    if (media) {
      return media
    }
  }
  const [beforeSide, afterSide] = await sidesOf(folder, second ? [first, second] : [first])
  return diffOf(beforeSide, afterSide ?? await readWorkingSide(working))
}

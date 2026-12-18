import type { GitBlame, GitCommit, GitFileChange, GitRef, GitRefNames, GitReflogEntry, GitTreeCommit, GitTreeFilter } from '@appsys-sas/devtool-shared'
import { NO_TREE_FILTER } from '@appsys-sas/devtool-shared'
import { readDefaultBranchRef } from './branches.js'
import { type ChangeDiff, mediaChange, mediaTypeOf, revisionMedia } from './media.js'
import { findRevisions } from './objects.js'
import { keptObjectRead, keptRead, keptRefsByCommit, keptRefsVersion, keptRevisions, replacementsVersion } from './ref-cache.js'
import { git, gitAtLeast, gitBytes, GIT_SCAN_TIMEOUT_MS, isGitRefusal } from './run.js'
import { COMMIT_FORMAT, diffOf, LOG_OPTIONS, parseCommits, readCommits, readRevisionSides } from './status.js'
import { BRANCH_PREFIX, unlessAbsent } from './worktrees.js'

/** How many positions of HEAD a reflog read gives at most. */
export const REFLOG_LIMIT = 200

/** How many commits a page of the history holds. */
export const TREE_PAGE_SIZE = 200
/** The most commits a push or a pull lists. */
export const MAX_SYNC_COMMITS = 1000
/** What a commit is named by when the client gives it: its hash, whole or shortened. */
const COMMIT_HASH = /^[0-9a-f]{4,64}$/i
/** The options of `git diff` that keep its list of files as git holds them, whatever the configuration. */
const DIFF_OPTIONS = ['-z', '-M', '--no-relative', '--no-ext-diff', '--no-textconv', '--no-color', '--name-status']

/** A page of the history of every branch of a repository. */
export interface TreePage {
  commits: GitTreeCommit[]
  /** Whether the history changed since the commit the page was asked to follow. */
  restart: boolean
  /** Whether the page ends the history. */
  end: boolean
  /**
   * Names the references the page was read with: pages of the same name show the same history and references; null
   * when the page depends on more than them, such as dates read against the time it is read at, or they could not be
   * named.
   */
  version: string | null
}

/** The commits a push or a pull of a checkout would send or bring, and the range they make. */
export interface SyncRange {
  /** The commits, the newest first, at most {@link MAX_SYNC_COMMITS}. */
  commits: GitCommit[]
  /** Whether there are more commits than those listed. */
  more: boolean
  /** The commit the range starts after, null without commit. */
  base: string | null
  /** The last commit of the range, null without commit. */
  tip: string | null
}

/**
 * Gives a date a history starts or ends at as git reads it, a day taken from its first or up to its last second.
 * @param date The date, an instant in UTC, a day as `2026-12-31` or a time before now as `3.weeks.ago`.
 * @param end Whether the history ends at it.
 * @returns The date for git.
 */
function gitDate (date: string, end: boolean): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date} ${end ? '23:59:59' : '00:00:00'}` : date
}

/**
 * Gives the full names of the references of a repository among those named, the absent ones left out.
 * @param folder A folder of the repository.
 * @param names The references, by short name.
 * @returns Their full names, such as `refs/heads/main`.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
async function presentRefs (folder: string, names: GitRefNames): Promise<string[]> {
  const wanted = [...names.local.map(name => `refs/heads/${name}`), ...names.remote.map(name => `refs/remotes/${name}`), ...names.tag.map(name => `refs/tags/${name}`)]
  if (!wanted.length) {
    return []
  }
  const present = new Set((await git(folder, ['for-each-ref', '--format=%(refname)', ...wanted])).split('\n'))
  return wanted.filter(ref => present.has(ref))
}

/**
 * Tells whether HEAD is a local branch left out by the names given.
 * @param folder A folder of the repository.
 * @param hidden The local branches left out, `*` for all of them.
 * @returns Whether it is.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
async function isHeadHidden (folder: string, hidden: string[]): Promise<boolean> {
  if (!hidden.length) {
    return false
  }
  const ref = (await unlessAbsent(git(folder, ['symbolic-ref', '-q', 'HEAD']))).trim()
  if (!ref.startsWith(BRANCH_PREFIX)) {
    return false
  }
  return hidden.includes('*') || hidden.includes(ref.slice(BRANCH_PREFIX.length))
}

/**
 * Gives the arguments of git leaving references out of the group of references the next one names.
 * @param names The references left out, by short name or pattern.
 * @returns The arguments.
 */
function excluding (names: string[]): string[] {
  return names.map(name => `--exclude=${name}`)
}

/**
 * Gives the arguments of git naming the references a history walks, as a filter asks.
 * @param folder A folder of the repository.
 * @param filter The filter.
 * @returns The arguments.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
async function treeRefArgs (folder: string, filter: GitTreeFilter): Promise<string[]> {
  if (filter.branches === 'head') {
    return ['HEAD']
  }
  const solo = await presentRefs(folder, filter.solo)
  if (solo.length) {
    const base = filter.soloOwn ? await readDefaultBranchRef(folder) : null
    return base ? [...solo, '--not', base] : solo
  }
  return [
    ...excluding(filter.hidden.local),
    '--branches',
    ...excluding(filter.hidden.remote),
    '--remotes',
    ...excluding(filter.hidden.tag),
    '--tags',
    ...(await isHeadHidden(folder, filter.hidden.local) ? [] : ['HEAD'])
  ]
}

/**
 * Gives the arguments of git limiting and ordering a history as a filter asks, the references walked left out.
 * @param filter The filter.
 * @returns The arguments.
 * @throws When git cannot be run or does not answer in time.
 */
async function treeLimitArgs (filter: GitTreeFilter): Promise<string[]> {
  const text = filter.text.trim()
  return [
    '--regexp-ignore-case',
    '--fixed-strings',
    ...(text ? [`--grep=${text}`] : []),
    ...filter.authors.map(email => `--author=<${email}>`),
    ...(filter.since ? [`${await gitAtLeast(2, 37) ? '--since-as-filter' : '--since'}=${gitDate(filter.since, false)}`] : []),
    ...(filter.until ? [`--until=${gitDate(filter.until, true)}`] : []),
    ...(filter.noMerges ? ['--no-merges'] : []),
    ...(filter.firstParent ? ['--first-parent'] : []),
    filter.order === 'date' ? '--date-order' : '--topo-order',
    ...(filter.path.trim() ? ['--parents'] : [])
  ]
}

/**
 * Reads a page of the history of a repository, every local and remote branch and tag unless a filter limits it, the
 * newest first, each commit after all its children, in topological or date order. A page following others names the last commit read before it, so that a
 * history changed meanwhile is told rather than joined to pages it no longer follows. A page is kept until a reference
 * of the repository changes, but one limited to a period, which can be relative to now.
 * @param folder A folder of the repository.
 * @param skip How many commits come before the page.
 * @param after The last commit read before the page, null for the first page.
 * @param filter Which commits are read.
 * @param size How many commits the page holds at most.
 * @returns The page.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readTreePage (folder: string, skip: number, after: string | null, filter: GitTreeFilter = NO_TREE_FILTER, size = TREE_PAGE_SIZE): Promise<TreePage> {
  if (filter.since !== null || filter.until !== null) {
    return readTreePageNow(folder, skip, after, filter, size)
  }
  return keptRead(folder, JSON.stringify(['tree', filter, skip, after, size]), async () => readTreePageNow(folder, skip, after, filter, size))
}

/**
 * Reads a page of the history of a repository from git, as {@link readTreePage} gives it.
 * @param folder A folder of the repository.
 * @param skip How many commits come before the page.
 * @param after The last commit read before the page, null for the first page.
 * @param filter Which commits are read.
 * @param size How many commits the page holds at most.
 * @returns The page.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
async function readTreePageNow (folder: string, skip: number, after: string | null, filter: GitTreeFilter, size: number): Promise<TreePage> {
  const follows = skip > 0 && after !== null
  const version = filter.since !== null || filter.until !== null ? null : await keptRefsVersion(folder).catch(() => null)
  const read = async (): Promise<{ output: string, refs: Map<string, GitRef[]> }> => {
    const [revisions, refs] = await Promise.all([keptRevisions(folder, await treeRefArgs(folder, filter)), keptRefsByCommit(folder)])
    if (!revisions.length) {
      return { output: '', refs }
    }
    const args = ['--literal-pathspecs', 'log', '--stdin', ...await treeLimitArgs(filter), ...LOG_OPTIONS, `--format=${COMMIT_FORMAT}%x00%ae`, `--skip=${follows ? skip - 1 : skip}`, `-n${size + (follows ? 1 : 0)}`, '--', ...(filter.path.trim() ? [filter.path.trim()] : [])]
    return { output: await git(folder, args, { timeout: GIT_SCAN_TIMEOUT_MS, input: `${revisions.join('\n')}\n` }), refs }
  }
  const { output, refs } = await read().catch(async (error: unknown) => {
    if (isGitRefusal(error) && !(await unlessAbsent(git(folder, ['rev-parse', '-q', '--verify', 'HEAD']))).trim()) {
      return { output: '', refs: new Map<string, GitRef[]>() }
    }
    throw error
  })
  const commits = parseCommits(output, 1).map(({ commit, fields }) => ({ ...commit, email: fields[0] ?? '', refs: refs.get(commit.hash) ?? [] }))
  const stable = version !== null && await keptRefsVersion(folder).catch(() => null) === version ? version : null
  if (follows && commits.shift()?.hash !== after) {
    return { commits: [], restart: true, end: false, version: stable }
  }
  return { commits, restart: false, end: commits.length < size, version: stable }
}

/**
 * Finds a commit of a repository from its hash, whole or shortened, the hash checked before git reads it.
 * @param folder A folder of the repository.
 * @param hash The hash.
 * @returns Its whole hash, null when the repository holds no such commit.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function resolveCommit (folder: string, hash: string): Promise<string | null> {
  if (!COMMIT_HASH.test(hash)) {
    return null
  }
  return (await unlessAbsent(git(folder, ['rev-parse', '-q', '--verify', `${hash}^{commit}`]))).trim() || null
}

/**
 * Tells whether HEAD of a checkout names a commit, false before its first commit.
 * @param folder The folder of the checkout.
 * @returns Whether it does.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function hasHeadCommit (folder: string): Promise<boolean> {
  return (await unlessAbsent(git(folder, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']))).trim() !== ''
}

/**
 * Lists the authors of the commits of every branch, remote branch and tag of a repository, the most frequent first,
 * and the email it commits as.
 * @param folder A folder of the repository.
 * @returns The authors, and the email of `user.email`, null when none is set.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function listAuthors (folder: string): Promise<{ authors: { name: string, email: string, commits: number }[], me: string | null }> {
  const output = await git(folder, ['shortlog', '-sne', '--branches', '--remotes', '--tags', 'HEAD'], { timeout: GIT_SCAN_TIMEOUT_MS })
  const authors = output.split('\n').flatMap(line => {
    const found = /^\s*(\d+)\t(.*) <([^>]*)>$/.exec(line)
    return found ? [{ name: found[2], email: found[3], commits: Number(found[1]) }] : []
  })
  return { authors, me: await readCommitterEmail(folder) }
}

/**
 * Reads the email a repository commits as.
 * @param folder A folder of the repository.
 * @returns The email, `user.email`, null when none is set.
 * @throws When git cannot be run or does not answer in time.
 */
export async function readCommitterEmail (folder: string): Promise<string | null> {
  return (await unlessAbsent(git(folder, ['config', '--get', 'user.email']))).trim() || null
}

/**
 * Reads the positions HEAD of a checkout held, the latest first, as its reflog keeps them.
 * @param folder The folder of the checkout.
 * @param limit How many positions at most.
 * @returns The positions, with when HEAD moved there and what moved it.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readReflog (folder: string, limit = REFLOG_LIMIT): Promise<GitReflogEntry[]> {
  const output = await git(folder, ['log', '-g', '--no-show-signature', '--no-color', '--date=unix', '--format=%H%x00%gd%x00%gs', `-n${limit}`, 'HEAD', '--'])
  return output.split('\n').filter(Boolean).map((line, index) => {
    const [hash, selector, subject] = line.split('\0')
    return { hash, selector: `HEAD@{${index}}`, subject, date: Number(/@\{(\d+)\}$/.exec(selector)?.[1] ?? 0) * 1000 }
  })
}

/**
 * Counts the parents of a commit: none for a root commit, two or more for a merge.
 * @param folder A folder of the repository.
 * @param commit The whole hash of the commit.
 * @returns How many.
 * @throws When the repository holds no such commit, or git cannot be run or does not answer in time.
 */
export async function countParents (folder: string, commit: string): Promise<number> {
  return (await git(folder, ['rev-list', '--parents', '-n', '1', commit])).trim().split(' ').length - 1
}

/**
 * Gives the commit a commit is compared with: its first parent, or the empty tree for a root commit.
 * @param folder A folder of the repository.
 * @param commit The whole hash of the commit.
 * @returns The first parent, or the empty tree.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function baseOf (folder: string, commit: string): Promise<string> {
  const parent = (await unlessAbsent(git(folder, ['rev-parse', '-q', '--verify', `${commit}^1`]))).trim()
  return parent || emptyTree(folder)
}

/**
 * Gives the hash of the empty tree in the hash format of a repository, which a root commit is compared with.
 * @param folder A folder of the repository.
 * @returns The hash.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function emptyTree (folder: string): Promise<string> {
  return (await git(folder, ['hash-object', '-t', 'tree', '/dev/null'])).trim()
}

/**
 * Finds the start of a range of a repository from its hash: a commit, or the empty tree.
 * @param folder A folder of the repository.
 * @param hash The hash, whole or shortened.
 * @returns The whole hash, null when it names neither.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function resolveBase (folder: string, hash: string): Promise<string | null> {
  const empty = await emptyTree(folder)
  return hash === empty ? empty : resolveCommit(folder, hash)
}

/**
 * Reads the files `git diff --name-status -z` writes: a status letter, with a score for a rename or a copy, then the
 * path, a rename or a copy giving its former path first.
 * @param output What git wrote.
 * @returns The files.
 */
export function parseFileChanges (output: string): GitFileChange[] {
  const fields = output.split('\0')
  const files: GitFileChange[] = []
  for (let index = 0; index < fields.length; index++) {
    const status = fields[index].charAt(0)
    if (!status) {
      continue
    }
    if (status === 'R' || status === 'C') {
      files.push({ status, from: fields[index + 1] ?? null, path: fields[index + 2] ?? '', additions: null, deletions: null })
      index += 2
    } else {
      files.push({ status, from: null, path: fields[index + 1] ?? '', additions: null, deletions: null })
      index += 1
    }
  }
  return files.filter(file => file.path !== '')
}

/**
 * Lists the files changed between two commits of a repository.
 * @param folder A folder of the repository.
 * @param base The whole hash of the commit, or tree, the range starts after.
 * @param tip The whole hash of the last commit of the range.
 * @returns The files.
 * @throws When git cannot be run, refuses, does not answer in time or writes too much.
 */
export async function listCommitFiles (folder: string, base: string, tip: string): Promise<GitFileChange[]> {
  return keptObjectRead(JSON.stringify(['files', folder, base, tip, await replacementsVersion(folder)]), async () => parseFileChanges(await git(folder, ['diff', ...DIFF_OPTIONS, base, tip, '--'])))
}

/** How long fetching the last commit of a pull request may take, in milliseconds. */
const REQUEST_FETCH_TIMEOUT_MS = 120_000

/**
 * Makes the patch or the diff of a pull request from a repository: its last commit fetched from `origin` by the
 * reference the forge keeps of it, unless the repository holds it; then each of its commits since `base` as a mail, or
 * its changes from `base`, written the same whatever git is set to show.
 * @param folder A folder of the repository.
 * @param format A patch, one mail per commit, or a diff of all the changes.
 * @param ref The reference the forge keeps of the pull request, such as `refs/pull/12/head`.
 * @param base The whole hash of the commit its changes start from.
 * @param head The whole hash of its last commit.
 * @returns The bytes of the patch or the diff.
 * @throws When git cannot be run, refuses, does not answer in time or writes too much.
 */
export async function readRequestChanges (folder: string, format: 'patch' | 'diff', ref: string, base: string, head: string): Promise<Buffer> {
  const held = await git(folder, ['cat-file', '-e', `${head}^{commit}`]).then(() => true, (error: unknown) => {
    if (isGitRefusal(error)) {
      return false
    }
    throw error
  })
  if (!held) {
    await git(folder, ['fetch', '--no-tags', 'origin', ref], { timeout: REQUEST_FETCH_TIMEOUT_MS })
  }
  const shown = ['--binary', '--no-color', '--src-prefix=a/', '--dst-prefix=b/']
  return gitBytes(folder, format === 'patch'
    ? ['-c', 'format.numbered=auto', 'format-patch', '--stdout', '--no-cover-letter', '--subject-prefix=PATCH', '--no-signature', '--no-to', '--no-cc', '--no-from', '--no-thread', '--no-attach', ...shown, `${base}..${head}`]
    : ['diff', '--no-ext-diff', '--no-textconv', ...shown, base, head])
}

/**
 * Reads the diff of a file between two commits of a repository, its former path read before when it was renamed; an
 * image, a video or a PDF gives where both versions are read rather than their bytes.
 * @param folder A folder of the repository.
 * @param base The whole hash of the commit, or tree, the range starts after.
 * @param tip The whole hash of the last commit of the range.
 * @param file The file, as {@link listCommitFiles} lists it.
 * @returns The diff.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readCommitDiff (folder: string, base: string, tip: string, file: GitFileChange): Promise<ChangeDiff> {
  return keptObjectRead(JSON.stringify(['diff', folder, base, tip, file.from, file.path, await replacementsVersion(folder)]), async () => readCommitDiffNow(folder, base, tip, file), diff => (diff.kind === 'text' ? diff.before.length + diff.after.length : 0))
}

/**
 * Reads the diff of a file between two commits of a repository from git, as {@link readCommitDiff} gives it.
 * @param folder A folder of the repository.
 * @param base The whole hash of the commit, or tree, the range starts after.
 * @param tip The whole hash of the last commit of the range.
 * @param file The file, as {@link listCommitFiles} lists it.
 * @returns The diff.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
async function readCommitDiffNow (folder: string, base: string, tip: string, file: GitFileChange): Promise<ChangeDiff> {
  const revisions = [`${base}:${file.from ?? file.path}`, `${tip}:${file.path}`]
  const mime = mediaTypeOf(file.path)
  if (mime) {
    const [before, after] = await revisionMedia(folder, revisions, await findRevisions(folder, revisions))
    const media = mediaChange(mime, before, after)
    if (media) {
      return media
    }
  }
  const [before, after] = await readRevisionSides(folder, revisions)
  return diffOf(before, after)
}

/**
 * Gives the commits a push of a checkout would send: those its branch has that the branch it follows has not, or,
 * without one, those no branch of a remote has; the range starts after their common ancestor, or after the first
 * parent of the oldest of them.
 * @param folder The folder of the checkout.
 * @param upstream Whether it follows a branch that still exists.
 * @returns The commits and their range.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readPushRange (folder: string, upstream: boolean): Promise<SyncRange> {
  const listed = await readCommits(folder, [`-n${MAX_SYNC_COMMITS + 1}`, ...(upstream ? ['@{upstream}..HEAD'] : ['HEAD', '--not', '--remotes'])])
  const commits = listed.slice(0, MAX_SYNC_COMMITS)
  if (!commits.length) {
    return { commits, more: false, base: null, tip: null }
  }
  const tip = commits[0].hash
  const base = upstream ? (await git(folder, ['merge-base', '@{upstream}', 'HEAD'])).trim() : await baseOf(folder, commits.at(-1)!.hash)
  return { commits, more: listed.length > MAX_SYNC_COMMITS, base, tip }
}

/**
 * Gives the commits a pull of a checkout would bring from the branch it follows, as last fetched; the range starts
 * after their common ancestor.
 * @param folder The folder of the checkout.
 * @returns The commits and their range.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readPullRange (folder: string): Promise<SyncRange> {
  const listed = await readCommits(folder, [`-n${MAX_SYNC_COMMITS + 1}`, 'HEAD..@{upstream}'])
  const commits = listed.slice(0, MAX_SYNC_COMMITS)
  if (!commits.length) {
    return { commits, more: false, base: null, tip: null }
  }
  const base = (await git(folder, ['merge-base', 'HEAD', '@{upstream}'])).trim()
  return { commits, more: listed.length > MAX_SYNC_COMMITS, base, tip: commits[0].hash }
}

/**
 * Lists the files git does not track under a folder of a checkout, its ignored files left out; a folder holding a
 * repository of its own is listed as that folder, ending with `/`.
 * @param folder The folder of the checkout.
 * @param target The folder, from the root of the checkout, ending with `/`.
 * @returns The paths, from the root of the checkout.
 * @throws When git cannot be run, refuses, does not answer in time or writes too much.
 */
export async function listUntracked (folder: string, target: string): Promise<string[]> {
  return (await git(folder, ['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', target])).split('\0').filter(Boolean)
}

/**
 * Tells which of some files of a checkout its index holds.
 * @param folder The folder of the checkout.
 * @param files The paths of the files, from the root of the checkout.
 * @returns The paths the index holds.
 * @throws When git cannot be run, refuses, does not answer in time or writes too much.
 */
export async function listTracked (folder: string, files: readonly string[]): Promise<Set<string>> {
  if (!files.length) {
    return new Set()
  }
  return new Set((await git(folder, ['--literal-pathspecs', 'ls-files', '-z', '--', ...files])).split('\0').filter(Boolean))
}

/** The most lines of a file a blame reads; a longer file is refused. */
export const MAX_BLAME_LINES = 50_000

/**
 * Reads which commit last changed each line of a file of a checkout, as it is on disk, as `git blame --porcelain`
 * tells it: the lines not committed yet carry a hash made of zeros.
 * @param folder The folder of the checkout.
 * @param file The path of the file, from the root of the checkout.
 * @returns The lines and their commits.
 * @throws When git cannot be run, refuses (a file it does not track), does not answer in time or writes too much, or the
 * file is binary or longer than {@link MAX_BLAME_LINES} lines.
 */
export async function readBlame (folder: string, file: string): Promise<GitBlame> {
  const output = await git(folder, ['blame', '--porcelain', '--', file], { timeout: GIT_SCAN_TIMEOUT_MS })
  const lines: GitBlame['lines'] = []
  const commits: GitBlame['commits'] = {}
  let current: string | null = null
  for (const row of output.split('\n')) {
    if (row.startsWith('\t')) {
      if (current === null) {
        continue
      }
      if (row.includes('\0')) {
        throw new Error(`${file} is binary: git blame reads text only`)
      }
      lines.push({ commit: current, text: row.slice(1) })
      if (lines.length > MAX_BLAME_LINES) {
        throw new Error(`${file} has more than ${MAX_BLAME_LINES} lines, more than a blame reads`)
      }
      continue
    }
    const header = /^([0-9a-f]{40,64}) \d+ \d+(?: \d+)?$/.exec(row)
    if (header) {
      current = header[1]
      commits[current] ??= { author: '', email: '', time: 0, summary: '' }
      continue
    }
    const space = row.indexOf(' ')
    const commit = current === null ? undefined : commits[current]
    if (!commit || space < 0) {
      continue
    }
    const value = row.slice(space + 1)
    switch (row.slice(0, space)) {
      case 'author':
        commit.author = value
        break
      case 'author-mail':
        commit.email = value.replace(/^<|>$/g, '')
        break
      case 'author-time':
        commit.time = Number(value) || 0
        break
      case 'summary':
        commit.summary = value
        break
    }
  }
  return { lines, commits }
}

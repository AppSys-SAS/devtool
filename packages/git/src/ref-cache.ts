import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { GitRef } from '@appsys-sas/devtool-shared'
import { git, GIT_SCAN_TIMEOUT_MS } from './run.js'
import { unlessAbsent } from './worktrees.js'

/** How many sets of revisions each folder keeps, the ones resolved longest ago forgotten first. */
const KEPT_REVISIONS = 20
/** How many reads each folder keeps, the ones read longest ago forgotten first. */
const KEPT_VALUES = 50
/** The arguments naming every local and remote branch, every tag and HEAD, whose commits the references read give. */
export const EVERY_REF_ARGS: readonly string[] = ['--branches', '--remotes', '--tags', 'HEAD']

/** The references of a repository as read for a folder, kept until they change. */
interface RefState {
  /** What changes whenever a reference of the repository or the HEAD of the folder changes. */
  fingerprint: string
  /** Whether the tags are read, the branches and HEAD alone being read first. */
  tags: boolean
  /** Whether the repository holds tags, the references read without them then lacking some; false until they are read. */
  tagged: boolean
  /** The references of each commit, as `git log --decorate` shows them. */
  byCommit: Map<string, GitRef[]>
  /**
   * The commits every local and remote branch, every tag and HEAD point at, in the order of `--branches --remotes
   * --tags HEAD`, which orders commits of the same date: the history read from them.
   */
  roots: string[]
  /** The commit each annotated tag names, by the object of the tag. */
  peeled: Map<string, string>
  /** The revisions sets of references stand for, by their arguments joined. */
  revisions: Map<string, string[]>
  /** What reads depending only on the references gave, by the key of each read. */
  values: Map<string, Promise<unknown>>
  /** The key of the read kept last of each group whose reads replace each other, by the group. */
  latest: Map<string, string>
}

/** Where git keeps the references of the repository of each folder and the HEAD of the folder, by folder. */
const places = new Map<string, Promise<{ common: string, head: string }>>()
/** The references read last, by folder. */
const states = new Map<string, RefState>()
/** The reads of the references running for each folder, the branches alone and with the tags, with the fingerprint each started at. */
const reading = new Map<string, { fingerprint: string, tags: boolean, state: Promise<RefState> }[]>()
/** What is told once the tags of a folder are read after its branches, by the listener. */
const tagListeners = new Set<(folder: string) => void>()

/**
 * Tells a listener each time the tags of a folder holding tags are read after its branches and HEAD, the references
 * then naming another version.
 * @param listener What is told, with the folder.
 * @returns What stops telling it.
 */
export function onTagsRead (listener: (folder: string) => void): () => void {
  tagListeners.add(listener)
  return () => tagListeners.delete(listener)
}

/**
 * Finds where git keeps the references of the repository of a folder and the HEAD of the folder, found once.
 * @param folder A folder of the repository.
 * @returns The folder shared by the worktrees and the file HEAD of the folder.
 * @throws When git cannot be run or refuses.
 */
async function placesOf (folder: string): Promise<{ common: string, head: string }> {
  let found = places.get(folder)
  if (!found) {
    found = git(folder, ['rev-parse', '--absolute-git-dir', '--git-common-dir']).then(output => {
      const [gitDir, common] = output.split('\n')
      return { common: path.resolve(folder, common), head: path.join(gitDir, 'HEAD') }
    })
    found.catch(() => places.delete(folder))
    places.set(folder, found)
  }
  return found
}

/**
 * Tells what changes whenever a reference of a repository changes, without reading them: the last change of each
 * folder of loose references, git replacing a reference through a new file in its folder, of the packed references,
 * of a reference table, of the HEAD and the location of each worktree, of the HEAD of the folder, of the configuration,
 * which names the branches followed, and of the shallow boundary, and the `.git` of the folder; a folder among these
 * files, such as the `.git` folder whose entries git adds and removes as it works, counts only for what it is.
 * @param folder A folder of the repository.
 * @returns The fingerprint.
 * @throws When git cannot be run or refuses.
 */
async function fingerprintOf (folder: string): Promise<string> {
  const { common, head } = await placesOf(folder)
  const parts: string[] = []
  const visit = async (directory: string): Promise<void> => {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => null)
    const stat = await fs.stat(directory).catch(() => null)
    parts.push(`${directory}:${stat?.mtimeMs ?? '-'}`)
    await Promise.all((entries ?? []).filter(entry => entry.isDirectory()).map(async entry => visit(path.join(directory, entry.name))))
  }
  await Promise.all([visit(path.join(common, 'refs')), visit(path.join(common, 'reftable'))])
  const worktrees = await fs.readdir(path.join(common, 'worktrees'), { withFileTypes: true }).catch(() => [])
  const worktreeFiles = worktrees.filter(entry => entry.isDirectory()).flatMap(entry => ['HEAD', 'gitdir'].map(name => path.join(common, 'worktrees', entry.name, name)))
  for (const file of [path.join(common, 'packed-refs'), path.join(common, 'shallow'), path.join(common, 'config'), head, path.join(folder, '.git'), ...worktreeFiles]) {
    const stat = await fs.stat(file).catch(() => null)
    parts.push(`${file}:${stat ? (stat.isDirectory() ? `${stat.ino}` : `${stat.ino}:${stat.size}:${stat.mtimeMs}`) : '-'}`)
    if (!stat && file === head) {
      places.delete(folder)
    }
  }
  return parts.sort().join('\n')
}

/**
 * Reads the references of a repository by the commit each points at, as `git log --decorate` shows them: the branch
 * checked out first and marked, HEAD alone when it is detached, local branches, remote branches but their HEAD, and
 * tags, an annotated one at the commit it names; the stash and other references left out. The commits all of them
 * point at, those of a remote `HEAD` included, are the roots the history is read from. Without the tags, which a
 * repository may hold by the thousands, one file and one tag object each, the branches and HEAD alone are read.
 * @param folder A folder of the repository, whose HEAD is read.
 * @param tags Whether the tags are read.
 * @returns The references of each commit, by its hash, the roots of the history and the commit each annotated tag
 * names.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
async function readRefs (folder: string, tags: boolean): Promise<{ byCommit: Map<string, GitRef[]>, roots: string[], peeled: Map<string, string>, tagged: boolean }> {
  const [listed, head, branch] = await Promise.all([
    git(folder, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(*objectname)', 'refs/heads', 'refs/remotes', ...(tags ? ['refs/tags'] : [])], { timeout: GIT_SCAN_TIMEOUT_MS }),
    unlessAbsent(git(folder, ['rev-parse', '-q', '--verify', 'HEAD^{commit}'])),
    unlessAbsent(git(folder, ['symbolic-ref', '-q', 'HEAD']))
  ])
  const byCommit = new Map<string, GitRef[]>()
  const roots = new Set<string>()
  const peeled = new Map<string, string>()
  const add = (commit: string, ref: GitRef): void => {
    const refs = byCommit.get(commit) ?? []
    byCommit.set(commit, ref.current || ref.kind === 'head' ? [ref, ...refs] : [...refs, ref])
  }
  const current = branch.trim()
  if (!current.startsWith('refs/heads/') && head.trim()) {
    add(head.trim(), { name: 'HEAD', kind: 'head', current: false })
  }
  for (const line of listed.split('\n')) {
    const [name, object, peeledObject] = line.split('\0')
    const commit = peeledObject || object
    if (!name || !commit) {
      continue
    }
    roots.add(commit)
    if (peeledObject) {
      peeled.set(object, peeledObject)
    }
    if (name.startsWith('refs/heads/')) {
      add(commit, { name: name.slice('refs/heads/'.length), kind: 'local', current: name === current })
    } else if (name.startsWith('refs/remotes/') && !name.endsWith('/HEAD')) {
      add(commit, { name: name.slice('refs/remotes/'.length), kind: 'remote', current: false })
    } else if (name.startsWith('refs/tags/')) {
      add(commit, { name: name.slice('refs/tags/'.length), kind: 'tag', current: false })
    }
  }
  if (head.trim()) {
    roots.add(head.trim())
  }
  return { byCommit, roots: [...roots], peeled, tagged: [...byCommit.values()].some(refs => refs.some(ref => ref.kind === 'tag')) }
}

/**
 * Gives the references of a repository as read for a folder, read again only once one of them changed: as IntelliJ
 * shows its log before its tags, the branches and HEAD are read first and given while the tags are read behind, the
 * references with the tags then taking their place and the listeners of {@link onTagsRead} told.
 * @param folder A folder of the repository.
 * @param tags Whether the tags are waited for.
 * @returns The references, with the tags once read or when they are waited for.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
async function refStateOf (folder: string, tags = false): Promise<RefState> {
  const fingerprint = await fingerprintOf(folder)
  const kept = states.get(folder)
  if (kept?.fingerprint === fingerprint && (kept.tags || !tags)) {
    if (!kept.tags) {
      readRefState(folder, fingerprint, true).catch(() => undefined)
    }
    return kept
  }
  if (tags) {
    return readRefState(folder, fingerprint, true)
  }
  readRefState(folder, fingerprint, true).catch(() => undefined)
  return readRefState(folder, fingerprint, false)
}

/**
 * Reads the references of a repository for a folder, a read of the same references running meanwhile shared, and
 * keeps them while none changed, references with the tags never replaced by the branches alone.
 * @param folder A folder of the repository.
 * @param fingerprint What the references are read at.
 * @param tags Whether the tags are read.
 * @returns The references.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
async function readRefState (folder: string, fingerprint: string, tags: boolean): Promise<RefState> {
  const running = reading.get(folder)?.find(entry => entry.fingerprint === fingerprint && entry.tags === tags)
  if (running) {
    return running.state
  }
  const state = (async (): Promise<RefState> => {
    const read: RefState = { fingerprint, tags, ...await readRefs(folder, tags), revisions: new Map<string, string[]>(), values: new Map<string, Promise<unknown>>(), latest: new Map<string, string>() }
    const kept = states.get(folder)
    if (kept?.fingerprint === fingerprint && (kept.tags || (tags && !read.tagged))) {
      kept.tags = true
      return kept
    }
    if (await fingerprintOf(folder) === fingerprint && !(kept?.fingerprint === fingerprint && kept.tags && !tags)) {
      states.set(folder, read)
      if (read.tagged) {
        for (const listener of tagListeners) {
          listener(folder)
        }
      }
    }
    return read
  })()
  const entry = { fingerprint, tags, state }
  reading.set(folder, [...reading.get(folder) ?? [], entry])
  try {
    return await state
  } finally {
    const left = (reading.get(folder) ?? []).filter(other => other !== entry)
    if (left.length) {
      reading.set(folder, left)
    } else {
      reading.delete(folder)
    }
  }
}

/**
 * Gives the references of each commit of a repository, as `git log --decorate` shows them for a folder, kept until one
 * of them changes.
 * @param folder A folder of the repository, whose HEAD is read.
 * @returns The references of each commit, by its hash.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function keptRefsByCommit (folder: string): Promise<Map<string, GitRef[]>> {
  return (await refStateOf(folder)).byCommit
}

/**
 * Names the state of the references of a repository as read for a folder, the same name standing for the same
 * references, commits and HEAD: those read before the tags of a repository holding tags name another state than
 * those read with them.
 * @param folder A folder of the repository, whose HEAD is read.
 * @returns The name.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function keptRefsVersion (folder: string): Promise<string> {
  const state = await refStateOf(folder)
  return createHash('sha1').update(state.fingerprint).update(state.tagged ? '' : '\0without tags').digest('hex')
}

/**
 * Names the state of the replacements of objects of a repository (`git replace`), which change what its objects hold
 * as git reads them, without running git: the last change of their folder, of the packed references and of a reference
 * table, the same name standing for the same replacements.
 * @param folder A folder of the repository.
 * @returns The name.
 * @throws When git cannot be run or refuses.
 */
export async function replacementsVersion (folder: string): Promise<string> {
  const { common } = await placesOf(folder)
  const files = [path.join(common, 'refs', 'replace'), path.join(common, 'packed-refs'), path.join(common, 'reftable')]
  const stats = await Promise.all(files.map(async file => fs.stat(file).catch(() => null)))
  return stats.map(stat => (stat ? `${stat.ino}:${stat.size}:${stat.mtimeMs}` : '-')).join('|')
}

/**
 * Gives what a read depending only on the references of a repository and on its objects gives, read once until a
 * reference changes; a failed read is forgotten, and a read of a group forgets the read of the same group kept before.
 * @param folder A folder of the repository, whose HEAD is read.
 * @param key What names the read among those of the folder.
 * @param read The read.
 * @param group Names the reads only the last of which is kept, such as large reads of a whole history; none by default.
 * @returns What it gives.
 * @throws When git cannot be run, refuses otherwise, does not answer in time, or the read fails.
 */
export async function keptRead<T> (folder: string, key: string, read: () => Promise<T>, group: string | null = null): Promise<T> {
  const state = await refStateOf(folder)
  let kept = state.values.get(key) as Promise<T> | undefined
  if (!kept) {
    const before = group === null ? undefined : state.latest.get(group)
    if (group !== null && before !== key) {
      if (before !== undefined) {
        state.values.delete(before)
      }
      state.latest.set(group, key)
    }
    kept = read()
    kept.catch(() => {
      if (state.values.get(key) === kept) {
        state.values.delete(key)
      }
    })
    state.values.set(key, kept)
    if (state.values.size > KEPT_VALUES) {
      state.values.delete(state.values.keys().next().value!)
    }
  }
  return kept
}

/** What reads depending only on objects gave, which never change, with their size, by the key of each read, the oldest first. */
const objectReads = new Map<string, { read: Promise<unknown>, size: number }>()
/** The size of everything kept in {@link objectReads}. */
let objectReadsSize = 0
/** How many reads depending only on objects are kept, the ones used longest ago forgotten first. */
const KEPT_OBJECT_READS = 500
/** The largest size of all the reads depending only on objects kept together, in characters. */
const KEPT_OBJECT_SIZE = 64 * 1024 * 1024
/** The largest size of one read depending only on objects kept, in characters. */
const KEPT_OBJECT_READ_SIZE = 1024 * 1024

/**
 * Forgets a read depending only on objects.
 * @param key What names the read.
 */
function forgetObjectRead (key: string): void {
  objectReadsSize -= objectReads.get(key)?.size ?? 0
  objectReads.delete(key)
}

/**
 * Gives what a read depending only on objects of a repository gives, such as the files a commit changes, read once
 * since objects never change; a failed read is forgotten, and so is a read larger than {@link KEPT_OBJECT_READ_SIZE},
 * the reads used longest ago being forgotten past {@link KEPT_OBJECT_READS} reads or {@link KEPT_OBJECT_SIZE} in all.
 * @param key What names the read, the objects it reads included.
 * @param read The read.
 * @param sizeOf Gives the size of what the read gave, in characters, nothing by default.
 * @returns What it gives.
 * @throws When the read fails.
 */
export async function keptObjectRead<T> (key: string, read: () => Promise<T>, sizeOf: (value: T) => number = () => 0): Promise<T> {
  const found = objectReads.get(key)
  if (found) {
    objectReads.delete(key)
    objectReads.set(key, found)
    return found.read as Promise<T>
  }
  const entry = { read: read(), size: 0 }
  objectReads.set(key, entry)
  entry.read.then(value => {
    if (objectReads.get(key) !== entry) {
      return
    }
    const size = sizeOf(value)
    if (size > KEPT_OBJECT_READ_SIZE) {
      forgetObjectRead(key)
      return
    }
    entry.size = size
    objectReadsSize += size
    trimObjectReads()
  }, () => {
    if (objectReads.get(key) === entry) {
      forgetObjectRead(key)
    }
  })
  trimObjectReads()
  return entry.read
}

/**
 * Forgets the reads depending only on objects used longest ago until at most {@link KEPT_OBJECT_READS} reads of at
 * most {@link KEPT_OBJECT_SIZE} in all are kept.
 */
function trimObjectReads (): void {
  while (objectReads.size > KEPT_OBJECT_READS || objectReadsSize > KEPT_OBJECT_SIZE) {
    forgetObjectRead(objectReads.keys().next().value!)
  }
}

/**
 * Gives the revisions arguments of `git rev-list` naming references stand for, such as `--branches` or `--not`, as
 * `git rev-parse` resolves them, kept until a reference of the repository changes.
 * @param folder A folder of the repository, whose HEAD is read.
 * @param args The arguments.
 * @returns The revisions, a commit or `^` and a commit left out, one per line as `git rev-list --stdin` reads them.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function keptRevisions (folder: string, args: readonly string[]): Promise<string[]> {
  const state = await refStateOf(folder)
  const key = JSON.stringify(args)
  if (key === JSON.stringify(EVERY_REF_ARGS)) {
    return state.roots
  }
  const kept = state.revisions.get(key)
  if (kept) {
    return kept
  }
  const lines = (await git(folder, ['rev-parse', ...args], { timeout: GIT_SCAN_TIMEOUT_MS })).split('\n').filter(Boolean)
  const revisions = [...new Set(lines.map(line => {
    const excluded = line.startsWith('^')
    const object = excluded ? line.slice(1) : line
    return `${excluded ? '^' : ''}${state.peeled.get(object) ?? object}`
  }))]
  if (states.get(folder) === state) {
    state.revisions.delete(key)
    state.revisions.set(key, revisions)
    if (state.revisions.size > KEPT_REVISIONS) {
      state.revisions.delete(state.revisions.keys().next().value!)
    }
  }
  return revisions
}

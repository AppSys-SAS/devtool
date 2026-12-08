import { execFile } from 'node:child_process'
import { createHash, type Hash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const GIT_TIMEOUT_MS = 5000
/** How long git may take to read or remove the files of a worktree, a large one included. */
const WORKTREE_FILES_TIMEOUT_MS = 120_000
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
/** The variables git reads that carry configuration, kept as git keeps them in another repository. */
const CONFIG_VARIABLES = new Set(['GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT'])
const BRANCH_PREFIX = 'refs/heads/'
/** The folder of a git repository holding a folder of its own for each worktree but the main one. */
export const WORKTREES_FOLDER = 'worktrees'
/** The file of the folder of a worktree in its repository naming the branch or commit it has checked out. */
export const WORKTREE_HEAD_FILE = 'HEAD'
/** The file git writes in the folder of a worktree in its repository once the files of the worktree are checked out. */
export const WORKTREE_INDEX_FILE = 'index'
/** The folder of the folder of a worktree in its repository whose `HEAD` file grows each time the worktree checks out another commit. */
export const WORKTREE_LOGS_FOLDER = 'logs'
const MAX_LABEL_LENGTH = 63
const SUFFIX_LENGTH = 6

/** Where a folder sits in git. */
export interface GitFolder {
  /** The root of the working tree holding the folder. */
  toplevel: string
  /** The folder shared by every worktree of the repository, naming the repository. */
  commonDir: string
  /** The branch checked out, empty when HEAD is detached. */
  branch: string
}

/** A file of a worktree git does not hold as it is: changed, added, removed or not tracked. */
export interface WorktreeChange {
  /** Its status, the two letters `git status --porcelain` writes, such as ` M` or `??`. */
  status: string
  /** Its path in the worktree. */
  path: string
}

/** What a worktree holds that its branch does not. */
export interface WorktreeContent {
  /** The files changed, added, removed or not tracked. */
  changes: WorktreeChange[]
  /** How many files or folders git ignores in it, such as local configuration files. */
  ignored: number
  /** Changes whenever one of those files or folders changes, its size, its times or its status. */
  fingerprint: string
}

/** A worktree of a repository, as git lists it. */
export interface GitWorktree {
  /** Its folder. */
  path: string
  /** The branch checked out, empty when HEAD is detached. */
  branch: string
  /** Whether it is the bare repository itself, without files. */
  bare: boolean
  /** Whether git would prune it, its folder being gone. */
  prunable: boolean
  /** Whether it is locked, git then refusing to remove it. */
  locked: boolean
}

let foreignVariables: Promise<Set<string>> | null = null

/**
 * Gives the environment git runs in: the one of the process in the C locale, without the variables pointing
 * git at another repository, as git itself names them.
 * @returns The variables.
 */
async function gitEnvironment (): Promise<NodeJS.ProcessEnv> {
  foreignVariables ??= execFileAsync('git', ['rev-parse', '--local-env-vars'], { timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' }).then(
    ({ stdout }) => new Set(stdout.split('\n').filter(name => name !== '' && !CONFIG_VARIABLES.has(name))),
    (error: unknown) => {
      foreignVariables = null
      throw error
    }
  )
  const foreign = await foreignVariables
  return { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !foreign.has(name))), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
}

/**
 * Runs git in a folder, a run that does not end in time stopped.
 * @param folder The folder.
 * @param args The arguments of git.
 * @param timeout How long git may run, a few seconds by default.
 * @returns What git wrote.
 */
async function git (folder: string, args: string[], timeout = GIT_TIMEOUT_MS): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', folder, ...args], { env: await gitEnvironment(), timeout, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT_BYTES })
  return stdout
}

/**
 * Tells where a folder sits in git.
 * @param folder The folder.
 * @returns Its working tree, repository and branch, null when it is in no repository, or missing.
 * @throws When git cannot be run or does not answer in time.
 */
export async function readGitFolder (folder: string): Promise<GitFolder | null> {
  let paths: string
  try {
    paths = await git(folder, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'])
  } catch (error) {
    if (isGitRefusal(error)) {
      return null
    }
    throw error
  }
  const [toplevel, commonDir] = paths.split('\n')
  if (!toplevel || !commonDir) {
    return null
  }
  const ref = (await git(folder, ['symbolic-ref', '-q', 'HEAD']).catch((error: unknown) => {
    if (isGitRefusal(error)) {
      return ''
    }
    throw error
  })).trim()
  return { toplevel, commonDir, branch: ref.startsWith(BRANCH_PREFIX) ? ref.slice(BRANCH_PREFIX.length) : '' }
}

/**
 * Tells whether git ran and refused, as it does outside a repository or on a detached HEAD, rather than not
 * running at all or being stopped.
 * @param error The failure of the run.
 * @returns True when git exited with a code of its own.
 */
function isGitRefusal (error: unknown): boolean {
  const failure = error as { code?: unknown, killed?: boolean }
  return typeof failure.code === 'number' && !failure.killed
}

/**
 * Lists the worktrees of a repository.
 * @param folder A folder of the repository.
 * @returns The worktrees, the main one first.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function listGitWorktrees (folder: string): Promise<GitWorktree[]> {
  return parseWorktreeList(await git(folder, ['worktree', 'list', '--porcelain', '-z']))
}

/**
 * Stamps what a worktree has checked out, from the folder git keeps it in within its repository: the branch or commit
 * named by its HEAD, whether git has written its index, which it does once the files are checked out, and how long the
 * log of its HEAD is, which grows each time it checks out another commit. Reading the files of a worktree only changes
 * its index, never its stamp; a file that cannot be read is stamped as such.
 * @param folder The folder of the worktree in its repository.
 * @returns The stamp.
 */
export async function stampCheckout (folder: string): Promise<string> {
  const [head, index, log] = await Promise.all([
    fs.readFile(path.join(folder, WORKTREE_HEAD_FILE), 'utf8').catch(() => '-'),
    fs.access(path.join(folder, WORKTREE_INDEX_FILE)).then(() => 'index', () => '-'),
    fs.stat(path.join(folder, WORKTREE_LOGS_FOLDER, WORKTREE_HEAD_FILE)).then(stat => String(stat.size), () => '-')
  ])
  return `${head.trim()}\0${index}\0${log}`
}

/**
 * Stamps what each worktree of a repository has checked out, see {@link stampCheckout}, the main one being kept in the
 * folder of the repository itself.
 * @param commonDir The folder shared by every worktree of the repository.
 * @returns The stamp of each worktree, by the folder git keeps it in within the repository.
 * @throws When the folders of the worktrees cannot be read.
 */
export async function stampCheckouts (commonDir: string): Promise<Record<string, string>> {
  const worktrees = path.join(commonDir, WORKTREES_FOLDER)
  const entries = await fs.readdir(worktrees, { withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  })
  const folders = [commonDir, ...entries.filter(entry => entry.isDirectory()).map(entry => path.join(worktrees, entry.name))]
  return Object.fromEntries(await Promise.all(folders.map(async folder => [folder, await stampCheckout(folder)] as const)))
}

/**
 * Tells what a worktree holds that its branch does not: the files changed, added, removed or not tracked, how many
 * files or folders git ignores in it, and a fingerprint of the commit and branch it has checked out and of the path,
 * size and times of each of them and of everything under those that are folders.
 * @param folder The folder of the worktree.
 * @returns What it holds.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readWorktreeContent (folder: string): Promise<WorktreeContent> {
  const changes = parseStatus(await git(folder, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], WORKTREE_FILES_TIMEOUT_MS))
  const ignored = parseStatus(await git(folder, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignored=traditional'], WORKTREE_FILES_TIMEOUT_MS)).filter(change => change.status === '!!')
  const hash = createHash('sha256')
  const commit = await unlessAbsent(git(folder, ['rev-parse', '-q', '--verify', 'HEAD']))
  const branch = await unlessAbsent(git(folder, ['symbolic-ref', '-q', 'HEAD']))
  hash.update(`${commit.trim()}\0${branch.trim()}\0`)
  await stampEntries(hash, folder, [...changes, ...ignored].map(change => `${change.status}${change.path}`))
  return { changes, ignored: ignored.length, fingerprint: hash.digest('hex') }
}

/**
 * Gives what a quiet git query wrote, or nothing when it found nothing, as `rev-parse -q --verify` and
 * `symbolic-ref -q` tell by exiting with 1.
 * @param query The query.
 * @returns What it wrote, empty when it found nothing.
 * @throws When git fails otherwise, refuses or does not answer in time.
 */
export async function unlessAbsent (query: Promise<string>): Promise<string> {
  return query.catch((error: unknown) => {
    if ((error as { code?: unknown }).code === 1) {
      return ''
    }
    throw error
  })
}

/**
 * Adds to a hash the path, size and times of entries of a folder, in order, then those of everything under the folders
 * among them, sorted by name, the links never followed; an entry that cannot be read is hashed as such.
 * @param hash The hash.
 * @param folder The folder the entries are in.
 * @param entries The entries, each a status of two characters followed by its path in the folder.
 */
async function stampEntries (hash: Hash, folder: string, entries: string[]): Promise<void> {
  const stats = await Promise.all(entries.map(async entry => fs.lstat(path.join(folder, entry.slice(2))).catch(() => null)))
  for (const [index, entry] of entries.entries()) {
    const stat = stats[index]
    hash.update(`${entry}\0${stat ? `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` : '-'}\0`)
  }
  for (const [index, entry] of entries.entries()) {
    if (stats[index]?.isDirectory()) {
      const names = await fs.readdir(path.join(folder, entry.slice(2))).catch(() => null)
      if (!names) {
        hash.update(`${entry}\0?\0`)
        continue
      }
      await stampEntries(hash, folder, names.sort().map(name => `${entry.slice(0, 2)}${path.join(entry.slice(2), name)}`))
    }
  }
}

/**
 * Removes a worktree of a repository with its files, the changes it holds included, keeping its branch.
 * @param folder A folder of the repository.
 * @param worktree The folder of the worktree.
 * @throws When git cannot be run, refuses, such as for a locked worktree, or does not end in time.
 */
export async function removeGitWorktree (folder: string, worktree: string): Promise<void> {
  await git(folder, ['worktree', 'remove', '--force', worktree], WORKTREE_FILES_TIMEOUT_MS)
}

/**
 * Reads the files `git status --porcelain=v1 -z` writes: a status of two letters, a space and a path per field
 * ended by a NUL, a renamed or copied file followed by a field holding its former path.
 * @param output What git wrote.
 * @returns The files.
 */
export function parseStatus (output: string): WorktreeChange[] {
  const fields = output.split('\0')
  const changes: WorktreeChange[] = []
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]
    if (field.length < 4) {
      continue
    }
    const status = field.slice(0, 2)
    changes.push({ status, path: field.slice(3) })
    if (/[RC]/.test(status)) {
      index++
    }
  }
  return changes
}

/**
 * Reads the worktrees `git worktree list --porcelain -z` writes: one attribute per field ended by a NUL, a
 * worktree ended by an empty field.
 * @param output What git wrote.
 * @returns The worktrees.
 */
export function parseWorktreeList (output: string): GitWorktree[] {
  return output.split('\0\0').flatMap(record => {
    const fields = record.split('\0').filter(field => field !== '')
    const worktree = fields.find(field => field.startsWith('worktree '))
    if (!worktree) {
      return []
    }
    const branch = fields.find(field => field.startsWith('branch '))?.slice('branch '.length) ?? ''
    return [{
      path: worktree.slice('worktree '.length),
      branch: branch.startsWith(BRANCH_PREFIX) ? branch.slice(BRANCH_PREFIX.length) : branch,
      bare: fields.includes('bare'),
      prunable: fields.some(field => field === 'prunable' || field.startsWith('prunable ')),
      locked: fields.some(field => field === 'locked' || field.startsWith('locked '))
    }]
  })
}

/**
 * Names worktrees after their folder, each name a host label of lower-case letters, digits and dashes, unique among
 * them: folders whose names end up the same are told apart by a suffix drawn from their path, longer until no name
 * is taken twice, then by a number once the whole suffix is taken too, the folders handled in order of their path so
 * that the names never depend on the order given.
 * @param folders The folders of the worktrees.
 * @returns The name of each folder.
 */
export function worktreeNames (folders: string[]): Map<string, string> {
  const labels = new Map(folders.map(folder => [folder, hostLabel(path.basename(folder))]))
  const counts = new Map<string, number>()
  for (const label of labels.values()) {
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const names = new Map<string, string>()
  const taken = new Set([...labels.values()].filter(label => counts.get(label) === 1))
  for (const folder of [...labels.keys()].sort()) {
    const label = labels.get(folder)!
    if (counts.get(label) === 1) {
      names.set(folder, label)
      continue
    }
    const hash = createHash('sha1').update(folder).digest('hex')
    let name = label
    for (let length = SUFFIX_LENGTH; length <= hash.length && (name === label || taken.has(name)); length += 2) {
      name = `${label.slice(0, MAX_LABEL_LENGTH - length - 1).replace(/-+$/, '')}-${hash.slice(0, length)}`
    }
    const suffixed = name
    for (let count = 2; taken.has(name); count++) {
      name = `${suffixed.slice(0, MAX_LABEL_LENGTH - String(count).length - 1)}-${count}`
    }
    taken.add(name)
    names.set(folder, name)
  }
  return new Map(folders.map(folder => [folder, names.get(folder)!]))
}

/**
 * Turns a name into a host label: lower-case letters, digits and single dashes, at most 63 characters.
 * @param name The name.
 * @returns The label, `worktree` when nothing of the name is left.
 */
function hostLabel (name: string): string {
  const label = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_LABEL_LENGTH).replace(/-+$/, '')
  return label || 'worktree'
}

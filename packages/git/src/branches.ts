import type { GitBranchInfo, GitTagInfo } from '@appsys-sas/devtool-shared'
import { keptRead } from './ref-cache.js'
import { git, GIT_SCAN_TIMEOUT_MS } from './run.js'
import { BRANCH_PREFIX, unlessAbsent } from './worktrees.js'

const REMOTE_PREFIX = 'refs/remotes/'
/** The names of branches never deleted from the page, local or of a remote, besides the default branch. */
export const PROTECTED_BRANCHES: ReadonlySet<string> = new Set(['main', 'master'])
/** What `for-each-ref` writes for each branch, its fields separated by a NUL byte. */
const BRANCH_FORMAT = ['%(refname)', '%(symref)', '%(upstream:short)', '%(upstream:track,nobracket)', '%(objectname)', '%(contents:subject)', '%(authorname)', '%(authoremail)', '%(committerdate:unix)', '%(worktreepath)'].join('%00')

/** The branches of a repository and the branch they are compared with. */
export interface BranchDetails {
  /** The default branch of the repository, such as `origin/main`, null when it has none. */
  base: string | null
  local: GitBranchInfo[]
  remote: GitBranchInfo[]
  tags: GitTagInfo[]
}

/**
 * Reads how far a branch is from the branch it follows, from what `%(upstream:track,nobracket)` writes.
 * @param track Such as `ahead 1, behind 2`, `gone`, or empty when they are even or it follows none.
 * @param followed Whether the branch follows another.
 * @returns The commits ahead and behind, null without a branch followed or when it is gone, and whether it is gone.
 */
function parseTrack (track: string, followed: boolean): { ahead: number | null, behind: number | null, upstreamGone: boolean } {
  if (!followed || track === 'gone') {
    return { ahead: null, behind: null, upstreamGone: followed }
  }
  return {
    ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
    upstreamGone: false
  }
}

/**
 * Tells whether a branch is one the page never deletes: `main`, `master`, the default branch, or a branch its forge
 * protects.
 * @param name The name of the branch, without its remote.
 * @param base The default branch of the repository, such as `origin/main` or `main`, null when it has none.
 * @param forge The branches the forge protects: names, or patterns where `*` stands for any characters.
 * @returns True when it is protected.
 */
export function isProtectedBranch (name: string, base: string | null, forge: readonly string[] = []): boolean {
  return PROTECTED_BRANCHES.has(name)
    || (base !== null && base.replace(/^origin\//, '') === name)
    || forge.some(pattern => new RegExp(`^${pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(name))
}

/**
 * Gives the default branch of a repository, as `listBranchDetails` finds it.
 * @param folder A folder of the repository.
 * @returns The branch, such as `origin/main`, null when none is found.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readDefaultBranch (folder: string): Promise<string | null> {
  return shortBranchName(await readDefaultBranchRef(folder))
}

/**
 * Gives the full name of the default branch of a repository, as `listBranchDetails` finds it.
 * @param folder A folder of the repository.
 * @returns The reference, such as `refs/remotes/origin/main`, null when none is found.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readDefaultBranchRef (folder: string): Promise<string | null> {
  const local = (await git(folder, ['for-each-ref', '--format=%(refname:lstrip=2)', BRANCH_PREFIX])).split('\n').filter(Boolean)
  return defaultBranchRef(folder, local)
}

/**
 * Finds the default branch of a repository: the one `origin/HEAD` names, else a local `main` or `master`.
 * @param folder A folder of the repository.
 * @param local The local branches.
 * @returns The full name of the branch, null when none is found.
 */
async function defaultBranchRef (folder: string, local: readonly string[]): Promise<string | null> {
  const remote = (await unlessAbsent(git(folder, ['symbolic-ref', '-q', `${REMOTE_PREFIX}origin/HEAD`]))).trim()
  if (remote) {
    return remote
  }
  const name = ['main', 'master'].find(branch => local.includes(branch))
  return name ? `${BRANCH_PREFIX}${name}` : null
}

/**
 * Gives the name of a branch as the page shows it, such as `main` or `origin/main`.
 * @param ref The full name of the branch, null for none.
 * @returns The name, null for none.
 */
function shortBranchName (ref: string | null): string | null {
  if (ref === null) {
    return null
  }
  return [BRANCH_PREFIX, REMOTE_PREFIX].reduce((name, prefix) => (name.startsWith(prefix) ? name.slice(prefix.length) : name), ref)
}

/**
 * Lists the branches of a repository, local and of its remotes as last fetched, the references naming the default
 * branch of a remote left out: for each, the branch it follows and how far, its last commit, whether the default
 * branch holds it, whether it is protected and the checkout it is checked out in; and its tags.
 * @param folder A folder of the repository.
 * @param forge The branches the forge protects: names, or patterns where `*` stands for any characters.
 * @returns The branches, sorted by name, and the default branch, kept until a reference, a HEAD or the configuration
 *   of the repository changes.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function listBranchDetails (folder: string, forge: readonly string[] = []): Promise<BranchDetails> {
  return keptRead(folder, JSON.stringify(['branches', forge]), async () => listBranchDetailsNow(folder, forge))
}

/**
 * Lists the branches of a repository from git, as {@link listBranchDetails} gives them.
 * @param folder A folder of the repository.
 * @param forge The branches the forge protects: names, or patterns where `*` stands for any characters.
 * @returns The branches, sorted by name, and the default branch.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
async function listBranchDetailsNow (folder: string, forge: readonly string[]): Promise<BranchDetails> {
  const remotes = (await git(folder, ['remote'])).split('\n').filter(Boolean).sort((a, b) => b.length - a.length)
  const lines = (await git(folder, ['for-each-ref', `--format=${BRANCH_FORMAT}`, BRANCH_PREFIX, REMOTE_PREFIX])).split('\n').filter(Boolean)
  const local: GitBranchInfo[] = []
  const remote: GitBranchInfo[] = []
  for (const line of lines) {
    const [ref, symref, upstream, track, hash, subject, author, email, date, worktree] = line.split('\0')
    if (symref) {
      continue
    }
    const isLocal = ref.startsWith(BRANCH_PREFIX)
    const name = ref.slice(isLocal ? BRANCH_PREFIX.length : REMOTE_PREFIX.length)
    const branch: GitBranchInfo = {
      name,
      remote: isLocal ? null : remotes.find(candidate => name.startsWith(`${candidate}/`)) ?? null,
      upstream: upstream || null,
      ...parseTrack(track, upstream !== ''),
      lastCommit: { hash, subject, author, email: email.replace(/^<|>$/g, ''), date: Number(date) * 1000 },
      merged: false,
      protected: false,
      checkout: worktree || null
    }
    ;(isLocal ? local : remote).push(branch)
  }
  const baseRef = await defaultBranchRef(folder, local.map(branch => branch.name))
  const base = shortBranchName(baseRef)
  for (const branch of [...local, ...remote]) {
    branch.protected = isProtectedBranch(branch.remote === null ? branch.name : branch.name.slice(branch.remote.length + 1), base, forge)
  }
  if (baseRef) {
    const merged = new Set((await git(folder, ['for-each-ref', '--format=%(refname)', '--merged', baseRef, BRANCH_PREFIX, REMOTE_PREFIX], { timeout: GIT_SCAN_TIMEOUT_MS })).split('\n'))
    for (const branch of [...local, ...remote]) {
      branch.merged = merged.has(`${branch.remote === null ? BRANCH_PREFIX : REMOTE_PREFIX}${branch.name}`)
    }
  }
  return { base, local, remote, tags: await listTags(folder) }
}

/**
 * Lists the tags of a repository, the newest commit first, with the commit each names and the message of an annotated
 * one.
 * @param folder A folder of the repository.
 * @returns The tags.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function listTags (folder: string): Promise<GitTagInfo[]> {
  const format = '%(refname:lstrip=2)%00%(objecttype)%00%(*objectname)%00%(objectname)%00%(contents:subject)%00%(*committerdate:unix)%00%(committerdate:unix)'
  const output = await git(folder, ['for-each-ref', '--sort=-creatordate', `--format=${format}`, 'refs/tags/'])
  return output.split('\n').filter(Boolean).map(line => {
    const [name, type, peeled, object, subject, peeledDate, date] = line.split('\0')
    const annotated = type === 'tag'
    return { name, commit: annotated ? peeled : object, message: annotated ? subject : null, date: Number(annotated ? peeledDate : date) * 1000 }
  })
}

/**
 * Counts the commits local branches deleted together hold that no other branch, branch of a remote or tag holds,
 * which deleting them would lose, a stash or a detached HEAD holding them counting for nothing: those of each branch,
 * and those of all of them, each counted once.
 * @param folder A folder of the repository.
 * @param branches The local branches.
 * @returns How many for each branch, in order, and for all of them.
 * @throws When the repository has no such local branch, or git cannot be run or does not answer in time.
 */
export async function countCommitsOnlyOn (folder: string, branches: readonly string[]): Promise<{ each: number[], total: number }> {
  const refs = branches.map(branch => `${BRANCH_PREFIX}${branch}`)
  const others = ['--not', ...branches.map(branch => `--exclude=${branch}`), '--branches', '--remotes', '--tags']
  const count = async (tips: string[]): Promise<number> => Number((await git(folder, ['rev-list', '--count', ...tips, ...others])).trim())
  const each = await Promise.all(refs.map(async ref => count([ref])))
  return { each, total: refs.length ? await count(refs) : 0 }
}

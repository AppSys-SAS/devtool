import type { GitFileChange, GitStashEntry } from '@appsys-sas/devtool-shared'
import { emptyTree, listCommitFiles, readCommitDiff } from './history.js'
import type { ChangeDiff } from './media.js'
import { git, isGitRefusal } from './run.js'

/** What `git stash list` writes for each stash, its fields separated by a NUL byte. */
const STASH_FORMAT = '--format=%gd%x00%H%x00%gs%x00%ct%x00%P'

/**
 * Lists the stashes of a repository, shared by its worktrees, the last one first.
 * @param folder A folder of the repository.
 * @returns The stashes.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function listStashes (folder: string): Promise<GitStashEntry[]> {
  const lines = (await git(folder, ['stash', 'list', '--no-show-signature', '--no-color', STASH_FORMAT])).split('\n').filter(Boolean)
  return lines.map(line => {
    const [ref, hash, subject, date, parents] = line.split('\0')
    return {
      index: Number(/^stash@\{(\d+)\}$/.exec(ref)?.[1] ?? -1),
      hash,
      subject,
      date: Number(date) * 1000,
      untracked: parents.split(' ').filter(Boolean).length > 2
    }
  })
}

/**
 * Tells whether a stash of a repository is still the one given: `stash@{index}` names that commit.
 * @param folder A folder of the repository.
 * @param index The place of the stash, 0 for the last one.
 * @param hash The whole hash the stash was seen with.
 * @returns True when it is.
 * @throws When git cannot be run or does not answer in time.
 */
export async function isStash (folder: string, index: number, hash: string): Promise<boolean> {
  if (!Number.isInteger(index) || index < 0 || !/^[0-9a-f]{40,64}$/.test(hash)) {
    return false
  }
  const found = await git(folder, ['rev-parse', '-q', '--verify', `stash@{${index}}`]).catch((error: unknown) => {
    if (isGitRefusal(error)) {
      return ''
    }
    throw error
  })
  return found.trim() === hash
}

/**
 * Finds what a stash holds: the commit it was made on, and the commit of its untracked files when it has one.
 * @param folder A folder of the repository.
 * @param hash The whole hash of the stash.
 * @returns The commit it was made on and the commit of its untracked files, null when it holds none.
 * @throws When the hash is not a stash, or git cannot be run or does not answer in time.
 */
async function stashParents (folder: string, hash: string): Promise<{ base: string, untracked: string | null }> {
  const [, base, , untracked] = (await git(folder, ['rev-list', '--parents', '-n', '1', hash])).trim().split(' ')
  if (!base) {
    throw new Error(`${hash} is not a stash`)
  }
  return { base, untracked: untracked ?? null }
}

/**
 * Lists the files a stash holds: the tracked files changed since the commit it was made on, then its untracked
 * files, as added.
 * @param folder A folder of the repository.
 * @param hash The whole hash of the stash.
 * @returns The files.
 * @throws When the hash is not a stash, or git cannot be run, refuses or does not answer in time.
 */
export async function listStashFiles (folder: string, hash: string): Promise<GitFileChange[]> {
  const { base, untracked } = await stashParents(folder, hash)
  const tracked = await listCommitFiles(folder, base, hash)
  return untracked ? [...tracked, ...(await listCommitFiles(folder, await emptyTree(folder), untracked))] : tracked
}

/**
 * Reads the diff of a file of a stash: a tracked file against the commit the stash was made on, an untracked file
 * against nothing.
 * @param folder A folder of the repository.
 * @param hash The whole hash of the stash.
 * @param file The path of the file, as {@link listStashFiles} lists it.
 * @returns The diff.
 * @throws When the stash holds no such file, or git cannot be run, refuses or does not answer in time.
 */
export async function readStashDiff (folder: string, hash: string, file: string): Promise<ChangeDiff> {
  const { base, untracked } = await stashParents(folder, hash)
  const tracked = (await listCommitFiles(folder, base, hash)).find(change => change.path === file)
  if (tracked) {
    return readCommitDiff(folder, base, hash, tracked)
  }
  const empty = await emptyTree(folder)
  const added = untracked ? (await listCommitFiles(folder, empty, untracked)).find(change => change.path === file) : undefined
  if (!untracked || !added) {
    throw new Error(`the stash holds no file ${file}`)
  }
  return readCommitDiff(folder, empty, untracked, added)
}

/**
 * Gives the commit a file of a stash is read from: the stash for a tracked file, the commit of its untracked files
 * for an untracked one.
 * @param folder A folder of the repository.
 * @param hash The whole hash of the stash.
 * @param file The path of the file.
 * @returns The commit, null when the stash holds no such file.
 * @throws When the hash is not a stash, or git cannot be run, refuses or does not answer in time.
 */
export async function stashSourceOf (folder: string, hash: string, file: string): Promise<string | null> {
  const { base, untracked } = await stashParents(folder, hash)
  if ((await listCommitFiles(folder, base, hash)).some(change => change.path === file && change.status !== 'D')) {
    return hash
  }
  if (untracked && (await listCommitFiles(folder, await emptyTree(folder), untracked)).some(change => change.path === file)) {
    return untracked
  }
  return null
}

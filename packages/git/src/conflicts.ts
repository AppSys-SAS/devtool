import { existsSync } from 'node:fs'
import path from 'node:path'
import type { GitDiffSide, GitOperation } from '@appsys-sas/devtool-shared'
import { git } from './run.js'
import { BINARY_PROBE_BYTES, type ChangeSide, readRevisionSide, readWorkingSide } from './status.js'

/** The file or folder of the folder git keeps a checkout in that tells each operation runs, in the order checked. */
const OPERATION_MARKS: [GitOperation, string][] = [
  ['rebase', 'rebase-merge'],
  ['rebase', 'rebase-apply'],
  ['merge', 'MERGE_HEAD'],
  ['cherry-pick', 'CHERRY_PICK_HEAD'],
  ['revert', 'REVERT_HEAD']
]

/** The versions of a conflicted file. */
export interface ConflictSides {
  base: GitDiffSide
  ours: GitDiffSide
  theirs: GitDiffSide
  current: GitDiffSide
}

/**
 * Tells which operation git stopped in a checkout, as the files it keeps in the folder of the checkout tell, a series
 * of patches applied by `git am` being none of them.
 * @param folder The folder of the checkout.
 * @returns The operation, null when none runs.
 * @throws When git cannot be run or does not answer in time.
 */
export async function readOperation (folder: string): Promise<GitOperation | null> {
  const marks = [...OPERATION_MARKS.map(([, mark]) => mark), 'rebase-apply/applying']
  const paths = (await git(folder, ['rev-parse', '--path-format=absolute', ...marks.flatMap(mark => ['--git-path', mark])])).split('\n')
  if (paths[marks.length - 1] && existsSync(paths[marks.length - 1])) {
    return null
  }
  return OPERATION_MARKS.find((_, index) => paths[index] && existsSync(paths[index]))?.[0] ?? null
}

/**
 * Gives a version of a file as the page shows it: its text, or why it is not given.
 * @param side The version as git holds it.
 * @returns The version.
 */
function sideOf (side: ChangeSide): GitDiffSide {
  if (side.kind === 'bytes') {
    return side.bytes.subarray(0, BINARY_PROBE_BYTES).includes(0) ? { kind: 'binary', size: side.bytes.length } : { kind: 'text', text: side.bytes.toString('utf8') }
  }
  return side.kind === 'tooLarge' ? side : { kind: 'absent' }
}

/**
 * Reads the versions of a conflicted file of a checkout: the common ancestor, the side checked out and the side
 * brought, as the index holds them, and the file on disk with the markers git wrote, never following a link.
 * @param folder The folder of the checkout.
 * @param file The path of the file, from the root of the checkout.
 * @returns The versions, absent where the index or the disk holds none.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function readConflict (folder: string, file: string): Promise<ConflictSides> {
  const [base, ours, theirs, current] = await Promise.all([
    readRevisionSide(folder, `:1:${file}`),
    readRevisionSide(folder, `:2:${file}`),
    readRevisionSide(folder, `:3:${file}`),
    readWorkingSide(path.join(folder, file))
  ])
  return { base: sideOf(base), ours: sideOf(ours), theirs: sideOf(theirs), current: sideOf(current) }
}

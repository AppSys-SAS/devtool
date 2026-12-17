import { git, gitBytes } from './run.js'
import { unlessAbsent } from './worktrees.js'

/** Reads objects without asking a file system monitor about the working tree, which a read of objects never needs. */
const NO_MONITOR = ['-c', 'core.fsmonitor=false']

/** What a revision such as `HEAD:<path>` or `:0:<path>` names: nothing, something other than a file, or a file. */
export type RevisionObject
  = | { kind: 'absent' }
    | { kind: 'other' }
    | { kind: 'blob', object: string, size: number }

/**
 * Reads what a line of `git cat-file --batch-check` tells of a revision.
 * @param revision The revision asked for.
 * @param line Its line.
 * @returns What it names: absent when git does not know the name, other for a tree or a submodule.
 */
function objectOf (revision: string, line: string): RevisionObject {
  if (line === `${revision} missing` || line === `${revision} ambiguous` || !line) {
    return { kind: 'absent' }
  }
  const [object, type, size] = line.split(' ')
  return type === 'blob' ? { kind: 'blob', object, size: Number(size) } : { kind: 'other' }
}

/**
 * Finds what revisions name without reading them, in one run of git for all of them; a revision holding a line break
 * or a carriage return, which `cat-file` cannot take on a line, is found on its own.
 * @param folder A folder of the repository.
 * @param revisions The revisions.
 * @returns What each names, in the same order.
 * @throws When git cannot be run, refuses otherwise or does not answer in time.
 */
export async function findRevisions (folder: string, revisions: readonly string[]): Promise<RevisionObject[]> {
  if (!revisions.length) {
    return []
  }
  if (revisions.some(revision => /[\n\r]/.test(revision))) {
    return Promise.all(revisions.map(async (revision): Promise<RevisionObject> => {
      const object = (await unlessAbsent(git(folder, [...NO_MONITOR, 'rev-parse', '-q', '--verify', revision]))).trim()
      if (!object) {
        return { kind: 'absent' }
      }
      const line = (await git(folder, [...NO_MONITOR, 'cat-file', '--batch-check'], { input: `${object}\n` })).trim()
      return line.endsWith(' missing') ? { kind: 'other' } : objectOf(object, line)
    }))
  }
  const lines = (await git(folder, [...NO_MONITOR, 'cat-file', '--batch-check'], { input: revisions.map(revision => `${revision}\n`).join('') })).split('\n')
  return revisions.map((revision, index) => objectOf(revision, lines[index] ?? ''))
}

/**
 * Tells which revisions, each a file such as `HEAD:<path>` or `:0:<path>`, name a symbolic link rather than a file.
 * @param folder The root of the checkout, where the paths of the index start.
 * @param revisions The revisions, each naming a file.
 * @returns Whether each is a link, in the same order.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function findLinks (folder: string, revisions: readonly string[]): Promise<boolean[]> {
  return Promise.all(revisions.map(async revision => {
    const stage = /^:([0-3]):/.exec(revision)
    if (stage) {
      const entries = await git(folder, [...NO_MONITOR, '--literal-pathspecs', 'ls-files', '--stage', '-z', '--', revision.slice(stage[0].length)])
      return entries.split('\0').some(entry => entry.startsWith('120000 ') && entry.includes(` ${stage[1]}\t`))
    }
    const split = revision.indexOf(':')
    const entry = await git(folder, [...NO_MONITOR, '--literal-pathspecs', 'ls-tree', '-z', '--full-tree', revision.slice(0, split), '--', revision.slice(split + 1)])
    return entry.startsWith('120000 ')
  }))
}

/**
 * Reads files of the repository by their object, in one run of git for all of them.
 * @param folder A folder of the repository.
 * @param objects The objects, each a file.
 * @returns The bytes of each object read.
 * @throws When git cannot be run, refuses otherwise, does not answer in time, or answers in a form not expected.
 */
export async function readBlobs (folder: string, objects: readonly string[]): Promise<Map<string, Buffer>> {
  const read = new Map<string, Buffer>()
  const asked = [...new Set(objects)]
  if (!asked.length) {
    return read
  }
  const output = await gitBytes(folder, [...NO_MONITOR, 'cat-file', '--batch'], { input: asked.map(object => `${object}\n`).join('') })
  let position = 0
  for (const object of asked) {
    const end = output.indexOf(0x0a, position)
    const [found, type, size] = output.subarray(position, end).toString('utf8').split(' ')
    if (end === -1 || found !== object || type !== 'blob') {
      throw new Error(`git cat-file gave no file for ${object}`)
    }
    read.set(object, output.subarray(end + 1, end + 1 + Number(size)))
    position = end + 1 + Number(size) + 1
  }
  return read
}

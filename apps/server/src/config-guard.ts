import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ConfigFileState } from '@appsys-sas/devtool-config'
import type { McpFileChange } from '@appsys-sas/devtool-mcp'
import type { FilePayload } from '@appsys-sas/devtool-shared'
import { logger } from '@appsys-sas/devtool-shared'
import { asidePathOf, type CreatedFile, type FileSpace } from './file-spaces.js'

/**
 * A change of files made, or refused: undone for changing the files the configuration is read from (`config`), or
 * not made while a file of the configuration cannot be read or does not parse (`unreadable`).
 */
export type GuardedChange<T> = { refused: false, result: T } | { refused: true, reason: 'config' | 'unreadable' }

/** A change of files made, with how to keep it or undo it. */
export interface AppliedChange<T> {
  result: T
  /**
   * Keeps the change, removing what it moved aside.
   */
  keep: () => Promise<void>
  /**
   * Undoes the change, leaving alone what someone else changed since.
   * @returns The paths left as they are and why, empty once all is undone.
   */
  undo: () => Promise<string[]>
}

/** A change of the configuration the guard could not fully undo. */
export class UndoError extends Error {
  /**
   * @param problems The paths left as they are and why.
   */
  constructor (readonly problems: string[]) {
    super(`the change could not be undone: ${problems.join('; ')}`)
  }
}

/**
 * Tells whether two lists of the files a configuration is read from hold the same files, in the same order, with the
 * same contents or errors.
 * @param left The first list.
 * @param right The second list.
 * @returns True when they are the same.
 */
export function sameConfigFiles (left: ConfigFileState[], right: ConfigFileState[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

/**
 * Keeps a change that left nothing aside.
 * @returns Once kept.
 */
export async function keepNothing (): Promise<void> {
  return Promise.resolve()
}

/**
 * Tells whether a path exists, a broken symbolic link included.
 * @param filePath The path.
 * @returns True when something lies there.
 */
async function exists (filePath: string): Promise<boolean> {
  return fs.lstat(filePath).then(() => true, () => false)
}

/**
 * Gives the SHA-256 of a content, a text being taken as the UTF-8 bytes a file written from it holds.
 * @param content The content.
 * @returns Its hash.
 */
export function digestOf (content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex')
}

/**
 * Gives the SHA-256 of a file.
 * @param filePath The path of the file.
 * @returns Its hash, null when it is no readable file.
 */
async function hashOf (filePath: string): Promise<string | null> {
  return fs.readFile(filePath).then(digestOf, () => null)
}

/**
 * Lists the folders holding a path that do not exist yet.
 * @param target The absolute path.
 * @returns The missing folders, the deepest first.
 */
async function missingFolders (target: string): Promise<string[]> {
  const folders: string[] = []
  let current = path.dirname(target)
  while (path.dirname(current) !== current && !(await exists(current))) {
    folders.push(current)
    current = path.dirname(current)
  }
  return folders
}

/**
 * Removes folders a change created, each only when empty, the deepest first; one holding something else is kept.
 * @param folders The folders.
 * @returns The folders that could not be checked or removed, and why.
 */
async function removeEmptyFolders (folders: string[]): Promise<string[]> {
  const problems: string[] = []
  for (const folder of [...folders].sort((left, right) => right.length - left.length)) {
    await fs.rmdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') {
        problems.push(`${folder}: ${error.code ?? 'not removed'}`)
      }
    })
  }
  return problems
}

/**
 * Puts a file or folder at a path unless something lies there, never replacing it: a file by a hard link then
 * the removal of its old name, a folder by a rename, which never replaces a folder holding something.
 * @param from The path of the file or folder.
 * @param to The path to put it at.
 * @returns Whether it was put there, false when something lies there or it could not be moved, left where it was.
 */
async function placeWithoutReplacing (from: string, to: string): Promise<boolean> {
  try {
    if ((await fs.lstat(from)).isDirectory()) {
      await fs.rename(from, to)
      return true
    }
    await fs.link(from, to)
  } catch (error) {
    logger.warn('Files', to, `Not put back: ${(error as NodeJS.ErrnoException).code ?? String(error)}`)
    return false
  }
  await fs.unlink(from).catch((error: NodeJS.ErrnoException) => {
    logger.warn('Files', from, `Old name not removed: ${error.code ?? String(error)}`)
  })
  return true
}

/** A file or folder moved aside, or why it was left where it was. */
type TakenAside = { aside: string, problem: null } | { aside: null, problem: string }

/**
 * Moves a file or folder aside to a hidden path next to it when it still holds what a change made, so that what
 * anyone writes at its path afterwards is never touched; one holding something else is put back.
 * @param filePath The path of the file or folder.
 * @param hash The hash of what the change wrote in the file, null for a folder.
 * @returns Where it was moved, or why it was left where it was.
 */
async function takeAside (filePath: string, hash: string | null): Promise<TakenAside> {
  const aside = asidePathOf(filePath)
  try {
    await fs.rename(filePath, aside)
  } catch {
    return { aside: null, problem: `${filePath}: changed since, left as it is` }
  }
  if (hash === null || await hashOf(aside) === hash) {
    return { aside, problem: null }
  }
  return { aside: null, problem: (await placeWithoutReplacing(aside, filePath)) ? `${filePath}: changed since, left as it is` : `${filePath}: changed since, kept at ${aside}` }
}

/**
 * Removes a file moved aside when it still holds what a change wrote, keeping it when someone wrote in it since,
 * such as through a descriptor opened before it was moved.
 * @param aside The path it was moved to.
 * @param hash The hash of what the change wrote.
 * @param filePath The path it was moved from.
 * @returns Why it was kept, empty once removed.
 */
async function discardUnchanged (aside: string, hash: string, filePath: string): Promise<string[]> {
  if (await hashOf(aside) !== hash) {
    return [`${filePath}: written to meanwhile, what it holds is kept at ${aside}`]
  }
  return fs.unlink(aside).then(() => [], (error: NodeJS.ErrnoException) => [`${aside}: ${error.code ?? 'not removed'}`])
}

/**
 * Removes the files a change created, each only when it still holds what the change wrote.
 * @param files The files and the hashes of what the change wrote.
 * @returns The files left as they are, and why.
 */
export async function removeCreatedFiles (files: { path: string, hash: string }[]): Promise<string[]> {
  const problems: string[] = []
  for (const file of files) {
    const taken = await takeAside(file.path, file.hash)
    problems.push(...(taken.problem !== null ? [taken.problem] : await discardUnchanged(taken.aside, file.hash, file.path)))
  }
  return problems
}

/**
 * Writes a file of a space, keeping the content it had, or its absence, to undo the write while the file still holds
 * the content written: the previous content is put back as a new file, the file written being moved aside and then
 * removed unless written to since.
 * @param space The space.
 * @param filePath The path of the file in the space.
 * @param content Its new content.
 * @param baseUpdatedAt The last change of the file the content was edited from.
 * @returns The file as it now stands, and how to keep or undo the write.
 */
async function applyWrite (space: FileSpace, filePath: string, content: string, baseUpdatedAt: string | null): Promise<AppliedChange<FilePayload>> {
  const target = await space.absolutePathOf(filePath, 'file')
  const existed = await exists(target)
  const mode = (await fs.stat(target).catch(() => null))?.mode ?? 0o600
  const previous = await fs.readFile(target).catch(() => null)
  const created = await missingFolders(target)
  const file = await space.write(filePath, content, baseUpdatedAt)
  const written = digestOf(content)
  return {
    result: file,
    keep: keepNothing,
    undo: async () => {
      if (!file.saved) {
        return []
      }
      if (!previous) {
        return existed ? [`${target}: its previous content could not be read, left as it is`] : [...(await removeCreatedFiles([{ path: target, hash: written }])), ...(await removeEmptyFolders(created))]
      }
      const taken = await takeAside(target, written)
      if (taken.problem !== null) {
        return [taken.problem]
      }
      const restored = asidePathOf(target)
      try {
        await fs.writeFile(restored, previous, { flag: 'wx', mode: 0o600 })
        await fs.chmod(restored, mode & 0o7777)
      } catch (error) {
        const partial = await fs.rm(restored, { force: true }).then(() => '', () => `, a partial copy left at ${restored}`)
        return [`${target}: ${(error as NodeJS.ErrnoException).code ?? 'not restored'}, what was written is kept at ${taken.aside}${partial}`]
      }
      const placed = await placeWithoutReplacing(restored, target)
      return [
        ...(placed ? [] : [`${target}: changed since, left as it is, its previous content kept at ${restored}`]),
        ...(await discardUnchanged(taken.aside, written, target))
      ]
    }
  }
}

/**
 * Creates a file or a folder in a space, noting what the creation made to undo it: the files it wrote, removed while
 * they hold what it wrote, and the folders it made, removed while empty.
 * @param space The space.
 * @param filePath The path of the file or folder in the space.
 * @param kind Whether a file or a folder is created.
 * @returns How to keep or undo the creation.
 */
async function applyCreate (space: FileSpace, filePath: string, kind: 'file' | 'directory'): Promise<AppliedChange<null>> {
  const target = await space.absolutePathOf(filePath, kind)
  const folders = [...(kind === 'directory' && !(await exists(target)) ? [target] : []), ...(await missingFolders(target))]
  let written: CreatedFile[]
  try {
    written = await space.create(filePath, kind)
  } catch (error) {
    await removeEmptyFolders(folders)
    throw error
  }
  const files = written.map(file => ({ path: file.path, hash: digestOf(file.content) }))
  return {
    result: null,
    keep: keepNothing,
    undo: async () => [...(await removeCreatedFiles(files)), ...(await removeEmptyFolders(folders))]
  }
}

/**
 * Renames a file or a folder of a space, undone by the reverse rename while a file renamed still holds what it held.
 * @param space The space.
 * @param from The path of the file or folder in the space.
 * @param to Its new path.
 * @returns How to keep or undo the rename.
 */
async function applyRename (space: FileSpace, from: string, to: string): Promise<AppliedChange<null>> {
  const source = await space.absolutePathOf(from)
  const stat = await fs.lstat(source).catch(() => null)
  const target = await space.absolutePathOf(to, stat?.isDirectory() ? 'directory' : 'file')
  const created = await missingFolders(target)
  const moved = stat?.isFile() ? await hashOf(source) : null
  try {
    await space.rename(from, to)
  } catch (error) {
    await removeEmptyFolders(created)
    throw error
  }
  return {
    result: null,
    keep: keepNothing,
    undo: async () => {
      if (await exists(source)) {
        return [`${source}: something new lies there, ${target} left as it is`]
      }
      const taken = await takeAside(target, moved)
      if (taken.problem !== null) {
        return [taken.problem]
      }
      if (await placeWithoutReplacing(taken.aside, source)) {
        return removeEmptyFolders(created)
      }
      return [(await placeWithoutReplacing(taken.aside, target)) ? `${source}: something new lies there, ${target} left as it is` : `${source}: something new lies there, ${target} kept at ${taken.aside}`]
    }
  }
}

/**
 * Removes a file or a folder of a space by moving it aside in its own folder, removed once the removal is kept or
 * moved back to undo it.
 * @param space The space.
 * @param filePath The path of the file or folder in the space.
 * @returns How to keep or undo the removal.
 */
async function applyRemove (space: FileSpace, filePath: string): Promise<AppliedChange<null>> {
  const { path: target, aside } = await space.moveAside(filePath)
  return {
    result: null,
    keep: async () => {
      await fs.rm(aside, { recursive: true, force: true }).catch((error: unknown) => {
        logger.warn('Files', aside, `Removed item not deleted: ${error instanceof Error ? error.message : String(error)}`)
      })
    },
    undo: async () => (await placeWithoutReplacing(aside, target)) ? [] : [`${target}: something new lies there or it could not be put back, the removed item is kept at ${aside}`]
  }
}

/**
 * Makes a change of files an agent asks for in a space, noting how to keep or undo it.
 * @param space The space.
 * @param change The change.
 * @returns The file written for a write, and how to keep or undo the change.
 */
export async function applyAgentChange (space: FileSpace, change: McpFileChange): Promise<AppliedChange<FilePayload | null>> {
  if (change.action === 'write') {
    return applyWrite(space, change.path, change.content, change.baseUpdatedAt)
  }
  if (change.action === 'create') {
    return applyCreate(space, change.path, change.kind)
  }
  return change.action === 'rename' ? applyRename(space, change.path, change.to) : applyRemove(space, change.path)
}

/**
 * Makes a change of files unless it changes the files the configuration is read from, listed before and after the
 * change: a change of their list, of a content or of an error, or a failed listing after the change, undoes it and
 * refuses it. No change is made while a file of the configuration, besides a missing one, cannot be read or does not
 * parse, as the files its includes would read once fixed are unknown.
 * @param snapshot Lists the files the configuration is read from.
 * @param apply Makes the change.
 * @returns What the change gave, or its refusal, once undone for a change of the configuration.
 * @throws {UndoError} When the change cannot be fully undone.
 * @throws {Error} When the change fails before changing anything.
 */
export async function changeUnlessConfigChanges<T> (snapshot: () => Promise<ConfigFileState[]>, apply: () => Promise<AppliedChange<T>>): Promise<GuardedChange<T>> {
  const before = await snapshot()
  if (before.some(state => state.error !== null && state.error !== 'ENOENT')) {
    return { refused: true, reason: 'unreadable' }
  }
  const applied = await apply()
  const after = await snapshot().catch(() => null)
  if (after && sameConfigFiles(before, after)) {
    await applied.keep()
    return { refused: false, result: applied.result }
  }
  const problems = await applied.undo()
  if (problems.length) {
    throw new UndoError(problems)
  }
  return { refused: true, reason: 'config' }
}

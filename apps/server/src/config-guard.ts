import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ConfigFileState } from '@appsys-sas/devtool-config'
import type { McpFileChange } from '@appsys-sas/devtool-mcp'
import type { FilePayload } from '@appsys-sas/devtool-shared'
import { logger } from '@appsys-sas/devtool-shared'
import type { CreatedFile, FileSpace } from './file-spaces.js'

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
async function keepNothing (): Promise<void> {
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
function digestOf (content: Buffer | string): string {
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
 * Removes the files a change created, each only when it still holds what the change wrote.
 * @param files The files and the hashes of what the change wrote.
 * @returns The files left as they are, and why.
 */
async function removeCreatedFiles (files: { path: string, hash: string | null }[]): Promise<string[]> {
  const problems: string[] = []
  for (const file of files) {
    if (await hashOf(file.path) !== file.hash) {
      problems.push(`${file.path}: changed since, left as it is`)
      continue
    }
    await fs.unlink(file.path).catch((error: NodeJS.ErrnoException) => {
      problems.push(`${file.path}: ${error.code ?? 'not removed'}`)
    })
  }
  return problems
}

/**
 * Writes a file of a space, keeping the content it had, or its absence, to undo the write while the file still holds
 * the content written.
 * @param space The space.
 * @param filePath The path of the file in the space.
 * @param content Its new content.
 * @param baseUpdatedAt The last change of the file the content was edited from.
 * @returns The file as it now stands, and how to keep or undo the write.
 */
async function applyWrite (space: FileSpace, filePath: string, content: string, baseUpdatedAt: string | null): Promise<AppliedChange<FilePayload>> {
  const target = await space.absolutePathOf(filePath)
  const existed = await exists(target)
  const previous = await fs.readFile(target).catch(() => null)
  const created = await missingFolders(target)
  const file = await space.write(filePath, content, baseUpdatedAt)
  const written = file.saved ? digestOf(content) : null
  return {
    result: file,
    keep: keepNothing,
    undo: async () => {
      if (!file.saved) {
        return []
      }
      if (await hashOf(target) !== written) {
        return [`${target}: changed since, left as it is`]
      }
      if (previous) {
        return fs.writeFile(target, previous).then(() => [], (error: NodeJS.ErrnoException) => [`${target}: ${error.code ?? 'not restored'}`])
      }
      if (existed) {
        return [`${target}: its previous content could not be read, left as it is`]
      }
      return [...(await removeCreatedFiles([{ path: target, hash: written }])), ...(await removeEmptyFolders(created))]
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
  const target = await space.absolutePathOf(filePath)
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
  const target = await space.absolutePathOf(to)
  const created = await missingFolders(target)
  const moved = (await fs.lstat(source).catch(() => null))?.isFile() ? await hashOf(source) : null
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
      if (!(await exists(target)) || (moved !== null && await hashOf(target) !== moved)) {
        return [`${target}: changed since, left as it is`]
      }
      try {
        await fs.rename(target, source)
      } catch (error) {
        return [`${target}: ${(error as NodeJS.ErrnoException).code ?? 'not moved back'}`]
      }
      return removeEmptyFolders(created)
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
    undo: async () => {
      if (await exists(target)) {
        logger.warn('Files', aside, `Removed item kept aside, ${target} being taken again`)
        return [`${target}: something new lies there, the removed item is kept at ${aside}`]
      }
      return fs.rename(aside, target).then(() => [], (error: NodeJS.ErrnoException) => [`${aside}: ${error.code ?? 'not moved back'}`])
    }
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

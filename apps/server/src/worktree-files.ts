import fs from 'node:fs/promises'
import path from 'node:path'
import { GIT_FOLDER } from '@appsys-sas/devtool-shared/file-filter'
import { digestOf } from './config-guard.js'
import { asidePathOf } from './file-spaces.js'

/** Folders never searched for local files: dependencies and the data of git. */
const SKIPPED_FOLDERS = new Set(['node_modules', GIT_FOLDER])

/** The local files of a worktree, as copied from the working tree of the sections themselves. */
export interface WorktreeFileReport {
  /** Files missing from the worktree, relative to its root. */
  missing: string[]
  /** Files the worktree already holds, never written over. */
  present: string[]
  /** Files copied. */
  copied: string[]
  /** Files that could not be copied, with the reason. */
  failed: { path: string, error: string }[]
}

/** Where local files come from and go to. */
export interface WorktreeFilesPlace {
  /** The working tree the files are copied from. */
  source: string
  /** The worktree receiving them. */
  worktree: string
  /** Patterns of the files, relative to the root of the repository. */
  patterns: string[]
  /** The worktrees of the repository inside the working tree, never searched. */
  skipped: string[]
}

/**
 * Tells whether a path is inside a folder, or is the folder.
 * @param folder The folder.
 * @param candidate The path.
 * @returns True when it is.
 */
function isInside (folder: string, candidate: string): boolean {
  const relative = path.relative(folder, candidate)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/**
 * Finds the nearest folder of a path that exists, the path itself when it does.
 * @param folder The path.
 * @returns The folder.
 */
async function nearestExisting (folder: string): Promise<string> {
  let current = folder
  while (!(await fs.lstat(current).then(() => true, () => false)) && path.dirname(current) !== current) {
    current = path.dirname(current)
  }
  return current
}

/**
 * Lists the regular files of a working tree matching patterns, dependencies, the data of git and other worktrees
 * left out, links never followed nor listed, files reached through a linked folder left out.
 * @param place Where the files come from.
 * @returns The files, relative to the working tree, sorted.
 */
async function listSourceFiles (place: WorktreeFilesPlace): Promise<string[]> {
  if (!place.patterns.length) {
    return []
  }
  const skipped = new Set(place.skipped.map(folder => path.resolve(folder)))
  const root = await fs.realpath(place.source)
  const files = new Set<string>()
  const exclude = (candidate: string): boolean => SKIPPED_FOLDERS.has(path.basename(candidate)) || skipped.has(path.resolve(place.source, candidate))
  for await (const file of fs.glob(place.patterns, { cwd: place.source, exclude })) {
    const source = path.join(place.source, file)
    const stat = await fs.lstat(source).catch(() => null)
    const folder = stat?.isFile() ? await fs.realpath(path.dirname(source)).catch(() => null) : null
    if (folder !== null && path.join(folder, path.basename(source)) === path.join(root, file)) {
      files.add(file)
    }
  }
  return [...files].sort()
}

/**
 * Tells which local files of the working tree of the sections themselves a worktree is missing.
 * @param place Where the files come from and go to.
 * @returns The files missing and those already there.
 */
export async function listWorktreeFiles (place: WorktreeFilesPlace): Promise<WorktreeFileReport> {
  const report: WorktreeFileReport = { missing: [], present: [], copied: [], failed: [] }
  for (const file of await listSourceFiles(place)) {
    const there = await fs.lstat(path.join(place.worktree, file)).then(() => true, () => false)
    report[there ? 'present' : 'missing'].push(file)
  }
  return report
}

/** How local files are copied to a worktree. */
export interface WorktreeCopyOptions {
  /** The only files copied, the other files missing left as missing, as well as those of them gone from the source. */
  only?: readonly string[]
  /** Receives the SHA-256 of the bytes written for each file copied. */
  written?: Map<string, string>
}

/**
 * Copies the local files a worktree is missing from the working tree of the sections themselves, never writing over
 * a file, never writing outside the worktree through a link of its folders. Each file is read once, written whole
 * beside its place with the mode of the source, then linked to its place, so that it never shows partly written.
 * @param place Where the files come from and go to.
 * @param options Which files are copied, and what receives what was written.
 * @returns The files copied, those already there, those that could not be copied and those left missing.
 */
export async function copyWorktreeFiles (place: WorktreeFilesPlace, options: WorktreeCopyOptions = {}): Promise<WorktreeFileReport> {
  const report = await listWorktreeFiles(place)
  const root = await fs.realpath(place.worktree)
  const wanted = options.only ? new Set(options.only) : null
  const copied = wanted ? report.missing.filter(file => wanted.has(file)) : report.missing
  const listed = new Set([...report.missing, ...report.present])
  report.missing = [...report.missing.filter(file => !copied.includes(file)), ...(options.only ?? []).filter(file => !listed.has(file))]
  for (const file of copied) {
    const target = path.join(place.worktree, file)
    try {
      if (!isInside(root, await fs.realpath(await nearestExisting(path.dirname(target))))) {
        throw new Error('its folder leads outside the worktree')
      }
      await fs.mkdir(path.dirname(target), { recursive: true })
      if (!isInside(root, await fs.realpath(path.dirname(target)))) {
        throw new Error('its folder leads outside the worktree')
      }
      const source = path.join(place.source, file)
      const [content, { mode }] = await Promise.all([fs.readFile(source), fs.stat(source)])
      const part = asidePathOf(target)
      try {
        await fs.writeFile(part, content, { flag: 'wx', mode: 0o600 })
        await fs.chmod(part, mode & 0o777)
        await fs.link(part, target)
      } finally {
        await fs.rm(part, { force: true }).catch(() => undefined)
      }
      options.written?.set(file, digestOf(content))
      report.copied.push(file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        report.present.push(file)
      } else {
        report.failed.push({ path: file, error: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  return report
}

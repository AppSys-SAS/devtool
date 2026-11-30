import fs from 'node:fs/promises'
import path from 'node:path'
import { braceExpand, GLOBSTAR, Minimatch, type MinimatchOptions } from 'minimatch'

/** The folder of a git repository, never shown. */
export const GIT_FOLDER = '.git'

/** The start of the name of an item moved aside next to where it was, until its removal is kept or undone. */
export const ASIDE_PREFIX = '.devtool-undo-'

const MATCH_OPTIONS: MinimatchOptions = { nonegate: true, nocomment: true }

/** The most alternatives the braces of a pattern may expand to. */
const MAX_BRACE_ALTERNATIVES = 1000

/** The most characters the alternatives of a pattern may hold in all, well below where the expansion drops some. */
const MAX_EXPANDED_LENGTH = 1_000_000

/** What a folder of files shows of what it holds. */
export interface FileFilterSettings {
  /** Glob patterns of the files shown, relative to the folder, null to show every file. */
  include: readonly string[] | null
  /** Glob patterns of the files and folders hidden with everything they hold, relative to the folder. */
  exclude: readonly string[]
  /** Whether names starting with a dot are shown. */
  showHidden: boolean
}

/** An include pattern, with what lets a hidden name lead to the files it matches. */
interface IncludePattern {
  matcher: Minimatch
  /** By set of the pattern, its parts other than `**`, the only ones that match a name starting with a dot. */
  namingParts: Minimatch[][]
}

/**
 * Tells why a glob pattern cannot choose the files of a folder, checked in the composed Unicode form the filter
 * matches: a negation, a backslash, a pattern the matcher refuses, braces expanding to too many alternatives or
 * characters (past which the expansion drops some), braces left in an alternative (an incomplete set, or one the
 * expansion gave up on), or an absolute path, an empty, `.`
 * or `..` segment in the pattern or in one of its alternatives, none of which would match the paths of the folder
 * as written.
 *
 * @param written - The pattern.
 * @returns Why it cannot be used, null when it can.
 */
export function filePatternProblem (written: string): string | null {
  const pattern = written.normalize('NFC')
  if (pattern.startsWith('!')) {
    return 'is a negation, which is not supported: list what to hide in exclude'
  }
  if (pattern.includes('\\')) {
    return 'holds a backslash: separate folders with /'
  }
  let expansions: string[]
  try {
    expansions = braceExpand(pattern, { braceExpandMax: MAX_BRACE_ALTERNATIVES + 1 })
    if (expansions.length <= MAX_BRACE_ALTERNATIVES) {
      new Minimatch(pattern, MATCH_OPTIONS).makeRe()
    }
  } catch (error) {
    return `is not a valid glob: ${error instanceof Error ? error.message : String(error)}`
  }
  if (expansions.length > MAX_BRACE_ALTERNATIVES || expansions.reduce((total, expanded) => total + expanded.length, 0) > MAX_EXPANDED_LENGTH) {
    return `expands to more than ${MAX_BRACE_ALTERNATIVES} alternatives or ${MAX_EXPANDED_LENGTH} characters: split it`
  }
  if (expansions.some(expanded => /[{}]/.test(expanded))) {
    return 'holds braces that do not expand to alternatives: write complete sets such as {a,b}, or a shorter glob'
  }
  for (const expanded of [pattern, ...expansions]) {
    const segments = expanded.split('/')
    if (expanded.startsWith('/')) {
      return 'is absolute: write it relative to the folder of files'
    }
    if (segments.includes('..')) {
      return 'goes up with ..: write it relative to the folder of files'
    }
    if (segments.some(segment => segment === '' || segment === '.')) {
      return 'holds an empty or . segment: write it such as services/*/.env, without ./, // nor a trailing /'
    }
  }
  return null
}

/**
 * Splits a path relative to a folder into its names, in their composed Unicode form.
 *
 * @param relativePath - The path, its names separated by `/`.
 * @returns The names.
 */
function namesOf (relativePath: string): string[] {
  return relativePath.normalize('NFC').split('/')
}

/**
 * Decides which files and folders of a folder of files are shown, every path being relative to the folder with
 * `/` separators: `.git` and the items moved aside never; names starting with a dot only with `showHidden`, or
 * with `include`, when a pattern names them; a file only when an `include` pattern matches it, if any; nothing
 * an `exclude` pattern matches, nor anything in a folder it matches.
 */
export class FileFilter {
  /** Whether `include` or `exclude` patterns choose what is shown. */
  readonly filtered: boolean

  /** Whether only the files `include` patterns match are shown. */
  readonly selective: boolean

  private readonly _showHidden: boolean

  private readonly _include: IncludePattern[] | null

  private readonly _exclude: Minimatch[]

  /**
   * @param settings - The patterns and whether names starting with a dot are shown.
   */
  constructor (settings: FileFilterSettings) {
    this._showHidden = settings.showHidden
    this._include = settings.include?.map(pattern => {
      const matcher = new Minimatch(pattern.normalize('NFC'), { ...MATCH_OPTIONS, dot: settings.showHidden })
      const namingParts = matcher.globParts.map(parts => parts.filter(part => part !== '**').map(part => new Minimatch(part, { ...MATCH_OPTIONS, dot: false })))
      return { matcher, namingParts }
    }) ?? null
    this._exclude = settings.exclude.map(pattern => new Minimatch(pattern.normalize('NFC'), { ...MATCH_OPTIONS, dot: true }))
    this.selective = this._include !== null
    this.filtered = this.selective || this._exclude.length > 0
  }

  /**
   * Tells whether a file is shown.
   *
   * @param relativePath - The path of the file.
   * @returns True when it is shown.
   */
  showsFile (relativePath: string): boolean {
    const names = namesOf(relativePath)
    return this.reaches(names) && this.included(names, 'file')
  }

  /**
   * Tells whether a folder may be shown and looked into: not hidden, and, with `include`, able to lead to a file
   * a pattern matches.
   *
   * @param relativePath - The path of the folder.
   * @returns True when it may be shown.
   */
  showsFolder (relativePath: string): boolean {
    const names = namesOf(relativePath)
    return this.reaches(names) && this.included(names, 'directory')
  }

  /**
   * Tells whether a path is one of those always hidden, `.git` and the items moved aside, or lies in one of them.
   *
   * @param relativePath - The path.
   * @returns True when it is always hidden.
   */
  alwaysHides (relativePath: string): boolean {
    return this.alwaysHidden(namesOf(relativePath))
  }

  /**
   * Tells whether the patterns hide a file or folder: one an `exclude` pattern matches or lies in a folder it matches,
   * or, with `include`, a file no pattern matches or a folder that cannot lead to one, names starting with a dot
   * included. What is always hidden is not hidden by the patterns.
   *
   * @param relativePath - The path.
   * @param kind - Whether it is a file or a folder.
   * @returns True when the patterns hide it.
   */
  hidesByPatterns (relativePath: string, kind: FileKind): boolean {
    const names = namesOf(relativePath)
    return !this.alwaysHidden(names) && (this.excluded(names) || !this.included(names, kind))
  }

  /**
   * Tells whether a path is `.git` or an item moved aside, whatever the case of the name, or lies in one of them.
   *
   * @param names - The names of the path.
   * @returns True when it is always hidden.
   */
  private alwaysHidden (names: string[]): boolean {
    return names.some(name => name.toLowerCase() === GIT_FOLDER || name.toLowerCase().startsWith(ASIDE_PREFIX))
  }

  /**
   * Tells whether an `exclude` pattern matches a path or a folder holding it.
   *
   * @param names - The names of the path.
   * @returns True when it is excluded.
   */
  private excluded (names: string[]): boolean {
    return names.some((_, index) => {
      const folder = names.slice(0, index + 1).join('/')
      return this._exclude.some(matcher => matcher.match(folder))
    })
  }

  /**
   * Tells whether `include` lets a path through: always without `include`, else a file an include pattern matches,
   * or a folder that can lead to one.
   *
   * @param names - The names of the path.
   * @param kind - Whether it is a file or a folder.
   * @returns True when `include` lets it through.
   */
  private included (names: string[], kind: FileKind): boolean {
    if (!this._include) {
      return true
    }
    return kind === 'file' ? this._include.some(({ matcher }) => matcher.match(names.join('/'))) : this._include.some(pattern => this.leadsTo(pattern, names))
  }

  /**
   * Tells whether a path escapes the names always hidden, the names starting with a dot when no `include` decides,
   * and every `exclude` pattern.
   *
   * @param names - The names of the path.
   * @returns True when nothing hides it.
   */
  private reaches (names: string[]): boolean {
    if (this.alwaysHidden(names) || this.excluded(names)) {
      return false
    }
    return Boolean(this._include) || this._showHidden || !names.some(name => name.startsWith('.'))
  }

  /**
   * Tells whether a folder can lead to a file an include pattern matches: the folder matches the start of the
   * pattern and the pattern goes on after it, with more names or a `**`; unless names starting with a dot are shown,
   * each such name of the folder must be matched by a part of the pattern other than `**`.
   *
   * @param pattern - The include pattern.
   * @param names - The names of the path of the folder.
   * @returns True when a file under the folder may match the pattern.
   */
  private leadsTo (pattern: IncludePattern, names: string[]): boolean {
    return pattern.matcher.set.some((parts, index) =>
      (parts.length > names.length || parts.includes(GLOBSTAR))
      && pattern.matcher.matchOne(names, parts, true)
      && (this._showHidden || names.every(name => !name.startsWith('.') || (pattern.namingParts[index] ?? []).some(part => part.match(name))))
    )
  }
}

/** What lies at a path: a folder, or a file for anything else. */
export type FileKind = 'file' | 'directory'

/**
 * Gives what lies at a path.
 *
 * @param absolutePath - The path.
 * @returns A folder, a file for anything else, or null when nothing lies there.
 */
export async function fileKindAt (absolutePath: string): Promise<FileKind | null> {
  const stat = await fs.lstat(absolutePath).catch(() => null)
  return stat ? (stat.isDirectory() ? 'directory' : 'file') : null
}

/** A path of a folder as it lies on the disk. */
interface RealPath {
  /** The path relative to the folder, with `/` separators: the names of its existing part as written on the disk. */
  path: string
  /** Whether a name of the path is a symbolic link, the names from it on being kept as given. */
  link: boolean
  /** The existing file the path goes through as if it were a folder, relative to the folder, null when there is none. */
  through: string | null
}

/**
 * Gives a name with its case and Unicode form left out, as a folder that ignores them compares names, the full
 * case mappings of Unicode applied (`ß` folds as `ss`).
 *
 * @param name - The name.
 * @returns The name in NFC form, upper-cased then lower-cased.
 */
function foldedName (name: string): string {
  return name.normalize('NFC').toUpperCase().toLowerCase()
}

/**
 * Gives the name an item of a folder is stored under, which a lookup by another case or Unicode form of the name
 * may have reached: the one entry of the folder whose name differs from it only by case or Unicode form and which
 * is the item found.
 *
 * @param folder - The absolute path of the folder.
 * @param name - The name the item was reached by.
 * @param found - What the lookup by that name found.
 * @returns The stored name, null when the folder cannot be listed, or holds no such entry or several.
 */
async function storedNameOf (folder: string, name: string, found: { ino: number, dev: number }): Promise<string | null> {
  const names = await fs.readdir(folder).catch(() => null)
  if (!names) {
    return null
  }
  if (names.includes(name)) {
    return name
  }
  const matches: string[] = []
  for (const stored of names.filter(entry => foldedName(entry) === foldedName(name))) {
    const item = await fs.lstat(path.join(folder, stored)).catch(() => null)
    if (item?.ino === found.ino && item.dev === found.dev) {
      matches.push(stored)
    }
  }
  return matches.length === 1 ? matches[0] ?? null : null
}

/**
 * Gives a path of a folder as it lies on the disk, so that another case, Unicode form or spelling of an existing
 * file never escapes what is decided for its stored names: each existing name of the path, up to a symbolic link,
 * is replaced by the name its folder stores it under; the names that do not exist yet are kept as given.
 *
 * @param root - The absolute path of the folder.
 * @param relativePath - The path, relative to the folder with `/` separators.
 * @returns The path as it lies on the disk, null when it is empty, absolute, holds an empty, `.` or `..` segment, a
 * backslash or a NUL, or when the stored name of an existing name cannot be found.
 */
async function realPathOf (root: string, relativePath: string): Promise<RealPath | null> {
  const names = relativePath.split('/')
  if (!relativePath || path.isAbsolute(relativePath) || names.some(item => !item || item === '.' || item === '..' || item.includes('\\') || item.includes('\0'))) {
    return null
  }

  const stored: string[] = []
  let link = false
  let folder = true
  for (const item of names) {
    const parent = path.join(root, ...stored)
    const stat = await fs.lstat(path.join(parent, item)).catch(() => null)
    link = stat?.isSymbolicLink() ?? false
    if (!stat || link) {
      break
    }
    const name = await storedNameOf(parent, item, stat)
    if (name === null) {
      return null
    }
    stored.push(name)
    folder = stat.isDirectory()
  }
  const existingPath = stored.join('/')
  return { path: [...stored, ...names.slice(stored.length)].join('/'), link, through: stored.length > 0 && !folder && !link && stored.length < names.length ? existingPath : null }
}

/** Why a path of a folder is refused: not a plain relative path of it, hidden by its filter, or through a symbolic link. */
export type PathRefusal = 'invalid' | 'hidden' | 'link'

/** A path of a folder as it lies on the disk, or why it is refused. */
export type ShownPath = { path: string, refused: null } | { path: null, refused: PathRefusal }

/**
 * Gives a path of a folder as it lies on the disk when the filter of the folder shows it, deciding on the real path
 * of its existing part: what lies at the path must be shown as what it is, and as what the path is meant to be, and
 * an existing file the path goes through must be shown, so that a hidden path gets the same refusal whether or not
 * something lies there.
 *
 * @param root - The absolute path of the folder.
 * @param relativePath - The path, relative to the folder with `/` separators.
 * @param filter - The filter of the folder.
 * @param kind - What the path is meant to be, by default what lies there, or a file when nothing does.
 * @returns The path relative to the folder, or why it is refused, a hidden path before one through a symbolic link.
 */
export async function resolveShownPath (root: string, relativePath: string, filter: FileFilter, kind?: FileKind): Promise<ShownPath> {
  const real = await realPathOf(root, relativePath)
  if (!real) {
    return { path: null, refused: 'invalid' }
  }
  const present = real.link || real.through !== null ? null : await fileKindAt(path.join(root, real.path))
  const kinds = new Set([kind ?? present ?? 'file', present ?? kind ?? 'file'])
  const shown = [...kinds].every(item => (item === 'directory' ? filter.showsFolder(real.path) : filter.showsFile(real.path)))
  if (!shown || (real.through !== null && !filter.showsFile(real.through))) {
    return { path: null, refused: 'hidden' }
  }
  return real.link ? { path: null, refused: 'link' } : { path: real.path, refused: null }
}

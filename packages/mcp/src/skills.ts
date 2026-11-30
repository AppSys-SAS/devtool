import { type FSWatcher, watch } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { McpServer } from '@modelcontextprotocol/server'
import { type SkillCatalog, type SkillFileEntry, type SkillFiles, SkillsExtension } from '@modelcontextprotocol/server/ext/skills'
import { logger } from '@appsys-sas/devtool-shared'
import { type FileFilter, type FileKind, resolveShownPath } from '@appsys-sas/devtool-shared/file-filter'

const RELOAD_DELAY_MS = 300

/** A folder of agent skills served to the agents. */
export interface SkillFolder {
  /** Where its skills appear in the catalog, as `/`-separated segments. */
  prefix: string
  /** The folder holding one skill per folder at its root. */
  folder: string
  /** Globs of the names of the skill folders served. */
  include: readonly string[]
  /**
   * What its folder of files shows: `.git` and, unless it shows hidden files, names starting with a dot are never
   * served; when it filters, only what it shows is served, symbolic links never.
   */
  filter?: FileFilter
}

/**
 * Tells whether a folder serves a skill.
 * @param source The folder.
 * @param name The name of the skill folder.
 * @returns True when one of its globs matches the name.
 */
function serves (source: SkillFolder, name: string): boolean {
  return source.include.some(glob => path.matchesGlob(name, glob))
}

/**
 * Gives the filter of a folder of skills when it hides anything.
 * @param source The folder.
 * @returns The filter, null when every file of the folder is served.
 */
function filterOf (source: SkillFolder): FileFilter | null {
  return source.filter?.filtered ? source.filter : null
}

/**
 * Tells whether the names of a path of an unfiltered folder of skills are served: `.git` never, and names starting
 * with a dot only when its folder of files shows hidden files.
 * @param source The folder of skills.
 * @param rest The names of the path in the folder.
 * @param kind Whether the path is a file or a folder.
 * @returns True when every name of the path is served.
 */
function namesServed (source: SkillFolder, rest: string[], kind: FileKind): boolean {
  if (!source.filter) {
    return true
  }
  return kind === 'directory' ? source.filter.showsFolder(rest.join('/')) : source.filter.showsFile(rest.join('/'))
}

/**
 * Tells whether a path of an unfiltered folder of skills is served, symbolic links followed: its names, and those of
 * what it leads to, relative to the folder when it lies in it, else the name of what it leads to.
 * @param source The folder of skills.
 * @param rest The names of the path in the folder.
 * @param kind Whether the path is a file or a folder.
 * @returns True when the path and what it leads to are served, false when it leads nowhere.
 */
async function targetServed (source: SkillFolder, rest: string[], kind: FileKind): Promise<boolean> {
  if (!namesServed(source, rest, kind)) {
    return false
  }
  if (!source.filter || rest.length === 0) {
    return true
  }
  const reals = await Promise.all([fs.realpath(source.folder), fs.realpath(path.join(source.folder, ...rest))]).catch(() => null)
  if (!reals) {
    return false
  }
  const relative = path.relative(reals[0], reals[1])
  const inside = relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
  return namesServed(source, inside ? relative.split(path.sep) : [path.basename(reals[1])], kind)
}

/**
 * Lists a folder of an unfiltered folder of skills, symbolic links followed, leaving out the paths it does not serve.
 * @param source The folder of skills.
 * @param rest The names of the folder listed in the folder of skills, none for its root.
 * @returns Its children, none when it does not exist or is not served.
 */
async function listFolder (source: SkillFolder, rest: string[]): Promise<SkillFileEntry[]> {
  if (!(await targetServed(source, rest, 'directory'))) {
    return []
  }
  const folder = path.join(source.folder, ...rest)
  const dirents = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])
  const entries = await Promise.all(dirents.map(async (dirent): Promise<SkillFileEntry | null> => {
    const stat = dirent.isSymbolicLink() ? await fs.stat(path.join(folder, dirent.name)).catch(() => null) : dirent
    const entry: SkillFileEntry = { name: dirent.name, kind: stat?.isDirectory() ? 'directory' : stat?.isFile() ? 'file' : 'unsupported' }
    return (await targetServed(source, [...rest, entry.name], entry.kind === 'directory' ? 'directory' : 'file')) ? entry : null
  }))
  return entries.filter(entry => entry !== null)
}

/**
 * Gives a path of a filtered folder of skills as it lies on the disk, when the filter shows it.
 * @param source The folder of skills.
 * @param filter Its filter.
 * @param rest The names of the path in the folder.
 * @param kind Whether the path is a file or a folder.
 * @returns The path relative to the folder, null when it is not a plain relative path, is not shown or goes through
 * a symbolic link.
 */
async function shownPath (source: SkillFolder, filter: FileFilter, rest: string[], kind: FileKind): Promise<string | null> {
  return (await resolveShownPath(source.folder, rest.join('/'), filter, kind)).path
}

/**
 * Lists what a filtered folder of skills shows in one of its folders, symbolic links left out.
 * @param source The folder of skills.
 * @param filter Its filter.
 * @param rest The names of the folder listed in the folder of skills, none for its root.
 * @returns The files and folders shown, none when the folder is not shown or does not exist.
 */
async function listShown (source: SkillFolder, filter: FileFilter, rest: string[]): Promise<SkillFileEntry[]> {
  const folder = rest.length > 0 ? await shownPath(source, filter, rest, 'directory') : ''
  if (folder === null) {
    return []
  }
  const dirents = await fs.readdir(path.join(source.folder, folder), { withFileTypes: true }).catch(() => [])
  return dirents.flatMap((dirent): SkillFileEntry[] => {
    const entryPath = folder ? `${folder}/${dirent.name}` : dirent.name
    if (dirent.isDirectory() && filter.showsFolder(entryPath)) {
      return [{ name: dirent.name, kind: 'directory' }]
    }
    return dirent.isFile() && filter.showsFile(entryPath) ? [{ name: dirent.name, kind: 'file' }] : []
  })
}

/**
 * Gives the storage of a skills catalog joining folders of skills under their prefixes, each showing
 * only the skill folders it serves and, when it filters, only the files and folders its filter shows.
 * @param folders Gives the folders, read again on every access.
 * @returns The storage.
 */
export function joinedSkillFiles (folders: () => readonly SkillFolder[]): SkillFiles {
  const locate = (relative: string): { source: SkillFolder, rest: string[] }[] => {
    const parts = relative === '' ? [] : relative.split('/')
    return folders().flatMap(source => {
      const prefix = source.prefix.split('/')
      const rest = parts.slice(prefix.length)
      return prefix.every((segment, index) => parts[index] === segment) && !rest.some(part => part === '..' || part === '.') ? [{ source, rest }] : []
    })
  }

  return {
    async list (dir) {
      const parts = dir === '' ? [] : dir.split('/')
      const entries = new Map<string, SkillFileEntry>()
      for (const source of folders()) {
        const prefix = source.prefix.split('/')
        if (parts.length < prefix.length && parts.every((part, index) => prefix[index] === part)) {
          entries.set(prefix[parts.length], { name: prefix[parts.length], kind: 'directory' })
        }
      }
      for (const { source, rest } of locate(dir)) {
        if (rest.length > 0 && !serves(source, rest[0])) {
          continue
        }
        const filter = filterOf(source)
        for (const entry of filter ? await listShown(source, filter, rest) : await listFolder(source, rest)) {
          if (rest.length > 0 || (entry.kind === 'directory' && serves(source, entry.name))) {
            entries.set(entry.name, entry)
          }
        }
      }
      return [...entries.values()]
    },
    async read (file) {
      const found = locate(file).find(({ source, rest }) => rest.length > 1 && serves(source, rest[0]))
      const filter = found ? filterOf(found.source) : null
      const shown = found && filter ? await shownPath(found.source, filter, found.rest, 'file') : found && await targetServed(found.source, found.rest, 'file') ? found.rest.join('/') : null
      if (!found || shown === null) {
        throw new Error(`${file} is not a file of a served skill`)
      }
      return fs.readFile(path.join(found.source.folder, shown))
    }
  }
}

/**
 * The agent skills served to the agents through the Skills extension of MCP, read again whenever a
 * file of their folders changes.
 */
export class DevtoolSkills {
  private _folders: SkillFolder[] = []

  private _catalog: SkillCatalog | null = null

  private _watchers: FSWatcher[] = []

  private _reload: ReturnType<typeof setTimeout> | null = null

  /**
   * Serves the skills of new folders.
   * @param folders The folders, none to serve no skill.
   */
  async configure (folders: SkillFolder[]): Promise<void> {
    this._folders = folders
    for (const watcher of this._watchers) {
      watcher.close()
    }
    this._watchers = folders.flatMap(({ folder }) => {
      try {
        return [watch(folder, { recursive: true }, () => this.scheduleReload()).on('error', () => undefined)]
      } catch {
        return []
      }
    })
    if (this._catalog) {
      await this.reload()
    } else if (folders.length > 0) {
      this._catalog = await SkillsExtension.load(joinedSkillFiles(() => this._folders), {
        onWarning: warning => logger.warn('MCP', 'Skills', `${warning.path}: ${warning.message}`)
      })
    }
  }

  /**
   * Serves the skills on the server of a session, when some are served.
   * @param server The server, not connected yet.
   */
  attach (server: McpServer): void {
    if (this._catalog && this._folders.length > 0) {
      this._catalog.attach(server)
    }
  }

  /**
   * Reads the skills again shortly after a change, a burst of changes reading them once.
   */
  private scheduleReload (): void {
    if (this._reload) {
      clearTimeout(this._reload)
    }
    this._reload = setTimeout(() => {
      this._reload = null
      void this.reload()
    }, RELOAD_DELAY_MS)
  }

  /**
   * Reads the skills again, the agents told when the list changed.
   */
  private async reload (): Promise<void> {
    try {
      await this._catalog?.reload()
    } catch (error) {
      logger.warn('MCP', 'Skills', error instanceof Error ? error.message : String(error))
    }
  }
}

import { isUtf8 } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { defaultEnvironmentFolder, readEnvironmentOptions, readYaml, readYamlMap, SHARED_CONFIG_PATH, withItemLock, writeLocalFile } from '@appsys-sas/devtool-environment'
import { type ConfigFileState, type RawConfig, snapshotConfigFiles } from '@appsys-sas/devtool-config'
import { AGENT_SKILL_FILE, agentSkillFolderOf, type AgentSkillSummary, type FileEntryPayload, type FilePayload, type FileTreePayload, newAgentSkill, type ProjectDefinition, readAgentSkill } from '@appsys-sas/devtool-shared'
import { ASIDE_PREFIX, FileFilter, type FileFilterSettings, fileKindAt, resolveShownPath } from '@appsys-sas/devtool-shared/file-filter'
import type { DevtoolConfigFiles } from './types.js'

/** Identifier of the file space of the configuration files of the development environment. */
export const CONFIGS_SPACE = 'configs'

const YAML_EXTENSION = /\.ya?ml$/
const LOCAL_YAML_EXTENSION = /\.local\.ya?ml$/

/**
 * Gives a new hidden path next to a file or folder, which no listing shows, to move it aside.
 *
 * @param absolutePath - The absolute path of the file or folder.
 * @returns The hidden path.
 */
export function asidePathOf (absolutePath: string): string {
  return path.join(path.dirname(absolutePath), `${ASIDE_PREFIX}${randomUUID()}`)
}

/** A file a creation wrote, with what it wrote in it. */
export interface CreatedFile {
  /** Its absolute path. */
  path: string
  /** What the creation wrote in it. */
  content: string
}

/**
 * Describes an error for the interface.
 *
 * @param error - The error.
 * @returns Its message.
 */
function messageOf (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Gives the personal override of a YAML configuration file, next to it and never synchronized.
 *
 * @param filePath - The path of the file, such as `account/config.yml`.
 * @returns The path of its override, such as `account/config.local.yml`, or null for a file that is not YAML or is an override itself.
 */
function localOverrideOf (filePath: string): string | null {
  return YAML_EXTENSION.test(filePath) && !LOCAL_YAML_EXTENSION.test(filePath) ? filePath.replace(YAML_EXTENSION, '.local.yml') : null
}

/**
 * Names a file in a folder of files: its path relative to the folder when it lies in it, else its path from the
 * home folder written `~/…`, else its absolute path.
 *
 * @param folder - The absolute path of the folder.
 * @param file - The absolute path of the file.
 * @returns The path shown.
 */
function shownPathOf (folder: string, file: string): string {
  for (const [base, prefix] of [[folder, ''], [os.homedir(), '~/']]) {
    const relative = path.relative(base, file)
    if (relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
      return `${prefix}${relative.split(path.sep).join('/')}`
    }
  }
  return file
}

/**
 * Lists the configuration files of the environment the configurations tab shows, sorted, each followed by its
 * personal override unless its `local` is false, a configuration file the devtool loaded being followed by the
 * files it reads through its includes, each shown by its absolute path when its usual path names another file.
 *
 * @param section - The raw `environment` section of the configuration.
 * @param includedPaths - The files each configuration file loaded reads through its includes, by absolute path.
 * @returns The folder of the environment, the paths of the files shown, relative to it for those in it, the shared
 * devtool configuration alone in the default folder when the section is missing or invalid, and the absolute path of
 * each included file by the path shown.
 */
function configFiles (section: unknown, includedPaths: Record<string, string[]>): { folder: string, paths: string[], included: Map<string, string> } {
  const sharedConfig = { path: SHARED_CONFIG_PATH, display: true, local: true }
  let folder = defaultEnvironmentFolder()
  let files = [sharedConfig]
  try {
    const options = readEnvironmentOptions(section)
    folder = options?.folder ?? folder
    files = options?.configFiles.filter(file => file.display) ?? files
  } catch {
    files = [sharedConfig]
  }

  const listed = [...files]
    .sort((left, right) => left.path.localeCompare(right.path))
    .flatMap(file => [file.path, file.local ? localOverrideOf(file.path) : null])
    .filter(filePath => filePath !== null)
  const named = new Map(listed.map(filePath => [filePath, path.join(folder, filePath)]))
  const included = new Map<string, string>()
  const paths = listed.flatMap(filePath => [
    filePath,
    ...(includedPaths[path.join(folder, filePath)] ?? []).map(includedPath => {
      const absolutePath = path.resolve(includedPath)
      const usual = shownPathOf(folder, absolutePath)
      const shown = (named.get(usual) ?? absolutePath) === absolutePath ? usual : absolutePath
      named.set(shown, absolutePath)
      included.set(shown, absolutePath)
      return shown
    })
  ])
  return { folder, paths: [...new Set(paths)], included }
}

/**
 * A folder of files the interface reads and writes, every path relative to its root. What its filter hides,
 * parent segments and symbolic links are out of reach, whatever the spelling of the path; binary files are
 * reported, never sent.
 */
export abstract class FileSpace {
  /**
   * @param id - Identifier of the space.
   * @param root - Absolute path of its root.
   * @param editable - Whether files and folders can be created, renamed and removed.
   * @param filter - Decides which files and folders are reachable.
   * @param afterWrite - Runs once a file of the space is written.
   */
  constructor (
    readonly id: string,
    readonly root: string,
    readonly editable: boolean,
    readonly filter: FileFilter,
    readonly afterWrite: ((filePath: string) => Promise<void>) | null = null
  ) {}

  /**
   * Builds the refusal of a path the space does not show.
   *
   * @param filePath - The path.
   * @returns The refusal, the same whether or not something lies at the path.
   */
  private hiddenPathError (filePath: string): Error {
    return new Error(this.filter.filtered ? `${filePath} is outside the include/exclude of ${this.id}` : `${filePath} is not a path of ${this.id}`)
  }

  /**
   * Lists the files and folders of the space, the root existing.
   *
   * @returns The entries.
   */
  protected abstract entries (): Promise<FileEntryPayload[]>

  /**
   * Checks the content about to be written to a file.
   *
   * @param filePath - The path of the file.
   * @param content - The content.
   */
  protected abstract validate (filePath: string, content: string): void

  /**
   * Describes the files of the space.
   *
   * @returns The files, with why they could not be listed, if they could not.
   */
  async tree (): Promise<FileTreePayload> {
    const payload: FileTreePayload = { space: this.id, root: this.root, exists: false, editable: this.editable, entries: [], agentSkills: null, error: null }
    try {
      const stat = await fs.stat(this.root)
      if (!stat.isDirectory()) {
        return { ...payload, error: `${this.root} is not a folder` }
      }
      return { ...payload, exists: true, entries: await this.entries() }
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? payload : { ...payload, error: messageOf(error) }
    }
  }

  /**
   * Reads a file.
   *
   * @param filePath - The path of the file.
   * @returns The file, with why it could not be read, if it could not.
   */
  async read (filePath: string): Promise<FilePayload> {
    const payload: FilePayload = { space: this.id, path: filePath, content: null, binary: false, updatedAt: null, saved: false, conflict: false, error: null }
    try {
      const absolutePath = await this.resolve(filePath, 'file')
      const stat = await fs.lstat(absolutePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return null
        }
        throw error
      })
      if (!stat) {
        return payload
      }
      if (!stat.isFile()) {
        return { ...payload, error: `${filePath} is not a file` }
      }

      const buffer = await fs.readFile(absolutePath)
      const updatedAt = stat.mtime.toISOString()
      return buffer.includes(0) || !isUtf8(buffer) ? { ...payload, binary: true, updatedAt } : { ...payload, content: buffer.toString('utf-8'), updatedAt }
    } catch (error) {
      return { ...payload, error: messageOf(error) }
    }
  }

  /**
   * Replaces a file, unless it changed since it was read, it is binary, its content is refused, or
   * something else holds it.
   *
   * @param filePath - The path of the file.
   * @param content - The new content.
   * @param baseUpdatedAt - Last change of the file the content was edited from, null when it did not exist.
   * @returns The file as it now stands, with whether it was replaced and why not.
   */
  async write (filePath: string, content: string, baseUpdatedAt: string | null): Promise<FilePayload> {
    try {
      return await this.holding(filePath, async () => this.replace(filePath, content, baseUpdatedAt))
    } catch (error) {
      return { ...(await this.read(filePath)), error: messageOf(error) }
    }
  }

  /**
   * Runs a task on a file while nothing else may change it; files of a space are not shared by default.
   *
   * @param _filePath - The path of the file.
   * @param task - The task.
   * @returns What the task returns.
   */
  protected async holding<T> (_filePath: string, task: () => Promise<T>): Promise<T> {
    return task()
  }

  /**
   * Replaces a file, unless it changed since it was read, it is binary or its content is refused.
   *
   * @param filePath - The path of the file.
   * @param content - The new content.
   * @param baseUpdatedAt - Last change of the file the content was edited from, null when it did not exist.
   * @returns The file as it now stands, with whether it was replaced and why not.
   */
  private async replace (filePath: string, content: string, baseUpdatedAt: string | null): Promise<FilePayload> {
    const current = await this.read(filePath)
    if (current.error) {
      return current
    }
    if (current.binary) {
      return { ...current, error: `${filePath} holds binary data` }
    }
    if (current.updatedAt !== baseUpdatedAt) {
      return { ...current, conflict: true, error: `${filePath} changed on disk since it was opened` }
    }

    try {
      this.validate(filePath, content)
      await writeLocalFile(await this.resolve(filePath, 'file'), content)
    } catch (error) {
      return { ...current, error: messageOf(error) }
    }

    return { ...(await this.read(filePath)), saved: true }
  }

  /**
   * Creates an empty file, or a folder, readable by the current user only.
   *
   * @param filePath - The path of the file or folder.
   * @param kind - Whether a file or a folder is created.
   * @returns The files the creation wrote.
   */
  async create (filePath: string, kind: FileEntryPayload['kind']): Promise<CreatedFile[]> {
    const absolutePath = await this.resolveEditable(filePath, kind)
    if (kind === 'directory') {
      await fs.mkdir(absolutePath, { recursive: true, mode: 0o700 })
      return []
    }

    await fs.mkdir(path.dirname(absolutePath), { recursive: true, mode: 0o700 })
    await fs.writeFile(absolutePath, '', { flag: 'wx', mode: 0o600 })
    return [{ path: absolutePath, content: '' }]
  }

  /**
   * Removes a file, or a folder with everything it holds.
   *
   * @param filePath - The path of the file or folder.
   */
  async remove (filePath: string): Promise<void> {
    await fs.rm(await this.resolveRemovable(filePath), { recursive: true })
  }

  /**
   * Moves a file or folder aside, to a hidden item of the same folder no listing shows, so that its removal can
   * be kept by removing the item, or undone by moving it back.
   *
   * @param filePath - The path of the file or folder.
   * @returns The absolute paths of the file or folder and of the item it was moved to.
   */
  async moveAside (filePath: string): Promise<{ path: string, aside: string }> {
    const absolutePath = await this.resolveRemovable(filePath)
    const aside = asidePathOf(absolutePath)
    await fs.rename(absolutePath, aside)
    return { path: absolutePath, aside }
  }

  /**
   * Renames or moves a file or folder inside the space.
   *
   * @param from - Its current path.
   * @param to - Its new path, which must not exist.
   */
  async rename (from: string, to: string): Promise<void> {
    const source = await this.resolveEditable(from)
    const kind = await fileKindAt(source) ?? 'file'
    const target = await this.resolveEditable(to, kind)
    if (await fileKindAt(target)) {
      throw new Error(`${to} already exists`)
    }
    if (kind === 'directory') {
      await this.checkFolderChange(from, source, { to, target })
    }

    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
    await fs.rename(source, target)
  }

  /**
   * Gives the absolute path of a file or folder of the space.
   *
   * @param filePath - The path, relative to the root.
   * @param kind - What the path is meant to be, the file or folder lying there by default.
   * @returns The absolute path.
   * @throws {Error} When the path is not one the space shows.
   */
  async absolutePathOf (filePath: string, kind?: FileEntryPayload['kind']): Promise<string> {
    return this.resolve(filePath, kind)
  }

  /**
   * Gives the absolute path of a path of the space as it lies on the disk, refusing anything the space does not
   * show: absolute paths, parent, current or empty segments, symbolic links among the existing names, and what the
   * filter hides, decided on the real path of the existing part, through an existing file included. In a filtered
   * space, a path through a symbolic link gets the same refusal as a hidden one.
   *
   * @param filePath - The path, relative to the root.
   * @param kind - What the path is meant to be, by default the file or folder lying there, or a file when nothing
   * does; something lying there of another kind must be shown too.
   * @returns The absolute path.
   */
  protected async resolve (filePath: string, kind?: FileEntryPayload['kind']): Promise<string> {
    const shown = await resolveShownPath(this.root, filePath, this.filter, kind)
    if (shown.refused === null) {
      return path.join(this.root, shown.path)
    }
    if (shown.refused === 'invalid') {
      throw new Error(`${filePath} is not a path of ${this.id}`)
    }
    if (shown.refused === 'link' && !this.filter.filtered) {
      throw new Error(`${filePath} goes through a symbolic link`)
    }
    throw this.hiddenPathError(filePath)
  }

  /**
   * Gives the absolute path of a path of the space whose files and folders can be changed.
   *
   * @param filePath - The path, relative to the root.
   * @param kind - What the path is meant to be, by default the file or folder lying there.
   * @returns The absolute path.
   */
  private async resolveEditable (filePath: string, kind?: FileEntryPayload['kind']): Promise<string> {
    if (!this.editable) {
      throw new Error(`files of ${this.id} cannot be created, renamed or removed`)
    }
    return this.resolve(filePath, kind)
  }

  /**
   * Gives the absolute path of a file or folder of the space that can be removed with everything it holds.
   *
   * @param filePath - The path, relative to the root.
   * @returns The absolute path.
   */
  private async resolveRemovable (filePath: string): Promise<string> {
    const absolutePath = await this.resolveEditable(filePath)
    if (await fileKindAt(absolutePath) === 'directory') {
      await this.checkFolderChange(filePath, absolutePath, null)
    }
    return absolutePath
  }

  /**
   * Refuses, in a filtered space, to move or remove a folder holding a file or folder its include or exclude hide,
   * which would go with it unseen, and to move one holding something the space shows that it would no longer show at
   * its new place. What the space hides without its patterns (names starting with a dot without `showHidden`, `.git`,
   * symbolic links, special files) goes with the folder as in a space without patterns.
   *
   * @param filePath - The path of the folder, as given.
   * @param folder - Its absolute path.
   * @param move - Where it moves, as given and as an absolute path, null for a removal.
   * @param move.to - The new path, as given.
   * @param move.target - The new absolute path.
   * @throws {Error} When the change is refused.
   */
  private async checkFolderChange (filePath: string, folder: string, move: { to: string, target: string } | null): Promise<void> {
    if (!this.filter.filtered) {
      return
    }
    const relativeOf = (absolutePath: string): string => path.relative(this.root, absolutePath).split(path.sep).join('/')
    const source = relativeOf(folder)
    const destination = move && { to: move.to, path: relativeOf(move.target) }
    const visit = async (inner: string): Promise<void> => {
      for (const dirent of await fs.readdir(path.join(folder, inner), { withFileTypes: true })) {
        const entry = inner ? `${inner}/${dirent.name}` : dirent.name
        const kind = dirent.isDirectory() ? 'directory' : 'file'
        if (!dirent.isDirectory() && !dirent.isFile()) {
          continue
        }
        if (this.filter.hidesByPatterns(`${source}/${entry}`, kind)) {
          throw new Error(`${filePath} holds files the include/exclude of ${this.id} hides`)
        }
        const shown = (base: string): boolean => (kind === 'directory' ? this.filter.showsFolder(`${base}/${entry}`) : this.filter.showsFile(`${base}/${entry}`))
        if (destination && shown(source) && !shown(destination.path)) {
          throw new Error(`${filePath} cannot move to ${destination.to}: ${entry} would be outside the include/exclude of ${this.id}`)
        }
        if (kind === 'directory' && !this.filter.alwaysHides(`${source}/${entry}`)) {
          await visit(entry)
        }
      }
    }
    await visit('')
  }
}

/**
 * A file space made of a fixed list of YAML files whose root is a map, some of them possibly located anywhere.
 */
export class ListedFileSpace extends FileSpace {
  /**
   * @param id - Identifier of the space.
   * @param root - Absolute path of its root.
   * @param paths - The paths of its files, which may not exist.
   * @param afterWrite - Runs once a file of the space is written.
   * @param _located - The absolute path of the files of the list located by the configuration rather than by their
   * path in the root, by their path in the list.
   */
  constructor (
    id: string,
    root: string,
    private readonly _paths: string[],
    afterWrite: ((filePath: string) => Promise<void>) | null = null,
    private readonly _located: ReadonlyMap<string, string> = new Map()
  ) {
    super(id, root, false, new FileFilter({ include: null, exclude: [], showHidden: true }), afterWrite)
  }

  /**
   * Lists the files of the space.
   *
   * @returns The files, existing or not.
   */
  protected entries (): Promise<FileEntryPayload[]> {
    return Promise.resolve(this._paths.map(filePath => ({ path: filePath, kind: 'file' })))
  }

  /**
   * Checks that the content of a YAML file is a map.
   *
   * @param filePath - The path of the file.
   * @param content - The content.
   */
  protected validate (filePath: string, content: string): void {
    if (YAML_EXTENSION.test(filePath)) {
      readYamlMap(content, filePath)
    }
  }

  /**
   * Runs a task on a configuration file while no transfer of it as an item of the environment runs.
   *
   * @param filePath - The path of the file, its path in the environment.
   * @param task - The task.
   * @returns What the task returns.
   */
  protected async holding<T> (filePath: string, task: () => Promise<T>): Promise<T> {
    return withItemLock(this.root, filePath, task)
  }

  /**
   * Gives the absolute path of a file of the list: the file a located one leads to, symbolic links followed, or the
   * path of the others in the root.
   *
   * @param filePath - The path of the file.
   * @param kind - What the path is meant to be.
   * @returns The absolute path.
   */
  protected async resolve (filePath: string, kind?: FileEntryPayload['kind']): Promise<string> {
    if (!this._paths.includes(filePath)) {
      throw new Error(`${filePath} is not a file of ${this.id}`)
    }
    const located = this._located.get(filePath)
    if (located !== undefined) {
      return fs.realpath(located).catch(() => located)
    }
    return super.resolve(filePath, kind)
  }
}

/**
 * A file space made of everything its root holds that its filter shows, whose files and folders can be changed.
 */
export class TreeFileSpace extends FileSpace {
  /**
   * @param id - Identifier of the space.
   * @param root - Absolute path of its root.
   * @param showHidden - Whether the files and folders whose name starts with a dot are listed.
   * @param patterns - The glob patterns of the files shown and of the files and folders hidden.
   */
  constructor (id: string, root: string, showHidden = false, patterns: Pick<FileFilterSettings, 'include' | 'exclude'> = { include: null, exclude: [] }) {
    super(id, root, true, new FileFilter({ include: patterns.include, exclude: patterns.exclude, showHidden }))
  }

  /**
   * Lists the files and folders under the root its filter shows, symbolic links left out, never looking into a folder
   * it hides. With `include`, a folder is listed only when it holds something listed or nothing at all.
   *
   * @returns The entries, sorted by path.
   */
  protected async entries (): Promise<FileEntryPayload[]> {
    const visit = async (folder: string): Promise<{ entries: FileEntryPayload[], empty: boolean }> => {
      const dirents = await fs.readdir(path.join(this.root, folder), { withFileTypes: true })
      const entries: FileEntryPayload[] = []
      for (const dirent of dirents) {
        const entryPath = folder ? `${folder}/${dirent.name}` : dirent.name
        if (dirent.isDirectory() && this.filter.showsFolder(entryPath)) {
          const inner = await visit(entryPath)
          if (!this.filter.selective || inner.entries.length > 0 || inner.empty) {
            entries.push({ path: entryPath, kind: 'directory' }, ...inner.entries)
          }
        } else if (dirent.isFile() && this.filter.showsFile(entryPath)) {
          entries.push({ path: entryPath, kind: 'file' })
        }
      }
      return { entries, empty: dirents.length === 0 }
    }

    return (await visit('')).entries.sort((a, b) => a.path.localeCompare(b.path))
  }

  /**
   * Checks the syntax of a YAML file.
   *
   * @param filePath - The path of the file.
   * @param content - The content.
   */
  protected validate (filePath: string, content: string): void {
    if (YAML_EXTENSION.test(filePath)) {
      readYaml(content, filePath)
    }
  }
}

/**
 * A file space holding one agent skill per folder at its root, each described by the `SKILL.md` of its
 * folder, whatever the case of its name.
 */
export class AgentSkillsFileSpace extends TreeFileSpace {
  /**
   * Describes the files of the space and its skills.
   *
   * @returns The files and the skills, with why they could not be listed, if they could not.
   */
  override async tree (): Promise<FileTreePayload> {
    const tree = await super.tree()
    const skillFiles = new Map(
      tree.entries.flatMap(entry => {
        const folder = entry.kind === 'file' ? agentSkillFolderOf(entry.path) : null
        return folder ? [[folder, entry.path] as const] : []
      })
    )
    const folders = tree.entries.filter(entry => entry.kind === 'directory' && !entry.path.includes('/')).map(entry => entry.path)
    const agentSkills = await Promise.all(
      folders.map(async (folder): Promise<AgentSkillSummary> => {
        const skillFile = skillFiles.get(folder)
        const file = skillFile ? await this.read(skillFile) : null
        if (file?.content == null) {
          return { folder, name: null, description: null, problems: [file?.error ?? `${AGENT_SKILL_FILE} is missing`] }
        }
        const { name, description, problems } = readAgentSkill(file.content, folder)
        return { folder, name, description, problems }
      })
    )
    return { ...tree, agentSkills }
  }

  /**
   * Refuses a `SKILL.md` whose header is not a YAML map, and checks the syntax of a YAML file.
   *
   * @param filePath - The path of the file.
   * @param content - The content.
   */
  protected override validate (filePath: string, content: string): void {
    super.validate(filePath, content)
    const folder = agentSkillFolderOf(filePath)
    const error = folder ? readAgentSkill(content, folder).error : null
    if (error) {
      throw new Error(`${filePath}: ${error}`)
    }
  }

  /**
   * Creates a file or a folder, a folder at the root being a new skill with its `SKILL.md`.
   *
   * @param filePath - The path of the file or folder.
   * @param kind - Whether a file or a folder is created.
   * @returns The files the creation wrote.
   */
  override async create (filePath: string, kind: FileEntryPayload['kind']): Promise<CreatedFile[]> {
    if (kind !== 'directory' || filePath.includes('/')) {
      return super.create(filePath, kind)
    }
    await this.resolve(filePath, kind)
    const skill = { path: await this.resolve(`${filePath}/${AGENT_SKILL_FILE}`, 'file'), content: newAgentSkill(filePath) }
    const created = await super.create(filePath, kind)
    await fs.writeFile(skill.path, skill.content, { flag: 'wx', mode: 0o600 })
    return [...created, skill]
  }
}

/**
 * Gives the path a file has once the symbolic links of its existing folders are followed, the file possibly missing.
 *
 * @param filePath - The absolute path of the file.
 * @returns The path, its missing part kept as given.
 */
async function realPathOf (filePath: string): Promise<string> {
  const missing: string[] = []
  let current = path.resolve(filePath)
  for (;;) {
    try {
      return path.join(await fs.realpath(current), ...missing)
    } catch {
      const parent = path.dirname(current)
      if (parent === current) {
        return path.resolve(filePath)
      }
      missing.unshift(path.basename(current))
      current = parent
    }
  }
}

/**
 * The file spaces of the configuration: the configuration files of the development environment, with the
 * files the configuration of the devtool includes, and the folders of files declared by the directories of
 * the projects.
 */
export class DevtoolFileSpaces {
  private _spaces = new Map<string, FileSpace>()

  /** The spaces as agents see them: the configuration files without the files the configuration of the devtool includes. */
  private _agentSpaces = new Map<string, FileSpace>()

  /** The configuration files of the devtool, existing or not. */
  private _configPaths: string[] = []

  /** The identifier of the space of the configuration files of the environment. */
  readonly configsSpace = CONFIGS_SPACE

  /**
   * Builds the spaces of a configuration.
   *
   * @param config - The raw configuration, for its `environment` section.
   * @param configFilesRead - The files the configuration of the devtool is read from.
   * @param projects - The projects, for the folders of files of their directories.
   * @param afterConfigWrite - Runs once a file of the configuration files is written.
   */
  configure (config: RawConfig, configFilesRead: DevtoolConfigFiles, projects: Record<string, ProjectDefinition>, afterConfigWrite: (filePath: string) => Promise<void>): void {
    const { folder, paths, included } = configFiles(config.environment, configFilesRead.included)
    const spaces = new Map<string, FileSpace>([[CONFIGS_SPACE, new ListedFileSpace(CONFIGS_SPACE, folder, paths, afterConfigWrite, included)]])
    const agentConfigs = configFiles(config.environment, {})
    const agentSpaces = new Map<string, FileSpace>([[CONFIGS_SPACE, new ListedFileSpace(CONFIGS_SPACE, agentConfigs.folder, agentConfigs.paths, afterConfigWrite)]])
    for (const project of Object.values(projects)) {
      for (const directory of Object.values(project.directories)) {
        for (const files of Object.values(directory.files)) {
          const id = `${project.slug}/${directory.slug}/${files.slug}`
          const space = files.type === 'agentSkills' ? new AgentSkillsFileSpace(id, files.path, files.showHidden, files) : new TreeFileSpace(id, files.path, files.showHidden, files)
          spaces.set(id, space)
          agentSpaces.set(id, space)
        }
      }
    }
    this._spaces = spaces
    this._agentSpaces = agentSpaces
    this._configPaths = configFilesRead.paths
  }

  /**
   * Lists the files the configuration of the devtool would be read from now.
   *
   * @returns The files, with their real paths and the hashes of their contents.
   */
  async configSnapshot (): Promise<ConfigFileState[]> {
    return snapshotConfigFiles(this._configPaths)
  }

  /**
   * Finds a space.
   *
   * @param id - Its identifier.
   * @returns The space, or null when there is none.
   */
  get (id: string): FileSpace | null {
    return this._spaces.get(id) ?? null
  }

  /**
   * Finds a space as agents see it, the files the configuration of the devtool includes left out.
   *
   * @param id - Its identifier.
   * @returns The space, or null when there is none.
   */
  getForAgents (id: string): FileSpace | null {
    return this._agentSpaces.get(id) ?? null
  }

  /**
   * Tells whether a file of a space is one the configuration of the devtool is read from now, whatever the space.
   *
   * @param spaceId - The identifier of the space.
   * @param filePath - The path of the file in the space.
   * @returns True for the shared or personal configuration of the environment, and for a file the configuration of the
   * devtool reads, reached by its path or through symbolic links.
   */
  async holdsDevtoolConfig (spaceId: string, filePath: string): Promise<boolean> {
    if (spaceId === CONFIGS_SPACE && (filePath === SHARED_CONFIG_PATH || filePath === localOverrideOf(SHARED_CONFIG_PATH))) {
      return true
    }
    const absolutePath = await this._spaces.get(spaceId)?.absolutePathOf(filePath).catch(() => null)
    if (!absolutePath) {
      return false
    }
    const realPath = await realPathOf(absolutePath)
    return (await this.configSnapshot()).some(state => state.path === absolutePath || state.path === realPath || state.realPath === realPath)
  }
}

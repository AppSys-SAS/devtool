import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { glob } from 'glob'
import { loadAll, YAMLException } from 'js-yaml'
import cloneDeep from 'lodash.clonedeep'
import mergeWith from 'lodash.mergewith'

export type RawConfig = Record<string, unknown>

const ENV_VAR_PATTERN = /\$(\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g

function resolveHomePath (input: string): string {
  if (input.startsWith('~/')) {
    return path.join(os.homedir(), input.slice(2))
  }

  return input
}

function expandEnvVars (input: string): string {
  const withHome = resolveHomePath(input)

  return withHome.replace(ENV_VAR_PATTERN, (_, _full, bracedName: string | undefined, plainName: string | undefined) => {
    const varName = bracedName ?? plainName
    if (!varName) {
      return _
    }

    const value = process.env[varName]
    return typeof value === 'string' ? value : _
  })
}

function expandEnvVarsDeep (value: unknown): unknown {
  if (typeof value === 'string') {
    return expandEnvVars(value)
  }

  if (Array.isArray(value)) {
    return value.map(item => expandEnvVarsDeep(item))
  }

  if (typeof value === 'object' && value !== null) {
    const output: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      output[key] = expandEnvVarsDeep(item)
    }
    return output
  }

  return value
}

function resolveConfigPath (cwd: string, input: string): string {
  if (path.isAbsolute(input) || input.trimStart().startsWith('-----BEGIN ')) {
    return input
  }

  return path.resolve(cwd, input)
}

/**
 * Resolves a path setting of a record from a directory, leaving other values untouched.
 * @param record The record holding the setting.
 * @param key The name of the setting.
 * @param cwd Directory the relative path is resolved from.
 */
function resolvePathSetting (record: unknown, key: string, cwd: string): void {
  if (typeof record === 'object' && record !== null) {
    const settings = record as Record<string, unknown>
    if (typeof settings[key] === 'string') {
      settings[key] = resolveConfigPath(cwd, settings[key])
    }
  }
}

/**
 * Resolves the paths a configuration file gives relative to the configuration folder: the cache, the icon, the
 * certificates of the load balancers, the environment folder and the workspace.
 * @param config The configuration of the file.
 * @param cwd The configuration folder.
 */
function resolveFolderPaths (config: RawConfig, cwd: string): void {
  resolvePathSetting(config, 'workspace', cwd)
  resolvePathSetting(config.adt, 'cacheDir', cwd)
  resolvePathSetting(config.adt, 'icon', cwd)
  resolvePathSetting(config.environment, 'folder', cwd)
  if (typeof config.loadBalancers === 'object' && config.loadBalancers !== null) {
    for (const certificate of Object.values(config.loadBalancers)) {
      resolvePathSetting(certificate, 'crt', cwd)
      resolvePathSetting(certificate, 'key', cwd)
    }
  }
}

/**
 * Gives the sections declaring no path the `sectionPath` of the configuration, the workspace itself by
 * default, then resolves the paths of the sections from the workspace, leaving them relative without one.
 * @param config The merged configuration.
 * @param workspace The workspace, null when none is declared.
 */
export function resolveSectionPaths (config: RawConfig, workspace: string | null): void {
  if (typeof config.sections !== 'object' || config.sections === null) {
    return
  }

  const fallback = typeof config.sectionPath === 'string' ? config.sectionPath : '.'
  for (const sectionValue of Object.values(config.sections)) {
    if (typeof sectionValue !== 'object' || sectionValue === null) {
      continue
    }

    const section = sectionValue as Record<string, unknown>
    if (typeof section.path !== 'string') {
      section.path = fallback
    }
    if (workspace !== null) {
      section.path = resolveConfigPath(workspace, section.path as string)
    }
  }
}

async function pathExists (fullPath: string): Promise<boolean> {
  try {
    await fs.stat(fullPath)
    return true
  } catch {
    return false
  }
}

/**
 * Merges one value of a configuration file over another: `include` lists are joined, and an item of a
 * list written as a text, the short form of `{ path }`, takes the settings of the item over it.
 * @param left The value merged into.
 * @param right The value merged over it.
 * @param key The key or index of the value.
 * @param holder What holds the value merged into.
 * @returns The merged value, undefined to merge it the default way.
 */
function mergeValue (left: unknown, right: unknown, key: string, holder: unknown): unknown {
  if (Array.isArray(left) && Array.isArray(right) && key === 'include') {
    return left.concat(right)
  }
  if (Array.isArray(holder) && typeof left === 'string' && typeof right === 'object' && right !== null && !Array.isArray(right)) {
    return mergeWith({ path: left }, right, mergeValue)
  }
  return undefined
}

/**
 * Merges a configuration file over another.
 * @param a The configuration merged into, changed.
 * @param b The configuration merged over it.
 * @returns The merged configuration.
 */
export function mergeConfig<T extends RawConfig> (a: T, b: RawConfig): T {
  return mergeWith(a, cloneDeep(b), mergeValue)
}

/** The files declaring each setting of a configuration, by {@link configSourceKey}, in the order they are merged. */
export type ConfigSources = Record<string, string[]>

/**
 * Names a setting of a configuration among its sources.
 * @param settingPath The keys leading to the setting, list indexes included.
 * @returns The key of the setting.
 */
export function configSourceKey (settingPath: (string | number)[]): string {
  return JSON.stringify(settingPath.map(String))
}

/**
 * Records a file as declaring every setting it holds.
 * @param value The content of the file, or of one of its settings.
 * @param file The file.
 * @param sources The sources receiving the file.
 * @param prefix The keys leading to the value.
 */
function recordSources (value: unknown, file: string, sources: ConfigSources, prefix: string[] = []): void {
  if (typeof value !== 'object' || value === null) {
    return
  }
  for (const [key, child] of Object.entries(value)) {
    const settingPath = [...prefix, key];
    (sources[configSourceKey(settingPath)] ??= []).push(file)
    recordSources(child, file, sources, settingPath)
  }
}

/**
 * Parses the single YAML document of a file.
 * @param content The content of the file.
 * @param filename The file, named in error messages.
 * @returns The value of the document, undefined when the file holds none.
 * @throws {YAMLException} When the content is invalid or holds several documents.
 */
function parseYamlDocument (content: string, filename: string): unknown {
  const documents = loadAll(content, { filename })
  if (documents.length > 1) {
    throw new YAMLException(`expected a single document in "${filename}", but found more`)
  }
  return documents[0]
}

/**
 * Parses a configuration file: its single YAML document, its environment variables expanded, and the files its
 * includes match, resolved from its folder, each include in turn and its files in name order.
 * @param resolvedFilePath The absolute path of the file.
 * @param content Its content.
 * @returns Its settings without `include`, and the absolute paths of the files its includes match, in merge order.
 * @throws {YAMLException} When the content is invalid or holds several documents.
 */
async function parseConfigFile (resolvedFilePath: string, content: string): Promise<{ config: RawConfig, includedFiles: string[] }> {
  const loaded = parseYamlDocument(content, resolvedFilePath)
  const { include, ...config } = expandEnvVarsDeep(typeof loaded === 'object' && loaded ? loaded : {}) as RawConfig
  const cwd = path.dirname(resolvedFilePath)
  const includeItems = Array.isArray(include) ? include.filter((item): item is string => typeof item === 'string') : []
  const includedFiles: string[] = []
  for (const includeItem of includeItems) {
    const files = (await glob(expandEnvVars(includeItem), { cwd, absolute: true })).sort((a, b) => a.localeCompare(b))
    includedFiles.push(...files.map(file => path.resolve(file)))
  }
  return { config, includedFiles }
}

/**
 * Loads a YAML config file, expands environment variables, merges its includes recursively, and normalizes relative paths.
 * @param filePath Path of the YAML config file to load.
 * @param seen Set of already loaded absolute file paths used to prevent include cycles.
 * @param baseDirectory Directory relative paths are resolved from; includes are resolved from the file directory.
 * @param sources Receives the file declaring each setting, the file before its includes; `include` is not a setting.
 * @param included Receives the absolute path of each file read through an include, in the order they are read.
 * @returns The merged raw configuration object.
 */
async function loadConfigFileInternal (filePath: string, seen: Set<string>, baseDirectory: string, sources: ConfigSources, included: string[]): Promise<RawConfig> {
  const resolvedFilePath = path.resolve(filePath)
  if (seen.has(resolvedFilePath)) {
    return {}
  }

  seen.add(resolvedFilePath)

  const { config, includedFiles } = await parseConfigFile(resolvedFilePath, await fs.readFile(resolvedFilePath, { encoding: 'utf-8' }))
  recordSources(config, resolvedFilePath, sources)

  for (const includePath of includedFiles) {
    if (!seen.has(includePath)) {
      included.push(includePath)
    }
    mergeConfig(config, await loadConfigFileInternal(includePath, seen, baseDirectory, sources, included))
  }

  resolveFolderPaths(config, baseDirectory)

  return config
}

/**
 * Loads a YAML config file and its includes.
 * @param filePath Path of the YAML config file to load.
 * @param baseDirectory Directory relative paths are resolved from, the file directory by default.
 * @param sources Receives the file declaring each setting.
 * @param included Receives the absolute path of each file read through an include, in the order they are read, each once.
 * @returns The merged raw configuration object.
 */
export async function loadConfigFile (filePath: string, baseDirectory = path.dirname(path.resolve(filePath)), sources: ConfigSources = {}, included: string[] = []): Promise<RawConfig> {
  return loadConfigFileInternal(filePath, new Set<string>(), baseDirectory, sources, included)
}

/** A file the configuration is read from, as it stands. */
export interface ConfigFileState {
  /** Its absolute path, as the configuration reaches it. */
  path: string
  /** Its path once the symbolic links are followed, null when they lead nowhere. */
  realPath: string | null
  /** The SHA-256 of its content, null when it cannot be read. */
  hash: string | null
  /**
   * Why it cannot be read, such as `ENOENT` for a missing file or `EISDIR` for a folder, or `EPARSE` when it is read
   * but does not parse, null when it is read and parses.
   */
  error: string | null
}

/**
 * Records a configuration file and, when it parses, the files its includes read, recursively, in the order and with
 * the cycles of {@link loadConfigFileInternal}; a file that cannot be read is recorded with the code of its error, and
 * one that does not parse with `EPARSE`.
 * @param filePath The absolute path of the file.
 * @param seen The files already recorded from the same configuration file.
 * @param states Receives each file.
 */
async function snapshotConfigFile (filePath: string, seen: Set<string>, states: ConfigFileState[]): Promise<void> {
  const resolvedFilePath = path.resolve(filePath)
  if (seen.has(resolvedFilePath)) {
    return
  }
  seen.add(resolvedFilePath)

  const realPath = await fs.realpath(resolvedFilePath).catch(() => null)
  const content = await fs.readFile(resolvedFilePath, { encoding: 'utf-8' }).then(
    read => ({ read, error: null }),
    (error: NodeJS.ErrnoException) => ({ read: null, error: error.code ?? 'unreadable' })
  )
  if (content.read === null) {
    states.push({ path: resolvedFilePath, realPath, hash: null, error: content.error })
    return
  }
  const parsed = await parseConfigFile(resolvedFilePath, content.read).catch(() => null)
  states.push({ path: resolvedFilePath, realPath, hash: createHash('sha256').update(content.read).digest('hex'), error: parsed ? null : 'EPARSE' })
  for (const includePath of parsed?.includedFiles ?? []) {
    await snapshotConfigFile(includePath, seen, states)
  }
}

/**
 * Lists every file the configuration would be read from now: each configuration file, missing or not, then the files
 * its includes read, recursively, with the include resolution of the loader; a file that does not parse is recorded
 * without its includes, and one that cannot be read with the code of its error, so the list never fails.
 * @param configPaths Paths of the configuration files.
 * @returns The files in the order they are merged, with their real path and the hash of their content.
 */
export async function snapshotConfigFiles (configPaths: string[]): Promise<ConfigFileState[]> {
  const states: ConfigFileState[] = []
  for (const configPath of configPaths) {
    await snapshotConfigFile(path.resolve(resolveHomePath(configPath)), new Set<string>(), states)
  }
  return states
}

/** The environment variable naming the configuration folder. */
export const CONFIG_FOLDER_VARIABLE = 'ADT_CONFIG_FOLDER'

/**
 * Gives the configuration folder: the one named by `ADT_CONFIG_FOLDER`, else `~/.config/appsys/devtool`.
 * @returns The absolute path of the folder.
 */
export function resolveConfigFolder (): string {
  const folder = process.env[CONFIG_FOLDER_VARIABLE]?.trim()
  return path.resolve(resolveHomePath(folder || '~/.config/appsys/devtool'))
}

/**
 * Gives the `adt` settings of a configuration.
 * @param config The merged configuration.
 * @returns Its settings, empty when it has none.
 */
function adtOf (config: RawConfig): Record<string, unknown> {
  return typeof config.adt === 'object' && config.adt !== null ? (config.adt as Record<string, unknown>) : {}
}

/**
 * Gives the cache folder of a configuration: its `adt.cacheDir`, else `~/.cache/appsys/devtool`.
 * @param config The merged configuration.
 * @returns The absolute path of the folder.
 */
export function resolveCacheFolder (config: RawConfig): string {
  const adt = adtOf(config)
  return typeof adt.cacheDir === 'string' && adt.cacheDir.trim() ? adt.cacheDir : path.join(os.homedir(), '.cache/appsys/devtool')
}

/** How the devtool names and shows itself. */
export interface AppIdentity {
  /** The identifier, such as the name of its MCP server. */
  name: string
  /** The name shown to people, such as the name of its app. */
  displayName: string
  /** The image of its icon, null for the default one. */
  icon: string | null
}

/** A setting of the identity left at its default, and why. */
export interface AppIdentityProblem {
  setting: string
  message: string
}

const DEFAULT_DISPLAY_NAME = 'AppSys Devtool'
const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*$/
const ICON_EXTENSIONS = ['.svg', '.png', '.jpg', '.jpeg', '.icns']

/**
 * Turns a display name into an identifier: lowercase, without accents, words joined by hyphens.
 * @param displayName The display name.
 * @returns The identifier, empty when the name holds no letter nor digit.
 */
function slugOf (displayName: string): string {
  return displayName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Gives how a configuration names and shows the devtool: `adt.displayName`, `adt.name` (by default the
 * identifier of the display name) and `adt.icon`, an invalid setting keeping its default.
 * @param config The merged configuration.
 * @returns The identity and the settings left at their default.
 */
export function resolveAppIdentity (config: RawConfig): { identity: AppIdentity, problems: AppIdentityProblem[] } {
  const adt = adtOf(config)
  const problems: AppIdentityProblem[] = []

  let displayName = DEFAULT_DISPLAY_NAME
  if (typeof adt.displayName === 'string' && adt.displayName.trim() && !adt.displayName.includes('/')) {
    displayName = adt.displayName.trim()
  } else if (adt.displayName !== undefined) {
    problems.push({ setting: 'adt.displayName', message: 'must be a text without /' })
  }

  let name = slugOf(displayName) || slugOf(DEFAULT_DISPLAY_NAME)
  if (typeof adt.name === 'string' && NAME_PATTERN.test(adt.name)) {
    name = adt.name
  } else if (adt.name !== undefined) {
    problems.push({ setting: 'adt.name', message: 'must hold lowercase letters, digits, - and _ only' })
  }

  let icon: string | null = null
  if (typeof adt.icon === 'string' && ICON_EXTENSIONS.includes(path.extname(adt.icon).toLowerCase())) {
    icon = adt.icon
  } else if (adt.icon !== undefined) {
    problems.push({ setting: 'adt.icon', message: `must be a ${ICON_EXTENSIONS.join(', ')} file` })
  }

  return { identity: { name, displayName, icon }, problems }
}

/**
 * Lists the default configuration files: the shared configuration of the configuration folder, then the personal
 * overrides.
 * @param folder The configuration folder.
 * @returns The configuration paths, in merge order.
 */
export function resolveDefaultConfigPaths (folder = resolveConfigFolder()): string[] {
  return [path.join(folder, 'config.yml'), path.join(folder, 'config.local.yml')]
}

/**
 * Loads and merges configuration files, each overriding the previous ones. Relative paths are resolved from the
 * directory of the first file, the configuration folder, but those of the sections, `sectionPath` for the sections
 * declaring none, resolved from the `workspace` of the merged configuration and left relative without one.
 * @param configPaths Paths of the configuration files; missing files are skipped.
 * @returns The merged configuration, the files loaded, the files each of them reads through its includes, the files
 * declaring each setting, and the personal override among the paths (`*.local.yml`, loaded last), null when none is given.
 */
export async function loadMergedConfig (configPaths = resolveDefaultConfigPaths()): Promise<{ config: RawConfig, loadedPaths: string[], includedPaths: Record<string, string[]>, sources: ConfigSources, localPath: string | null }> {
  const loadedPaths: string[] = []
  const includedPaths: Record<string, string[]> = {}
  const sources: ConfigSources = {}
  const result: RawConfig = {}
  const baseDirectory = configPaths.length ? path.dirname(path.resolve(resolveHomePath(configPaths[0]))) : process.cwd()
  const absolutePaths = configPaths.map(configPath => path.resolve(resolveHomePath(configPath)))

  for (const absolutePath of absolutePaths) {
    if (!(await pathExists(absolutePath))) {
      continue
    }

    const included: string[] = []
    mergeConfig(result, await loadConfigFile(absolutePath, baseDirectory, sources, included))
    loadedPaths.push(absolutePath)
    includedPaths[absolutePath] = included
  }
  resolveSectionPaths(result, typeof result.workspace === 'string' ? result.workspace : null)

  return {
    config: result,
    loadedPaths,
    includedPaths,
    sources,
    localPath: absolutePaths.filter(configPath => configPath.endsWith('.local.yml')).at(-1) ?? null
  }
}

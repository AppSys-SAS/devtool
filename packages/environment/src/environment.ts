import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { S3Client } from '@aws-sdk/client-s3'
import { mergeTransferGroups, OPEN_ACCESS, type TransferAccess, type TransferDirection, TransferGate, readTransferGroups } from './access.js'
import { ArchiveWriter, readArchive, type RecordHeader } from './archive.js'
import { BACKEND_IDLE_MS, DEVELOPER_ANSWER_MS, pathInside, PossiblyStoredError, type BackendContext, type BackendOptions, encrypted, EncryptionSecret, type EncryptionSettings, type EnvironmentBackend, readBackends, readEncryption, type RemoteFile, type TransferOptions, type TransferProgress } from './backends/index.js'
import { plainLengthOf } from './backends/encryption.js'
import { checkTar, createS3Client, objectsOfArchive, objectsOfTar, restoreBucket, type S3Options, snapshotBucket, snapshotBucketTar } from './buckets.js'
import { defaultEnvironmentFolder, localPathOf, removeEmptyFolders, scratchPath, TEMPORARY_NAME, TEMPORARY_SUFFIX, temporaryPathOf, withFileLock, writeLocalFile } from './directory.js'
import { databaseEngine, type DatabaseEngineName, isDatabaseEngineName } from './engines.js'
import { listRedisGroups, redisDatabaseName, redisRecordGroup, restoreRedis, snapshotRedis } from './redis.js'
import { readSyncJournal, type SyncRecord, writeSyncRecord } from './sync-journal.js'
import { type ConfigFormat, configFormatOf, countChoices, diffConfig, IgnoredKeys, type KeyChoice, type KeyDifference, mergeConfig } from './config-merge.js'

/** Path of the shared devtool configuration, the file declaring the environment. */
export const SHARED_CONFIG_PATH = 'devtool/config.yml'

/** Folder of the environment holding the locks of the transfers, which no item may use. */
const LOCKS_FOLDER = '.devtool-locks'

const MEDIA_TYPES: Record<string, string> = {
  '.yml': 'application/yaml',
  '.yaml': 'application/yaml',
  '.json': 'application/json',
  '.env': 'text/plain',
  '.gz': 'application/gzip'
}

/**
 * Raised when a transfer is cancelled while its file moves, nothing of the item being changed unless
 * the backend tells that it may have stored the file.
 */
export class TransferCancelledError extends Error {
  /** Whether the backend may have stored the file before the cancel, and may still keep it. */
  readonly possiblyStored: boolean

  /**
   * @param itemPath - The path of the item.
   * @param options - The error that ended the transfer, if any, telling whether the backend may have
   * stored the file.
   */
  constructor (itemPath: string, options?: ErrorOptions) {
    super(`${itemPath}: transfer cancelled`, options)
    this.name = 'TransferCancelledError'
    this.possiblyStored = options?.cause instanceof PossiblyStoredError
  }
}

/** What every item of the environment has. */
interface ItemBase {
  path: string
  /** The name of the backend storing it, null when the environment declares no backend. */
  backend: string | null
  /** The secret encrypting the file before it reaches its backend, null to send it as it is. */
  encryption: EncryptionSettings | null
  /** Who may pull and push it, its own groups replacing those of its backend. */
  groups: TransferAccess
}

/** Format of the archive of a database or a bucket: the framed archive of the devtool, or the format of the engine's own tools. */
export type ArchiveFormat = 'devtool' | 'native'

const ARCHIVE_FORMATS: ArchiveFormat[] = ['devtool', 'native']

/** A file of the environment: a configuration, a database archive, a bucket or a Redis database snapshot. */
export type EnvironmentItem
  = | ItemBase & { kind: 'file', ignore: IgnoredKeys | null }
    | ItemBase & { kind: 'database', engine: DatabaseEngineName, container: string, database: string | null, format: ArchiveFormat }
    | ItemBase & { kind: 'bucket', bucket: string, format: ArchiveFormat }
    | ItemBase & { kind: 'redis', url: string }

/** What the environment is made of, as declared in the `environment` section of the configuration. */
export interface EnvironmentOptions {
  /** The local folder mirroring the files of the backends. */
  folder: string
  /** Where the files are stored, in their declaration order. */
  backends: BackendOptions[]
  /** The backend of the items naming none, and of the shared configuration; null when none is declared. */
  defaultBackend: string | null
  /** What is synchronized with the backends. */
  items: EnvironmentItem[]
  /** The configuration files of the environment, synchronized or not. */
  configFiles: EnvironmentConfigFile[]
  /** The items pulled on their own, on a schedule or when the server starts. */
  autoPulls: EnvironmentAutoPull[]
  /** How the items are grouped where they are listed. */
  sections: EnvironmentSections
  s3: S3Options | null
}

/** How the items of the environment are grouped where they are listed, and the names of the groups. */
export interface EnvironmentSections {
  /** Groups by the first folder of the item paths, or by kind of item. */
  by: 'folder' | 'type'
  /** The name of a folder or a kind of item, in place of its default one. */
  names: ReadonlyMap<string, string>
}

const SECTION_MODES: EnvironmentSections['by'][] = ['folder', 'type']

const KIND_NAMES: Record<EnvironmentItem['kind'], string> = { file: 'Files', database: 'Databases', bucket: 'Buckets', redis: 'Redis databases' }

/** When an item of the environment is pulled on its own. */
export interface EnvironmentAutoPull {
  path: string
  /** Cron expression of its pulls, null for none. */
  cron: string | null
  /** Whether it is pulled when the server starts. */
  startup: boolean
}

/** A configuration file of the environment and how the configurations tab shows it. */
export interface EnvironmentConfigFile {
  path: string
  /** Whether the configurations tab lists it. */
  display: boolean
  /** Whether the configurations tab lists its personal `.local` override. */
  local: boolean
}

/** An item to transfer, whole or restricted to some tables of a database or key groups of a Redis database. */
export interface EnvironmentSelection {
  item: EnvironmentItem
  tables: string[] | null
  /** For a configuration file, the value to keep for each differing key; the whole file when missing. */
  keys?: KeyChoice[] | null
  /** Told the bytes of the item the backend moved, as it moves them. */
  onProgress?: TransferProgress
  /**
   * Abandons a pull or a push while its file moves, leaving the item as it was; once a pulled
   * archive is complete its restore runs to its end, and once a pushed file is stored the push ends.
   */
  signal?: AbortSignal
}

/** Outcome of the transfer of one item. */
export interface TransferResult {
  done: boolean
  detail: string
}

/** Size and last change of a copy of an item. */
export interface CopyInfo {
  /** Its size in bytes, null when its backend does not give it; a local copy always has one. */
  size: number | null
  updatedAt: Date
  /** For the copy of a backend, what changes whenever it is written. */
  version?: string
}

/** An item with its local copy and its copy on its backend. */
export interface DescribedItem {
  item: EnvironmentItem
  local: CopyInfo | null
  /** The copy of the backend, null when there is none, "unknown" when the backend cannot list its files. */
  remote: CopyInfo | null | 'unknown'
  /** Dates of both copies when they were last made equal, null when never recorded. */
  synced: SyncRecord | null
}

/**
 * Reads a record of the configuration.
 *
 * @param value - The raw value.
 * @returns The record, empty when the value is not one.
 */
function recordOf (value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/**
 * Reads a list of records of the configuration.
 *
 * @param value - The raw value.
 * @returns The records.
 */
function recordsOf (value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(recordOf) : []
}

/**
 * Reads when an item of the environment is pulled on its own, `pull: { cron, startup }`, an empty
 * or blank cron standing for none.
 *
 * @param path - The path of the item.
 * @param value - The raw `pull` setting.
 * @returns When it is pulled, null when it never is on its own.
 */
function readAutoPull (path: string, value: unknown): EnvironmentAutoPull | null {
  if (value === undefined) {
    return null
  }
  const pull = recordOf(value)
  if (pull !== value || (pull.cron !== undefined && typeof pull.cron !== 'string') || (pull.startup !== undefined && typeof pull.startup !== 'boolean')) {
    throw new Error(`invalid pull of ${path} in the environment: ${JSON.stringify(value)}`)
  }
  const cron = typeof pull.cron === 'string' && pull.cron.trim() !== '' ? pull.cron : null
  const startup = pull.startup === true
  return cron !== null || startup ? { path, cron, startup } : null
}

/**
 * Reads the keys a configuration file leaves out of its synchronization, `ignore: [<key pattern>]`.
 *
 * @param itemPath - The path of the file.
 * @param value - The raw `ignore` setting.
 * @returns The ignored keys, null when the file ignores none.
 */
function readIgnoredKeys (itemPath: string, value: unknown): IgnoredKeys | null {
  if (value === undefined) {
    return null
  }
  if (!Array.isArray(value) || !value.every(pattern => typeof pattern === 'string' && pattern !== '')) {
    throw new Error(`invalid ignore of ${itemPath} in the environment: must be a list of key paths, such as connections.*.lastUsedAt`)
  }
  if (!configFormatOf(itemPath)) {
    throw new Error(`invalid ignore of ${itemPath} in the environment: needs a YAML, JSON, TOML, XML or .env file`)
  }
  return value.length > 0 ? new IgnoredKeys(value) : null
}

/**
 * Reads the archive format of a database or a bucket, `format: devtool | native`.
 *
 * @param itemPath - The path of the item.
 * @param value - The raw `format` setting.
 * @returns The format, `devtool` when the setting is missing.
 */
function readFormat (itemPath: string, value: unknown): ArchiveFormat {
  if (value === undefined) {
    return 'devtool'
  }
  if (!ARCHIVE_FORMATS.includes(value as ArchiveFormat)) {
    throw new Error(`invalid format of ${itemPath} in the environment: must be ${ARCHIVE_FORMATS.join(' or ')}`)
  }
  return value as ArchiveFormat
}

/**
 * Reads how the items are grouped, `sections: { by: folder | type, names: { <folder or kind>: <name> } }`.
 *
 * @param value - The raw `sections` setting.
 * @returns The grouping, by folder with no name replaced when the setting is missing.
 */
function readSections (value: unknown): EnvironmentSections {
  const record = recordOf(value)
  const { by = 'folder', names = {} } = record
  const entries = Object.entries(recordOf(names))
  const invalid = (value !== undefined && record !== value)
    || Object.keys(record).some(key => key !== 'by' && key !== 'names')
    || !SECTION_MODES.includes(by as EnvironmentSections['by'])
    || recordOf(names) !== names
    || !entries.every(([, name]) => typeof name === 'string' && name.trim() !== '')
  if (invalid) {
    throw new Error(`invalid sections in the environment: ${JSON.stringify(value)}, only by and names are read, by must be ${SECTION_MODES.join(' or ')} and names map a folder or a kind of item to a name`)
  }
  return { by: by as EnvironmentSections['by'], names: new Map(entries as [string, string][]) }
}

/**
 * Names the group an item is listed in: its first folder, or its kind, unless the sections rename it.
 *
 * @param sections - How the items are grouped.
 * @param item - The item.
 * @returns The name of its group.
 */
export function sectionOf (sections: EnvironmentSections, item: EnvironmentItem): string {
  const key = sections.by === 'type' ? item.kind : item.path.split('/')[0]
  return sections.names.get(key) ?? (sections.by === 'type' ? KIND_NAMES[item.kind] : key)
}

/**
 * Gives the keys an item leaves out of its synchronization.
 *
 * @param item - The item.
 * @returns Its ignored keys, undefined when it ignores none.
 */
function ignoredKeysOf (item: EnvironmentItem): IgnoredKeys | undefined {
  return item.kind === 'file' ? item.ignore ?? undefined : undefined
}

/**
 * Reads the local copy of a configuration file as text.
 *
 * @param localPath - The path of the local copy.
 * @returns Its text.
 * @throws {Error} When there is no local copy to read.
 */
async function readLocalCopy (localPath: string): Promise<string> {
  return fs.readFile(localPath, 'utf-8').catch(() => {
    throw new Error(`no local file ${localPath}`)
  })
}

/**
 * Reads the `environment` section of the devtool configuration: its `backends`, its `folder` being the
 * parent of the configuration folder when it names none, its `sections`, each of its `files` a path or
 * `{ path, display, local, sync, pull, backend, ignore, groups }`, its databases, buckets and Redis databases taking a
 * `pull`, a `backend` and `groups` too, an item naming no backend using the default one.
 *
 * @param section - The raw section.
 * @returns The environment, or null when the section is missing.
 */
export function readEnvironmentOptions (section: unknown): EnvironmentOptions | null {
  if (typeof section !== 'object' || section === null) {
    return null
  }

  const record = recordOf(section)
  const { backends, defaultBackend, problems } = readBackends(record.backends)
  const fatal = problems.find(problem => problem.setting !== 'environment.backends' || !problem.message.startsWith('several'))
  if (fatal) {
    throw new Error(`invalid backend in the environment: ${fatal.setting} ${fatal.message}`)
  }
  const items: EnvironmentItem[] = []
  const configFiles: EnvironmentConfigFile[] = []
  const autoPulls: EnvironmentAutoPull[] = []
  const rules = recordsOf(record.encryption).map((rule, index) => {
    const paths = Array.isArray(rule.paths) && rule.paths.every(pattern => typeof pattern === 'string') ? rule.paths : null
    const { encryption, problems: encryptionProblems } = readEncryption({ key: rule.key, password: rule.password, prompt: rule.prompt }, `environment.encryption[${index}]`)
    if (paths === null || paths.length === 0 || encryption === null) {
      throw new Error(`invalid encryption rule in the environment: environment.encryption[${index}] needs paths and ${encryptionProblems[0]?.message ?? 'a secret'}`)
    }
    return { paths, encryption }
  })
  const encryptionOf = (itemPath: string, value: unknown): EncryptionSettings | null => {
    const { encryption, problems: encryptionProblems } = readEncryption(value, `${itemPath}.encryption`)
    if (encryptionProblems.length > 0) {
      throw new Error(`invalid encryption of ${itemPath} in the environment: ${encryptionProblems[0].message}`)
    }
    return encryption ?? rules.find(rule => rule.paths.some(pattern => path.matchesGlob(itemPath, pattern)))?.encryption ?? null
  }
  const backendOf = (itemPath: string, value: unknown): string | null => {
    if (value === undefined) {
      return defaultBackend
    }
    if (typeof value !== 'string' || !backends.some(backend => backend.slug === value)) {
      throw new Error(`${itemPath}: backend ${JSON.stringify(value)} is not declared in environment.backends`)
    }
    return value
  }
  const baseOf = (itemPath: string, entry: Record<string, unknown>): ItemBase => {
    const backend = backendOf(itemPath, entry.backend)
    const { groups, problems: groupProblems } = readTransferGroups(entry.groups)
    if (groupProblems.length > 0) {
      throw new Error(`invalid groups of ${itemPath} in the environment: ${groupProblems[0]}`)
    }
    const backendGroups = backends.find(candidate => candidate.slug === backend)?.groups ?? OPEN_ACCESS
    return { path: itemPath, backend, encryption: encryptionOf(itemPath, entry.encryption), groups: mergeTransferGroups(groups, backendGroups) }
  }
  const addItem = (item: EnvironmentItem, pull: unknown): void => {
    const canonical = canonicalBackendPath(item.path)
    if (canonical !== item.path) {
      throw new Error(`invalid path of ${item.path} in the environment: write it ${canonical}`)
    }
    const folded = foldedPath(item.path)
    if (item.path.split('/').some(segment => TEMPORARY_NAME.test(segment))) {
      throw new Error(`invalid path of ${item.path} in the environment: its name is the one of a temporary file of a transfer`)
    }
    if (folded === LOCKS_FOLDER || folded.startsWith(`${LOCKS_FOLDER}/`)) {
      throw new Error(`invalid path of ${item.path} in the environment: ${LOCKS_FOLDER} holds the locks of the transfers`)
    }
    const twin = items.find(other => foldedPath(other.path) === folded)
    if (twin?.path === item.path) {
      throw new Error(`${item.path} is declared twice in the environment`)
    }
    if (twin) {
      throw new Error(`${item.path} and ${twin.path} differ only by letter case, Unicode form or path spelling, which a backend or a disk may store as one file: declare one of them`)
    }
    items.push(item)
    const autoPull = readAutoPull(item.path, pull)
    if (autoPull) {
      autoPulls.push(autoPull)
    }
  }
  for (const file of Array.isArray(record.files) ? record.files : []) {
    const entry = typeof file === 'string' ? { path: file } : recordOf(file)
    const flags = [entry.display, entry.local, entry.sync]
    if (typeof entry.path !== 'string' || flags.some(flag => flag !== undefined && typeof flag !== 'boolean')) {
      throw new Error(`invalid file in the environment: ${JSON.stringify(file)}`)
    }
    configFiles.push({ path: entry.path, display: entry.display !== false, local: entry.local !== false })
    if (entry.sync !== false) {
      addItem({ kind: 'file', ...baseOf(entry.path, entry), ignore: readIgnoredKeys(entry.path, entry.ignore) }, entry.pull)
    }
  }
  for (const database of recordsOf(record.databases)) {
    const name = database.database
    if (typeof database.path !== 'string' || !isDatabaseEngineName(database.engine) || typeof database.container !== 'string' || (name !== undefined && (typeof name !== 'string' || name.trim() === ''))) {
      throw new Error(`invalid database in the environment: ${JSON.stringify(database)}`)
    }
    addItem({
      kind: 'database',
      ...baseOf(database.path, database),
      engine: database.engine,
      container: database.container,
      database: typeof name === 'string' ? name : null,
      format: readFormat(database.path, database.format)
    }, database.pull)
  }
  for (const bucket of recordsOf(record.buckets)) {
    if (typeof bucket.path !== 'string' || typeof bucket.bucket !== 'string') {
      throw new Error(`invalid bucket in the environment: ${JSON.stringify(bucket)}`)
    }
    addItem({ kind: 'bucket', ...baseOf(bucket.path, bucket), bucket: bucket.bucket, format: readFormat(bucket.path, bucket.format) }, bucket.pull)
  }
  for (const redis of recordsOf(record.redis)) {
    if (typeof redis.path !== 'string' || typeof redis.url !== 'string') {
      throw new Error(`invalid Redis database in the environment: ${JSON.stringify({ path: redis.path })}`)
    }
    addItem({ kind: 'redis', ...baseOf(redis.path, redis), url: redis.url }, redis.pull)
  }

  const s3 = recordOf(record.s3)
  return {
    folder: typeof record.folder === 'string' ? record.folder : defaultEnvironmentFolder(),
    backends,
    defaultBackend,
    items,
    configFiles,
    autoPulls,
    sections: readSections(record.sections),
    s3:
      typeof s3.endpoint === 'string' && typeof s3.accessKeyId === 'string' && typeof s3.secretAccessKey === 'string'
        ? { endpoint: s3.endpoint, accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey, region: typeof s3.region === 'string' ? s3.region : 'us-east-1' }
        : null
  }
}

/**
 * Reads targets given as `<path>`, `<path>:<table>,<table>` or `<path>:<key group>,<key group>`.
 *
 * @param options - The environment.
 * @param targets - The targets.
 * @returns The selections, every item when no target is given.
 */
export function parseTargets (options: EnvironmentOptions, targets: string[]): EnvironmentSelection[] {
  if (targets.length === 0) {
    return options.items.map(item => ({ item, tables: null }))
  }

  return targets.map(target => {
    const separator = target.indexOf(':')
    const itemPath = separator < 0 ? target : target.slice(0, separator)
    const item = options.items.find(candidate => candidate.path === itemPath)
    if (!item) {
      throw new Error(`${itemPath} is not part of the environment (${options.items.map(candidate => candidate.path).join(', ')})`)
    }

    if (separator < 0) {
      return { item, tables: null }
    }

    if (item.kind !== 'database' && item.kind !== 'redis') {
      throw new Error(`${itemPath} has no tables or key groups`)
    }

    const tables = target.slice(separator + 1).split(',').map(table => table.trim()).filter(table => table !== '')
    return { item, tables: tables.length > 0 ? tables : null }
  })
}

/**
 * Gives the canonical form of the path of a file in a backend, the one items are declared with.
 *
 * @param filePath - The path, possibly with `./`, a leading `/`, repeated or `..` segments.
 * @param written - The path as written, named when it leaves the backend.
 * @returns The canonical path.
 */
export function canonicalBackendPath (filePath: string, written = filePath): string {
  const canonical = pathInside(filePath)
  if (canonical === null || canonical === '') {
    throw new Error(`${written} is not a path inside the backend`)
  }
  return canonical
}

/**
 * Folds a path so that spellings a case-insensitive or normalizing store, or one taking backslashes
 * for separators, takes for one file are equal, in their canonical form; fails on a path leaving
 * the backend once read that way.
 *
 * @param filePath - The path.
 * @returns Its folded form.
 */
function foldedPath (filePath: string): string {
  return canonicalBackendPath(filePath.normalize('NFKD').toUpperCase().toLowerCase().replaceAll('\\', '/'), filePath)
}

/**
 * Finds the item a backend stores at a path. A path differing from the one of an item by its letter
 * case, Unicode form or path spelling only is refused, since a backend may store both as one file.
 *
 * @param items - The items of the environment.
 * @param backend - The name of the backend.
 * @param filePath - The path, in its canonical form.
 * @returns The item, null when the backend stores no item there.
 */
export function itemStoredAt (items: EnvironmentItem[], backend: string, filePath: string): EnvironmentItem | null {
  const stored = items.filter(item => item.backend === backend)
  const exact = stored.find(item => item.path === filePath)
  const alias = exact ? undefined : stored.find(item => foldedPath(item.path) === foldedPath(filePath))
  if (alias) {
    throw new Error(`${filePath} names the item ${alias.path} in another letter case, Unicode form or path spelling: write its path exactly`)
  }
  return exact ?? null
}

/**
 * Tells whether some tables of a database, or key groups of a Redis database, can be transferred
 * alone in a direction: never in a native archive pushed, nor in a native mariadb archive.
 *
 * @param item - The item.
 * @param direction - The direction.
 * @returns True when a part of the item can be chosen.
 */
export function transfersParts (item: EnvironmentItem, direction: TransferDirection): boolean {
  if (item.kind === 'redis') {
    return true
  }
  if (item.kind !== 'database') {
    return false
  }
  return item.format === 'devtool' || (direction === 'pull' && item.engine !== 'mariadb')
}

/**
 * Gives the shared devtool configuration as an item of the default backend.
 *
 * @param options - The environment.
 * @returns The item, null when the environment declares no backend.
 */
export function sharedConfigItem (options: EnvironmentOptions): EnvironmentItem | null {
  const backend = options.backends.find(candidate => candidate.slug === options.defaultBackend)
  return backend ? { kind: 'file', path: SHARED_CONFIG_PATH, backend: backend.slug, encryption: null, groups: backend.groups, ignore: null } : null
}

/**
 * Runs a task on the local copy of an item, such as a transfer or an edit, while no other task holds
 * it, in any process using the same environment folder; another one is refused until it ends. The
 * lock lives in that folder, named after the folded path of the item, so spellings a store takes for
 * one file share it.
 *
 * @param folder - The folder of the environment.
 * @param itemPath - The path of the item.
 * @param task - The task.
 * @returns What the task returns.
 */
export async function withItemLock<T> (folder: string, itemPath: string, task: () => Promise<T>): Promise<T> {
  const key = createHash('sha256').update(foldedPath(itemPath)).digest('hex')
  return withFileLock(path.join(folder, LOCKS_FOLDER, `${key}.lock`), itemPath, task)
}

/**
 * Lists the tables of the local database of an item, or the key groups of its local Redis database.
 *
 * @param item - The database or Redis item.
 * @returns The tables or key groups.
 */
export async function listTables (item: Extract<EnvironmentItem, { kind: 'database' | 'redis' }>): Promise<string[]> {
  return item.kind === 'redis' ? listRedisGroups(item.url) : databaseEngine(item.engine).listTables(item)
}

/**
 * Names the local database of an item, for the messages.
 *
 * @param item - The database item.
 * @returns Its container, followed by its database when the item names one.
 */
function databaseNameOf (item: Extract<EnvironmentItem, { kind: 'database' }>): string {
  return item.database === null ? item.container : `${item.container}/${item.database}`
}

/**
 * Tells whether pulling a selection overwrites local data.
 *
 * @param selection - The selection.
 * @returns True for databases, buckets and Redis databases.
 */
export function overwritesLocalData (selection: EnvironmentSelection): boolean {
  return selection.item.kind !== 'file'
}

/**
 * Gives the media type of a file of the environment.
 *
 * @param filePath - The path of the file.
 * @returns The media type.
 */
export function mediaTypeOf (filePath: string): string {
  const extension = path.extname(filePath)
  return MEDIA_TYPES[extension] ?? 'application/octet-stream'
}

/**
 * Refuses tables chosen in a native archive whose engine restores it whole only.
 *
 * @param item - The item.
 * @param tables - The tables chosen, null for the whole item.
 * @param action - What is done with the archive, for the error message.
 */
function assertWholeNative (item: EnvironmentItem, tables: string[] | null, action: string): void {
  if (item.kind === 'database' && tables !== null && !transfersParts(item, 'pull')) {
    throw new Error(`${item.path} is a native ${item.engine} archive: ${action} the whole database, its tables cannot be restored one by one`)
  }
}

/**
 * Follows the progress of one transfer for a listener: the bytes never go back and stay below the
 * total until the transfer ends, a total the backend does not give is the size it listed, an empty
 * file is told only once transferred, and nothing is told once the transfer is abandoned. Bytes
 * moving forward count as activity of the backend, which rests once it moved the whole file.
 */
class ProgressRelay {
  private _done = 0
  private _reported = 0

  /**
   * @param _onProgress - Told the progress.
   * @param _listedSize - The size the backend listed for the file, standing for a total it does not give.
   * @param _watch - Stops the transfer and is told the activity of the backend.
   */
  constructor (
    private readonly _onProgress: TransferProgress | undefined,
    private readonly _listedSize: number | null | undefined,
    private readonly _watch: ExchangeWatch
  ) {}

  /**
   * Takes a report of the backend.
   * @param done - The bytes moved.
   * @param total - The size of the file, null when the backend does not know it.
   */
  readonly report: TransferProgress = (done, total) => {
    if (this._watch.signal.aborted) {
      return
    }
    if (done > this._reported) {
      this._reported = done
      this._watch.touch()
    }
    if (total !== null && done >= total) {
      this._watch.rest()
    }
    const size = total ?? this._listedSize ?? null
    if (!this._onProgress || size === 0) {
      return
    }
    this._done = Math.max(this._done, size === null ? done : Math.min(done, size - 1))
    this._onProgress(this._done, size)
  }

  /**
   * Tells that the transfer ended.
   * @param size - The size of the file transferred.
   */
  end (size: number): void {
    if (!this._onProgress || this._watch.signal.aborted) {
      return
    }
    const whole = Math.max(size, this._done)
    this._onProgress(whole, whole)
  }
}

/** How a pull downloads the copy of an item. */
interface PullTransfer extends TransferOptions {
  /** The size the backend listed for the file, standing for the total when the backend does not know it. */
  listedSize?: number | null
}

/**
 * Waits for what a backend gives during a pull, giving up as soon as the pull is cancelled; what it
 * gives after that is released.
 *
 * @param itemPath - The path of the item pulled.
 * @param pending - What the backend is giving.
 * @param signal - Cancels the pull.
 * @param release - Releases what arrives once the wait is abandoned.
 * @returns What the backend gave.
 * @throws {TransferCancelledError} When the pull is cancelled first.
 */
async function settledUnlessCancelled<T> (itemPath: string, pending: Promise<T>, signal: AbortSignal | undefined, release: (value: T) => void = () => undefined): Promise<T> {
  if (!signal) {
    return pending
  }
  return new Promise((resolve, reject) => {
    /**
     * Gives up the wait, releasing whatever arrives later.
     */
    const abort = (): void => {
      pending.then(release, () => undefined)
      reject(new TransferCancelledError(itemPath))
    }
    if (signal.aborted) {
      abort()
      return
    }
    signal.addEventListener('abort', abort, { once: true })
    pending.finally(() => signal.removeEventListener('abort', abort)).then(resolve, reject)
  })
}

/** Stops an exchange with a backend and tells when it shows activity. */
interface ExchangeWatch {
  /** Stops the exchange, when its caller cancels it or the backend shows no activity for too long. */
  signal: AbortSignal
  /** Tells that the backend showed activity, starting the watch when it is not started yet. */
  touch: () => void
  /** Tells that the backend moved the whole file, its silence while it ends the exchange then stopping nothing. */
  rest: () => void
}

/**
 * Runs an exchange with a backend, stopping it when the backend shows no activity for a minute, unless
 * it bounds its exchanges itself, or when its caller cancels it. What the backend needs from the
 * developer, such as a password, is got first, outside any watch, within a few minutes. An exchange
 * that does not stop when told is abandoned, unless it must end before its caller goes on.
 *
 * @param backend - The backend.
 * @param itemPath - The item the exchange is for.
 * @param signal - Cancels the exchange.
 * @param exchange - The exchange, given its watch.
 * @param options - How the exchange is watched.
 * @param options.prepare - Whether the backend gets what it needs from the developer first.
 * @param options.watchAtOnce - Whether the watch starts at once rather than on the first activity.
 * @param options.abandon - Whether the exchange is abandoned once told to stop, rather than awaited.
 * @returns What the exchange gives.
 * @throws {TransferCancelledError} When the caller cancels the exchange first.
 * @throws {Error} When the exchange fails or the backend shows no activity for a minute.
 */
async function watched<T> (
  backend: EnvironmentBackend,
  itemPath: string,
  signal: AbortSignal | undefined,
  exchange: (watch: ExchangeWatch) => Promise<T>,
  { prepare = false, watchAtOnce = true, abandon = true }: { prepare?: boolean, watchAtOnce?: boolean, abandon?: boolean } = {}
): Promise<T> {
  if (prepare) {
    const answer = new AbortController()
    const late = setTimeout(() => {
      answer.abort(new Error('no answer'))
    }, DEVELOPER_ANSWER_MS)
    await settledUnlessCancelled(itemPath, backend.prepare?.() ?? Promise.resolve(), signal ? AbortSignal.any([signal, answer.signal]) : answer.signal).catch((error: unknown) => {
      throw !signal?.aborted && answer.signal.aborted ? new Error(`the backend did not get what it needs from the developer within ${DEVELOPER_ANSWER_MS / 60_000} minutes`, { cause: error }) : error
    }).finally(() => {
      clearTimeout(late)
    })
  }
  const idle = new AbortController()
  let timer: NodeJS.Timeout | undefined
  /**
   * Restarts the time the backend has to show activity, unless it bounds its exchanges itself.
   */
  const touch = (): void => {
    clearTimeout(timer)
    if (backend.boundsItself) {
      return
    }
    timer = setTimeout(() => {
      idle.abort(new Error('no activity'))
    }, BACKEND_IDLE_MS)
  }
  /**
   * Stops timing the backend until its next activity.
   */
  const rest = (): void => {
    clearTimeout(timer)
  }
  if (watchAtOnce) {
    touch()
  }
  const stop = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal
  try {
    const running = exchange({ signal: stop, touch, rest })
    return await (abandon ? settledUnlessCancelled(itemPath, running, stop) : running)
  } catch (error) {
    if (signal?.aborted) {
      throw error instanceof TransferCancelledError ? error : new TransferCancelledError(itemPath, { cause: error })
    }
    throw idle.signal.aborted ? new Error(`the backend showed no activity for ${BACKEND_IDLE_MS / 1000} s`, { cause: error }) : error
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Removes the temporary files transfers of an item write next to its local copy, which an earlier
 * transfer left when its process was stopped abruptly; only transfers of the item, holding its
 * lock, write them, under names holding a unique identifier that no other file takes.
 *
 * @param localPath - The local copy of the item.
 */
async function removeLeftovers (localPath: string): Promise<void> {
  const folder = path.dirname(localPath)
  const base = path.basename(localPath)
  const names = await fs.readdir(folder).catch(() => [])
  await Promise.all(names
    .filter(name => name.startsWith(base) && TEMPORARY_SUFFIX.test(name.slice(base.length)))
    .map(async name => fs.rm(path.join(folder, name), { force: true })))
}

/**
 * Lists the files of a backend, once it got what it needs from the developer, giving up when it
 * shows no activity for a minute or when its caller cancels the listing.
 *
 * @param backend - The backend.
 * @param itemPath - The item the listing is for.
 * @param signal - Cancels the listing.
 * @returns The files, or null when the backend cannot list them.
 * @throws {TransferCancelledError} When the caller cancels the listing first.
 * @throws {Error} When the backend fails or does not answer in time.
 */
async function listWatched (backend: EnvironmentBackend, itemPath: string, signal?: AbortSignal): Promise<RemoteFile[] | null> {
  return watched(backend, itemPath, signal, async ({ signal: stop }) => backend.list(stop), { prepare: true })
}

/**
 * Gives an item whose local data lives apart from its local copy: a database, a bucket or a Redis database.
 *
 * @param item - The item.
 * @param action - Restores the local data from the local copy, or removes that copy.
 * @returns The item.
 */
function holdingLocalData (item: EnvironmentItem, action: 'restore' | 'remove'): Exclude<EnvironmentItem, { kind: 'file' }> {
  if (item.kind === 'file') {
    throw new Error(`${item.path} is a file: its local copy is its data, ${action === 'restore' ? 'pull it instead' : 'there is no copy to remove apart from it'}`)
  }
  return item
}

/**
 * Checks that every requested table or key group exists.
 *
 * @param tables - The requested tables or key groups.
 * @param known - The tables or key groups found.
 * @param where - Where they were looked for.
 * @param parts - What is checked, for the error message.
 */
function assertKnownTables (tables: string[], known: Iterable<string>, where: string, parts = 'tables'): void {
  const knownTables = new Set(known)
  const unknown = tables.filter(table => !knownTables.has(table))
  if (unknown.length > 0) {
    throw new Error(`unknown ${parts} in ${where}: ${unknown.join(', ')}`)
  }
}

/**
 * The local environment of the developer, kept in sync with the files of its backends.
 */
export class Environment {
  private _s3: S3Client | null = null
  private readonly _encrypted = new Map<string, EnvironmentBackend>()
  private readonly _gate: TransferGate

  /**
   * @param _backends - The backends of the environment, by name.
   * @param _options - The environment.
   * @param _context - Reads the value blocks, asks the developer for the secrets of encrypted items and names the identity provider.
   */
  constructor (
    private readonly _backends: ReadonlyMap<string, EnvironmentBackend>,
    private readonly _options: EnvironmentOptions,
    private readonly _context: BackendContext
  ) {
    this._gate = new TransferGate(_context.auth)
  }

  /**
   * Explains why the developer may not transfer an item, or a file of a backend, in a direction.
   *
   * @param target - The item or the settings of the backend.
   * @param target.groups - Who may pull and push it.
   * @param direction - The direction.
   * @returns Why the transfer is refused, null when it is allowed.
   */
  async refusal ({ groups }: { groups: TransferAccess }, direction: TransferDirection): Promise<string | null> {
    return this._gate.refusal(groups[direction], direction)
  }

  /**
   * Fails when the developer may not transfer an item in a direction.
   *
   * @param item - The item.
   * @param direction - The direction.
   */
  private async assertAllowed (item: EnvironmentItem, direction: TransferDirection): Promise<void> {
    const refusal = await this.refusal(item, direction)
    if (refusal !== null) {
      throw new Error(`${item.path}: ${refusal}`)
    }
  }

  /**
   * Describes every item with its local copy and its copy on its backend. The local copies are
   * described even when a backend cannot be reached or does not answer within a minute, which only
   * hides the copies it stores.
   *
   * @returns The items, in their declaration order, and why the copies of a backend are unknown, by backend.
   */
  async describe (): Promise<{ items: DescribedItem[], errors: Record<string, string> }> {
    const errors: Record<string, string> = {}
    const listings = new Map<string | null, Map<string, CopyInfo> | null>()
    await Promise.all([...new Set(this._options.items.map(item => item.backend))].map(async slug => {
      try {
        const files = await listWatched(this.backendOf(slug), slug ?? 'environment')
        listings.set(slug, files && new Map(files.map(file => [file.path, { size: file.size, updatedAt: file.updatedAt, version: file.version }])))
      } catch (error) {
        errors[slug ?? 'environment'] = error instanceof Error ? error.message : String(error)
        listings.set(slug, null)
      }
    }))

    const journal = await readSyncJournal()
    const items = await Promise.all(
      this._options.items.map(async item => {
        const stat = await fs.stat(localPathOf(this._options.folder, item.path)).catch(() => null)
        const listing = listings.get(item.backend)
        const synced = journal.get(item.path) ?? null
        const remote = listing?.get(item.path) ?? null
        return {
          item,
          local: stat?.isFile() ? { size: stat.size, updatedAt: stat.mtime } : null,
          remote: listing ? remote && { ...remote, size: item.encryption && remote.size !== null ? plainLengthOf(remote.size) ?? remote.size : remote.size } : ('unknown' as const),
          synced: synced?.backend === undefined || synced.backend === item.backend ? synced : null
        }
      })
    )
    for (const described of items) {
      described.synced = await this.syncedIgnoringKeys(described)
    }
    return { items, errors }
  }

  /**
   * Records as synchronized a configuration file whose copies changed since their last
   * synchronization but differ only by its ignored keys. The new record is given even when the
   * journal cannot be written at once, the next description trying again.
   *
   * @param described - The item with its copies.
   * @returns Its synchronization record, the new one when both copies are found equal.
   */
  private async syncedIgnoringKeys ({ item, local, remote, synced }: DescribedItem): Promise<SyncRecord | null> {
    if (!ignoredKeysOf(item) || !local || !remote || remote === 'unknown') {
      return synced
    }
    const remoteVersion = remote.version ?? remote.updatedAt.toISOString()
    if (synced?.localUpdatedAt.getTime() === local.updatedAt.getTime() && (synced.remoteVersion ?? synced.remoteUpdatedAt.toISOString()) === remoteVersion) {
      return synced
    }
    const differences = await this.diffKeys(item).catch(() => null)
    if (differences === null || differences.length > 0) {
      return synced
    }

    const record = { localUpdatedAt: local.updatedAt, remoteUpdatedAt: remote.updatedAt, backend: item.backend ?? undefined, remoteVersion }
    await writeSyncRecord(item.path, record, 0).catch(() => undefined)
    return record
  }

  /**
   * Replaces the local data an item holds by the copy of its backend, then its local copy once that
   * data is restored: a restore that fails leaves the local copy and its synchronization record as
   * they were. The item is recorded as synchronized only when the copy of the backend did not change
   * during the pull; a record that cannot be written is reported in the result. One transfer of an
   * item runs at a time, across processes.
   *
   * @param selection - The item, the tables or key groups to restore, or the keys to take for a configuration file.
   * @returns What was done.
   */
  async pull (selection: EnvironmentSelection): Promise<TransferResult> {
    await this.assertAllowed(selection.item, 'pull')
    return this.locked(selection.item, async () => this.pullItem(selection))
  }

  /**
   * Sends the local copy of an item to its backend, after dumping the local data it holds. For some
   * tables of a database, only their rows are replaced in the stored archive. A push cancelled before
   * its file is stored leaves the copy of the backend and the local copy as they were. One transfer
   * of an item runs at a time, across processes.
   *
   * @param selection - The item, the tables or key groups to dump, or the keys to send for a configuration file.
   * @returns What was done.
   */
  async push (selection: EnvironmentSelection): Promise<TransferResult> {
    await this.assertAllowed(selection.item, 'push')
    return this.locked(selection.item, async () => this.pushItem(selection))
  }

  /**
   * Restores the local data of a database, a bucket or a Redis item from its local copy, without
   * reaching its backend; the local copy and its synchronization record stay as they are.
   *
   * @param selection - The item, and the tables or key groups to restore.
   * @returns What was done, not done when the item has no local copy.
   */
  async restoreLocal (selection: EnvironmentSelection): Promise<TransferResult> {
    const { tables } = selection
    const item = holdingLocalData(selection.item, 'restore')
    assertWholeNative(item, tables, 'restore')
    return this.locked(item, async () => {
      const localPath = localPathOf(this._options.folder, item.path)
      if (!(await fs.stat(localPath).then(stat => stat.isFile(), () => false))) {
        return { done: false, detail: 'no local copy, pull it first' }
      }
      return this.restoreArchive(item, localPath, tables)
    })
  }

  /**
   * Removes the local copy of a database, a bucket or a Redis item, whose data stays restored; its
   * synchronization record is kept, so the item reads as synchronized as long as its backend copy
   * does not change. A missing copy counts as removed.
   *
   * @param selection - The item.
   * @returns What was done.
   */
  async removeLocalCopy (selection: EnvironmentSelection): Promise<TransferResult> {
    const item = holdingLocalData(selection.item, 'remove')
    return this.locked(item, async () => {
      const localPath = localPathOf(this._options.folder, item.path)
      await fs.rm(localPath, { force: true })
      return { done: true, detail: `${localPath} removed` }
    })
  }

  /**
   * Runs a transfer of an item while nothing else holds it (see {@link withItemLock}), the temporary
   * files an earlier transfer of the item left, when its process was stopped abruptly, removed first.
   *
   * @param item - The item.
   * @param transfer - The transfer.
   * @returns What the transfer did.
   */
  private async locked (item: EnvironmentItem, transfer: () => Promise<TransferResult>): Promise<TransferResult> {
    return withItemLock(this._options.folder, item.path, async () => {
      await removeLeftovers(localPathOf(this._options.folder, item.path))
      return transfer()
    })
  }

  /**
   * Pulls an item, once its transfer is locked.
   *
   * @param selection - The item, the tables or key groups to restore, or the keys to take for a configuration file.
   * @returns What was done.
   */
  private async pullItem (selection: EnvironmentSelection): Promise<TransferResult> {
    const { item, tables, onProgress, signal } = selection
    const localPath = localPathOf(this._options.folder, item.path)
    assertWholeNative(item, tables, 'pull')
    let listingError: string | undefined
    const files = await listWatched(this.backendFor(item), item.path, signal).catch((error: unknown) => {
      if (error instanceof TransferCancelledError) {
        throw error
      }
      listingError = error instanceof Error ? error.message : String(error)
      return undefined
    })
    const pulled = files && (files.find(file => file.path === item.path) ?? undefined)
    const transfer = { onProgress, signal, listedSize: pulled?.size }
    if (item.kind === 'file') {
      if (selection.keys || await this.mergesWhole(item, listingError === undefined ? files : null, signal)) {
        return this.pullKeys(item, selection.keys ?? null, pulled, transfer, listingError)
      }
      const downloadedPath = temporaryPathOf(localPath, 'pull')
      let created: string | undefined
      let placed = false
      try {
        const downloaded = await this.download(item, downloadedPath, transfer)
        if (!downloaded) {
          return { done: false, detail: `absent from ${item.backend}` }
        }
        created = downloaded.created
        await this.placeLocal(async () => {
          if (signal?.aborted) {
            throw new TransferCancelledError(item.path)
          }
          await fs.rename(downloadedPath, localPath)
          placed = true
        })
      } finally {
        await fs.rm(downloadedPath, { force: true })
        if (!placed && created !== undefined) {
          await removeEmptyFolders(path.dirname(localPath), created)
        }
      }
      return this.completed({ done: true, detail: localPath }, async () => this.recordPulled(item, pulled, listingError))
    }

    const pulledPath = temporaryPathOf(localPath, 'pull')
    try {
      if (!(await this.download(item, pulledPath, transfer))) {
        return { done: false, detail: `absent from ${item.backend}` }
      }
      if (signal?.aborted) {
        throw new TransferCancelledError(item.path)
      }
      const result = await this.restoreArchive(item, pulledPath, tables)
      return await this.completed(result, async () => {
        await this.placeLocal(async () => fs.rename(pulledPath, localPath))
        await this.recordPulled(item, pulled, listingError)
      })
    } finally {
      await fs.rm(pulledPath, { force: true })
    }
  }

  /**
   * Places a local copy once it is ready, through {@link BackendContext.placeLocal} when given.
   *
   * @param place - Moves or writes the copy to where it belongs.
   * @returns What `place` returns.
   */
  private async placeLocal<T> (place: () => Promise<T>): Promise<T> {
    return this._context.placeLocal ? this._context.placeLocal(place) : place()
  }

  /**
   * Ends a transfer whose file is already stored or restored: what fails then is told in its
   * result, which stays done, the item being left unrecorded as synchronized.
   *
   * @param result - What the transfer did.
   * @param bookkeeping - What follows the transfer, such as recording it as synchronized.
   * @returns What the transfer did.
   */
  private async completed (result: TransferResult, bookkeeping: () => Promise<void>): Promise<TransferResult> {
    try {
      await bookkeeping()
      return result
    } catch (error) {
      return { ...result, detail: `${result.detail}, not recorded as synchronized: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  /**
   * Records a pulled item as synchronized when the copy of its backend listed before the pull is
   * known and still the same; a backend listing nothing records nothing.
   *
   * @param item - The item.
   * @param pulled - The copy of the backend listed before the pull, null when the backend lists
   * nothing, undefined when the listing failed or did not hold the item.
   * @param listingError - Why the listing failed, when it did.
   * @throws {Error} When the copy listed before the pull is unknown or changed since.
   */
  private async recordPulled (item: EnvironmentItem, pulled: RemoteFile | null | undefined, listingError?: string): Promise<void> {
    if (pulled === null) {
      return
    }
    if (pulled === undefined) {
      throw new Error(`the copy of ${item.backend} could not be listed before the pull${listingError === undefined ? '' : ` (${listingError})`}: pull again`)
    }
    await this.recordSync(item, pulled)
  }

  /**
   * Gives the copy of an item its backend lists.
   *
   * @param item - The item.
   * @returns The copy, undefined when the backend lists none.
   */
  private async remoteCopy (item: EnvironmentItem): Promise<RemoteFile | undefined> {
    return (await listWatched(this.backendFor(item), item.path))?.find(file => file.path === item.path)
  }

  /**
   * Replaces the local data of an item by an archive of it. An archive of the devtool is read whole
   * first, so a truncated or corrupted one, or one missing a requested table or key group, changes
   * nothing.
   *
   * @param item - The database, bucket or Redis item.
   * @param archivePath - The archive, which nothing else reads or writes.
   * @param tables - The tables or key groups to restore, or null for the whole item.
   * @returns What was done.
   */
  private async restoreArchive (item: Exclude<EnvironmentItem, { kind: 'file' }>, archivePath: string, tables: string[] | null): Promise<TransferResult> {
    if (item.kind === 'bucket' && item.format === 'devtool') {
      for await (const { body } of objectsOfArchive(readArchive(archivePath))) {
        for await (const chunk of body) {
          void chunk
        }
      }
    } else if (item.kind === 'redis' || item.format === 'devtool') {
      const archived = new Set<string>()
      let first = true
      for await (const { header, body } of readArchive(archivePath)) {
        const part = item.kind === 'redis' ? redisRecordGroup(header) : header.type === 'table' && typeof header.name === 'string' ? header.name : null
        if (item.kind === 'redis' && (first ? header.type !== 'redis' : part === null)) {
          throw new Error(first ? `${item.path} is not a Redis archive` : 'not a Redis snapshot')
        }
        first = false
        if (part !== null) {
          archived.add(part)
        }
        for await (const chunk of body) {
          void chunk
        }
      }
      if (tables !== null) {
        assertKnownTables(tables, archived, item.path, item.kind === 'redis' ? 'key groups' : 'tables')
      }
    }
    if (item.kind === 'bucket' && item.format === 'native') {
      return this.restoreBucketTar(item, archivePath)
    }

    if (item.kind === 'bucket') {
      const count = await restoreBucket(this.s3(), item.bucket, objectsOfArchive(readArchive(archivePath)))
      return { done: true, detail: `${count} objects restored in ${item.bucket}` }
    }

    if (item.kind === 'redis') {
      const records = readArchive(archivePath)
      const first = await records.next()
      if (first.done || first.value.header.type !== 'redis') {
        throw new Error(`${item.path} is not a Redis archive`)
      }

      const count = await restoreRedis(item.url, records, tables)
      return {
        done: true,
        detail: tables === null ? `${count} keys restored in Redis ${redisDatabaseName(item.url)}` : `key groups restored: ${tables.join(', ')} (${count} keys)`
      }
    }

    return item.format === 'native' ? this.restoreNative(item, archivePath, tables) : this.restoreDatabase(item, archivePath, tables)
  }

  /**
   * Replaces the objects of a bucket by those of a tar.gz archive, read whole first so that a
   * truncated or corrupted archive leaves the bucket untouched.
   *
   * @param item - The bucket item.
   * @param archivePath - The archive.
   * @returns What was done.
   */
  private async restoreBucketTar (item: Extract<EnvironmentItem, { kind: 'bucket' }>, archivePath: string): Promise<TransferResult> {
    await checkTar(createReadStream(archivePath)).catch((error: unknown) => {
      throw new Error(`${item.path} is not a complete tar.gz archive: ${error instanceof Error ? error.message : String(error)}`)
    })
    const count = await restoreBucket(this.s3(), item.bucket, objectsOfTar(createReadStream(archivePath)))
    return { done: true, detail: `${count} objects restored in ${item.bucket}` }
  }

  /**
   * Restores a local database from an archive of the devtool.
   *
   * @param item - The database item.
   * @param localPath - The archive.
   * @param tables - The tables to restore, or null for the whole database.
   * @returns What was done.
   */
  private async restoreDatabase (item: Extract<EnvironmentItem, { kind: 'database' }>, localPath: string, tables: string[] | null): Promise<TransferResult> {
    const engine = databaseEngine(item.engine)
    const records = readArchive(localPath)
    const first = await records.next()
    if (first.done || first.value.header.type !== 'database' || first.value.header.engine !== item.engine) {
      throw new Error(`${item.path} is not a ${item.engine} archive`)
    }

    if (tables === null) {
      await engine.reset(item)
    } else {
      assertKnownTables(tables, await engine.listTables(item), databaseNameOf(item))
    }

    const restored: string[] = []
    for await (const { header, body } of records) {
      if (header.type === 'schema' && tables === null) {
        await engine.importSchema(item, body)
      } else if (header.type === 'table' && typeof header.name === 'string' && (tables === null || tables.includes(header.name))) {
        await engine.importTable(item, header.name, body, tables !== null)
        restored.push(header.name)
      }
    }
    await engine.finish(item)

    return { done: true, detail: tables === null ? `database restored (${restored.length} tables)` : `tables restored: ${restored.join(', ')}` }
  }

  /**
   * Restores a local database from an archive of the engine's own tools; an archive the engine
   * refuses, being of another engine, truncated or corrupted, leaves the database as it was. What
   * could not be cleaned up once the database was restored is reported with what was done.
   *
   * @param item - The database item.
   * @param archivePath - The archive.
   * @param tables - The tables to restore, or null for the whole database.
   * @returns What was done.
   */
  private async restoreNative (item: Extract<EnvironmentItem, { kind: 'database' }>, archivePath: string, tables: string[] | null): Promise<TransferResult> {
    const engine = databaseEngine(item.engine)
    if (tables !== null) {
      assertKnownTables(tables, await engine.listTables(item), databaseNameOf(item))
    }
    const leftover = await engine.restoreNative(item, archivePath, tables)

    const detail = tables === null ? `database restored in ${databaseNameOf(item)}` : `tables restored: ${tables.join(', ')}`
    return { done: true, detail: leftover === null ? detail : `${detail}, but ${leftover}` }
  }

  /**
   * Pushes an item, once its transfer is locked; the dump of its local data replaces its local copy
   * only once sent, so a push that fails leaves the local copy as it was.
   *
   * @param selection - The item, the tables or key groups to dump, or the keys to send for a configuration file.
   * @returns What was done.
   */
  private async pushItem (selection: EnvironmentSelection): Promise<TransferResult> {
    const { item, tables, onProgress, signal } = selection
    const localPath = localPathOf(this._options.folder, item.path)
    if (item.kind === 'file') {
      const merged = selection.keys || await this.mergesWhole(item, undefined, signal) ? await this.pushKeys(item, selection.keys ?? null, onProgress, signal) : null
      if (merged) {
        return merged
      }
      if (!(await fs.stat(localPath).then(stat => stat.isFile(), () => false))) {
        return { done: false, detail: `no local file ${localPath}` }
      }
      await this.upload(item, localPath, onProgress, signal)
      return this.completed({ done: true, detail: localPath }, async () => this.recordSync(item))
    }
    if (item.kind === 'database' && item.format === 'native' && tables !== null) {
      throw new Error(`${item.path} is a native archive: push the whole database, its tables cannot be replaced one by one`)
    }

    const pushedPath = temporaryPathOf(localPath, 'push')
    try {
      const detail = await this.dumpLocalData(item, tables, pushedPath, signal).catch((error: unknown) => {
        throw signal?.aborted && !(error instanceof TransferCancelledError) ? new TransferCancelledError(item.path, { cause: error }) : error
      })
      await this.upload(item, pushedPath, onProgress, signal)
      return await this.completed({ done: true, detail }, async () => {
        await this.placeLocal(async () => fs.rename(pushedPath, localPath))
        await this.recordSync(item)
      })
    } finally {
      await fs.rm(pushedPath, { force: true })
    }
  }

  /**
   * Dumps the local data of an item into an archive.
   *
   * @param item - The database, bucket or Redis item.
   * @param tables - The tables or key groups to dump, or null for the whole item.
   * @param archivePath - The archive to write.
   * @param signal - Cancels the dump, and the download of the copy of the backend some tables or key
   * groups replace.
   * @returns What was dumped.
   */
  private async dumpLocalData (item: Exclude<EnvironmentItem, { kind: 'file' }>, tables: string[] | null, archivePath: string, signal?: AbortSignal): Promise<string> {
    if (item.kind === 'database' && item.format === 'native') {
      await writeLocalFile(archivePath, databaseEngine(item.engine).dumpNative(item, signal), signal)
      return `database dumped from ${databaseNameOf(item)}`
    }
    if (item.kind === 'database') {
      return this.writeLocal(archivePath, archive => this.dumpDatabase(item, tables, archive, signal), signal)
    }
    if (item.kind === 'bucket' && item.format === 'native') {
      return `${await snapshotBucketTar(this.s3(), item.bucket, archivePath, signal)} objects of ${item.bucket}`
    }
    if (item.kind === 'bucket') {
      return this.writeLocal(archivePath, async archive => `${await snapshotBucket(this.s3(), item.bucket, archive, signal)} objects of ${item.bucket}`, signal)
    }
    return this.writeLocal(archivePath, archive => this.dumpRedis(item, tables, archive, signal), signal)
  }

  /**
   * Lists the keys whose values differ between the local copy of a configuration file and the copy of its backend.
   *
   * @param item - The file item.
   * @returns The differing keys.
   */
  async diffKeys (item: EnvironmentItem): Promise<KeyDifference[]> {
    const copies = await this.readBothCopies(item)
    if (!copies) {
      throw new Error(`${item.path} is not on ${item.backend}`)
    }
    return diffConfig(copies.format, copies.local, copies.remote, ignoredKeysOf(item))
  }

  /**
   * Tells whether a whole configuration file is transferred key by key, to keep the values of its
   * ignored keys: when it ignores some, has a local copy, and its backend lists a copy of it or
   * cannot list its files, a listing that fails counting as one the backend cannot give.
   *
   * @param item - The file item.
   * @param files - The files its backend listed, null when it cannot list them, listed when not given.
   * @param signal - Cancels the transfer waiting for that listing.
   * @returns True when it is merged key by key.
   */
  private async mergesWhole (item: EnvironmentItem, files?: RemoteFile[] | null, signal?: AbortSignal): Promise<boolean> {
    if (!ignoredKeysOf(item) || !(await fs.stat(localPathOf(this._options.folder, item.path)).then(stat => stat.isFile(), () => false))) {
      return false
    }
    const listed = files !== undefined
      ? files
      : await listWatched(this.backendFor(item), item.path, signal).catch((error: unknown) => {
          if (error instanceof TransferCancelledError) {
            throw error
          }
          return null
        })
    return listed === null || listed.some(file => file.path === item.path)
  }

  /**
   * Writes in the local copy of a configuration file the values of its backend chosen for its
   * differing keys, the local copy keeping the values of its ignored keys; the local copy is read
   * and merged once its placement starts, so that what was written in it meanwhile is kept.
   *
   * @param item - The file item.
   * @param keys - The value to keep for each differing key, null to take every value of the backend.
   * @param pulled - The copy of the backend listed before it was read, null when the backend lists
   * nothing, undefined when the listing failed or did not hold the item.
   * @param options - Follows the download of the copy of the backend, and abandons the pull, the
   * local copy then left as it was.
   * @param listingError - Why the listing before the pull failed, when it did.
   * @returns What was done, not done when the backend holds no copy.
   */
  private async pullKeys (item: EnvironmentItem, keys: KeyChoice[] | null, pulled: RemoteFile | null | undefined, options: PullTransfer, listingError?: string): Promise<TransferResult> {
    const copies = await this.readBothCopies(item, options)
    if (!copies) {
      return { done: false, detail: `absent from ${item.backend}` }
    }
    const { format, remote } = copies
    const ignored = ignoredKeysOf(item)
    const localPath = localPathOf(this._options.folder, item.path)
    const { differences, choices, merged } = await this.placeLocal(async () => {
      const local = await readLocalCopy(localPath)
      const found = diffConfig(format, local, remote, ignored)
      const chosen = keys ?? found.map(difference => ({ path: difference.path, side: 'remote' as const }))
      const text = mergeConfig(format, local, 'local', found, chosen, ignored)
      await writeLocalFile(localPath, text, options.signal)
      return { differences: found, choices: chosen, merged: text }
    }).catch((error: unknown) => {
      throw options.signal?.aborted ? new TransferCancelledError(item.path, { cause: error }) : error
    })

    const counts = countChoices(differences, choices, 'local')
    const result = { done: true, detail: `keys merged: ${counts.remote} from ${item.backend}, ${counts.local} kept local` }
    return diffConfig(format, merged, remote, ignored).length === 0 ? this.completed(result, async () => this.recordPulled(item, pulled, listingError)) : result
  }

  /**
   * Sends to its backend the copy of a configuration file with the local values chosen for its
   * differing keys, the copy of the backend keeping the values of its ignored keys, leaving the
   * local copy as it is.
   *
   * @param item - The file item.
   * @param keys - The value to keep for each differing key, null to send every local value.
   * @param onProgress - Told the bytes of the merged copy sent to the backend.
   * @param signal - Cancels the push until the merged copy is stored.
   * @returns What was done, null when the backend holds no copy to merge with.
   */
  private async pushKeys (item: EnvironmentItem, keys: KeyChoice[] | null, onProgress?: TransferProgress, signal?: AbortSignal): Promise<TransferResult | null> {
    const copies = await this.readBothCopies(item, { signal })
    if (!copies) {
      return null
    }
    const { format, local, remote } = copies
    const ignored = ignoredKeysOf(item)
    const differences = diffConfig(format, local, remote, ignored)
    const choices = keys ?? differences.map(difference => ({ path: difference.path, side: 'local' as const }))
    const merged = mergeConfig(format, remote, 'remote', differences, choices, ignored)
    const mergedPath = temporaryPathOf(localPathOf(this._options.folder, item.path), 'merged')
    try {
      await fs.writeFile(mergedPath, merged, { mode: 0o600 })
      await this.upload(item, mergedPath, onProgress, signal)
    } finally {
      await fs.rm(mergedPath, { force: true })
    }

    const counts = countChoices(differences, choices, 'remote')
    const result = { done: true, detail: `keys merged: ${counts.local} from local, ${counts.remote} kept on ${item.backend}` }
    return diffConfig(format, local, merged, ignored).length === 0 ? this.completed(result, async () => this.recordSync(item)) : result
  }

  /**
   * Reads the local copy of a configuration file and the copy of its backend, without replacing the
   * local one; a backend that sends nothing of its copy for a minute fails the reading.
   *
   * @param item - The file item.
   * @param options - Follows the download of the copy of the backend, and abandons it.
   * @returns Its format and both texts, null when the backend holds no copy.
   */
  private async readBothCopies (item: EnvironmentItem, options: PullTransfer = {}): Promise<{ format: ConfigFormat, local: string, remote: string } | null> {
    const format = configFormatOf(item.path)
    if (!format) {
      throw new Error(`${item.path} cannot be merged key by key: YAML, JSON, TOML, XML and .env files only`)
    }

    const localPath = localPathOf(this._options.folder, item.path)
    const remotePath = await scratchPath(this._context.cacheDir, 'remote')
    try {
      if (!(await this.download(item, remotePath, options))) {
        return null
      }

      return { format, local: await readLocalCopy(localPath), remote: await fs.readFile(remotePath, 'utf-8') }
    } finally {
      await fs.rm(remotePath, { force: true })
    }
  }

  /**
   * Records in the synchronization journal both copies of an item, now equal, so a later change on
   * either side shows; neither copy is touched. Fails, recording nothing, when the copy of the
   * backend is no longer the one that was pulled.
   *
   * @param item - The item.
   * @param pulled - The copy of the backend that was pulled, undefined when unknown.
   */
  private async recordSync (item: EnvironmentItem, pulled?: RemoteFile): Promise<void> {
    const remote = await this.remoteCopy(item)
    if (pulled !== undefined && remote?.version !== pulled.version) {
      throw new Error(`the copy of ${item.backend} changed during the pull: pull again`)
    }
    const local = await fs.stat(localPathOf(this._options.folder, item.path)).catch(() => null)
    if (remote && local) {
      await writeSyncRecord(item.path, { localUpdatedAt: local.mtime, remoteUpdatedAt: remote.updatedAt, backend: item.backend ?? undefined, remoteVersion: remote.version })
    }
  }

  /**
   * Writes an archive of a local database: its schema and the rows of every table, or the stored
   * archive with the rows of some tables replaced.
   *
   * @param item - The database item.
   * @param tables - The tables to dump, or null for the whole database.
   * @param archive - The archive being written.
   * @param signal - Cancels the dump and the download of the stored archive.
   * @returns What was dumped.
   */
  private async dumpDatabase (item: Extract<EnvironmentItem, { kind: 'database' }>, tables: string[] | null, archive: ArchiveWriter, signal?: AbortSignal): Promise<string> {
    const engine = databaseEngine(item.engine)
    const localTables = await engine.listTables(item, signal)
    if (tables === null) {
      await archive.add({ type: 'database', engine: item.engine })
      await archive.add({ type: 'schema' }, engine.dumpSchema(item, signal))
      for (const table of localTables) {
        await archive.add({ type: 'table', name: table }, engine.dumpTable(item, table, signal))
      }
      return `database dumped (${localTables.length} tables)`
    }

    assertKnownTables(tables, localTables, databaseNameOf(item))
    await this.copyBase(item, archive, header => header.type !== 'table' || typeof header.name !== 'string' || !tables.includes(header.name), signal)
    for (const table of tables) {
      await archive.add({ type: 'table', name: table }, engine.dumpTable(item, table, signal))
    }

    return `tables dumped: ${tables.join(', ')}`
  }

  /**
   * Writes an archive of a local Redis database: every key, or the stored archive with the keys of
   * some groups replaced.
   *
   * @param item - The Redis item.
   * @param groups - The key groups to dump, or null for the whole database.
   * @param archive - The archive being written.
   * @param signal - Cancels the dump and the download of the stored archive.
   * @returns What was dumped.
   */
  private async dumpRedis (item: Extract<EnvironmentItem, { kind: 'redis' }>, groups: string[] | null, archive: ArchiveWriter, signal?: AbortSignal): Promise<string> {
    if (groups === null) {
      await archive.add({ type: 'redis' })
      return `${await snapshotRedis(item.url, archive, null, signal)} keys of Redis ${redisDatabaseName(item.url)}`
    }

    assertKnownTables(groups, await listRedisGroups(item.url, signal), redisDatabaseName(item.url), 'key groups')
    await this.copyBase(item, archive, header => {
      const group = redisRecordGroup(header)
      return group === null || !groups.includes(group)
    }, signal)
    const count = await snapshotRedis(item.url, archive, groups, signal)

    return `key groups dumped: ${groups.join(', ')} (${count} keys)`
  }

  /**
   * Copies to an archive the records of the copy of an item on its backend that are kept.
   *
   * @param item - The item.
   * @param archive - The archive being written.
   * @param keep - Tells whether a record of the copy of the backend is kept.
   * @param signal - Cancels the download of the copy of the backend.
   */
  private async copyBase (item: EnvironmentItem, archive: ArchiveWriter, keep: (header: RecordHeader) => boolean, signal?: AbortSignal): Promise<void> {
    const basePath = temporaryPathOf(localPathOf(this._options.folder, item.path), 'base')
    try {
      if (!(await this.download(item, basePath, { signal }))) {
        throw new Error(`${item.path} is not on ${item.backend} yet: push the whole item first`)
      }

      for await (const { header, body } of readArchive(basePath)) {
        if (keep(header)) {
          await archive.add(header, body)
        }
      }
    } finally {
      await fs.rm(basePath, { force: true })
    }
  }

  /**
   * Writes an archive to a local file, replaced only once the archive is complete.
   *
   * @param localPath - The local file.
   * @param fill - Writes the records of the archive.
   * @param signal - Abandons the archive, leaving the file as it was.
   * @returns What `fill` reports.
   */
  private async writeLocal (localPath: string, fill: (archive: ArchiveWriter) => Promise<string>, signal?: AbortSignal): Promise<string> {
    await fs.mkdir(path.dirname(localPath), { recursive: true, mode: 0o700 })
    const partialPath = temporaryPathOf(localPath, 'part')
    const archive = new ArchiveWriter(partialPath, signal)
    try {
      const detail = await fill(archive)
      await archive.close()
      await fs.rename(partialPath, localPath)
      return detail
    } catch (error) {
      archive.abort()
      throw error
    } finally {
      await fs.rm(partialPath, { force: true })
    }
  }

  /**
   * Downloads the copy of an item on its backend to a local file, replaced only once the download is
   * complete, when the groups of the developer let them pull the item.
   *
   * @param item - The item.
   * @param localPath - The local file, its mirror in the environment directory by default.
   * @param options - Follows the bytes received, the whole file being told only once written (see
   * {@link ProgressRelay}), and abandons the download, the local file left as it was and a
   * {@link TransferCancelledError} raised. The download stops when the backend sends nothing for a
   * minute.
   * @returns Null when the backend has no such file, else the highest folder created for the local file, undefined
   * when its folder existed.
   */
  private async download (item: EnvironmentItem, localPath = localPathOf(this._options.folder, item.path), { onProgress, signal, listedSize }: PullTransfer = {}): Promise<{ created: string | undefined } | null> {
    await this.assertAllowed(item, 'pull')
    const backend = this.backendFor(item)
    return watched(backend, item.path, signal, async watch => {
      const progress = new ProgressRelay(onProgress, listedSize, watch)
      const content = await settledUnlessCancelled(item.path, backend.download(item.path, { onProgress: progress.report, signal: watch.signal }), watch.signal, opened => opened?.destroy())
      if (!content) {
        return null
      }
      /**
       * Closes the content, ending its download wherever it stands.
       */
      const stop = (): void => {
        content.destroy()
      }
      watch.signal.addEventListener('abort', stop, { once: true })
      let created: string | undefined
      try {
        if (watch.signal.aborted) {
          stop()
        }
        created = await writeLocalFile(localPath, content, watch.signal)
      } finally {
        watch.signal.removeEventListener('abort', stop)
      }
      progress.end((await fs.stat(localPath)).size)
      return { created }
    }, { prepare: true, abandon: false })
  }

  /**
   * Sends a local file of an item to its backend, the whole file being told only once stored (see
   * {@link ProgressRelay}). The upload stops when it is cancelled or when the backend, once it told
   * some progress, tells none for a minute; the stored file is left as it was, unless the backend
   * tells that it may have stored it, which the cancel then tells.
   *
   * @param item - The item.
   * @param localFile - The local file.
   * @param onProgress - Told the bytes sent.
   * @param signal - Cancels the upload.
   */
  private async upload (item: EnvironmentItem, localFile: string, onProgress: TransferProgress | undefined, signal?: AbortSignal): Promise<void> {
    const backend = this.backendFor(item)
    await watched(backend, item.path, signal, async watch => {
      const progress = new ProgressRelay(onProgress, undefined, watch)
      await backend.upload(item.path, localFile, mediaTypeOf(item.path), { onProgress: progress.report, signal: watch.signal })
      progress.end((await fs.stat(localFile)).size)
    }, { prepare: true, watchAtOnce: false, abandon: false })
  }

  /**
   * Gives a backend of the environment.
   *
   * @param slug - The name of the backend, null when the environment declares none.
   * @returns The backend.
   */
  private backendOf (slug: string | null): EnvironmentBackend {
    const backend = slug === null ? undefined : this._backends.get(slug)
    if (!backend) {
      throw new Error(slug === null ? 'no backend in environment.backends' : `no backend named ${slug} in environment.backends`)
    }
    return backend
  }

  /**
   * Gives the backend of an item, encrypting and decrypting its file when the item declares a secret.
   *
   * @param item - The item.
   * @returns The backend of the item.
   */
  private backendFor (item: EnvironmentItem): EnvironmentBackend {
    if (item.encryption === null) {
      return this.backendOf(item.backend)
    }
    let backend = this._encrypted.get(item.path)
    if (!backend) {
      backend = encrypted(this.backendOf(item.backend), new EncryptionSecret(item.encryption, this._context, `the file ${item.path}`))
      this._encrypted.set(item.path, backend)
    }
    return backend
  }

  /**
   * Gives the client of the local S3 server.
   *
   * @returns The client.
   */
  private s3 (): S3Client {
    if (!this._options.s3) {
      throw new Error('the environment declares buckets without `s3` server')
    }

    this._s3 ??= createS3Client(this._options.s3)
    return this._s3
  }
}

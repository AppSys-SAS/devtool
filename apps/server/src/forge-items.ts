import { execFile } from 'node:child_process'
import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { promisify } from 'node:util'
import type { ForgeChangesPayload, ForgeDiffPayload, ForgeItemBase, ForgeItemsPayload, ForgeItemState, ForgeTimelinePayload, ForgeKind, GitAvatarAuthor, IntegrationDefinition, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { gitIntegrationKey, integrationKey, logger } from '@appsys-sas/devtool-shared'
import { diffOf, findForge, type ForgeChanges, ForgeError, type ForgeItems, type GitForge, type IssueState, joinStates, type MediaSource, mediaTypeOf, repositoryOf, type ForgeRepository } from '@appsys-sas/devtool-git'
import type { GitMediaShelf } from './git-media.js'
import { type AuthReader, type CommandAutomation, CommandSecrets, valueReadFailure } from './command-automation.js'
import { integrationAutomationKey } from './configure.js'

const execFileAsync = promisify(execFile)
const MINUTE_MS = 60_000
/** How many of the last events of a timeline are read first, the others on demand. */
const TIMELINE_LAST = 30

/**
 * Lists the states of the items of an integration a read asks for: open, and those its filters and actions of agents name.
 * @param integration The integration.
 * @returns The states, open first.
 */
function readStates (integration: IntegrationDefinition): ForgeItemState[] {
  return [...new Set<ForgeItemState>(['open', ...[...integration.filters, ...integration.agentActions].flatMap(entry => entry.criteria.states)])]
}

/**
 * Reads the open items of an integration and, at the same time, those in its other states, the open items
 * kept when the others cannot be read.
 * @param read Reads the items in some states.
 * @param others The states other than open to read, none to read the open items alone.
 * @returns The username of the token, the items, the last changed first, and why the other states could not be read.
 * @throws {Error} When the open items cannot be read.
 */
async function readOpenFirst<T extends ForgeItemBase> (read: (states: readonly ForgeItemState[]) => Promise<ForgeItems<T>>, others: ForgeItemState[]): Promise<ForgeItems<T> & { failure: { error: unknown } | null }> {
  const [open, more] = await Promise.all([
    read(['open']),
    others.length ? read(others).then(value => ({ value, failure: null }), (error: unknown) => ({ value: null, failure: { error } })) : { value: null, failure: null }
  ])
  return { viewer: open.viewer, items: joinStates([open.items, more.value?.items ?? []]), failure: more.failure }
}

/**
 * Names the changes of a pull request, or of one of its commits, read for an integration.
 * @param key The integration.
 * @param number The number of the pull request.
 * @param commit The commit, null for the whole pull request.
 * @returns The name.
 */
function changesKey (key: string, number: number, commit: string | null): string {
  return `${key}\0${number}\0${commit ?? ''}`
}

/** What the items of the forges need from the server. */
export interface ForgeItemsHost {
  /** Sends the state to every connected interface. */
  publish: (payload: ForgeItemsPayload[]) => Promise<void>
  /** Reads the values of the signed-in developer for the value blocks of the tokens. */
  readAuth: AuthReader
  /** Where the versions of the media of the diffs are served. */
  media: Pick<GitMediaShelf, 'publish'>
}

/** An integration listing what a forge holds, with what reading it needs. */
interface ForgeSource {
  integration: IntegrationDefinition
  kind: ForgeKind
  /** The folder of the section or project declaring it, where the value blocks of the token are read. */
  folder: string
  /** The token, its value blocks not read yet, null for none. */
  token: string | null
  automation: CommandAutomation | null
}

/**
 * Tells whether two integrations read the same items: the same repository on the same forge, with the same
 * token setting read in the same folder under the same account.
 * @param before The integration before, undefined when there was none.
 * @param source The integration now.
 * @returns Whether the items read for the one are those of the other.
 */
function readsAlike (before: ForgeSource | undefined, source: ForgeSource): boolean {
  return before?.integration.url === source.integration.url
    && before.integration.provider?.name === source.integration.provider?.name
    && before.token === source.token
    && before.folder === source.folder
    && (before.automation?.opAccount ?? null) === (source.automation?.opAccount ?? null)
}

/**
 * The pull requests and issues of the integrations listing them, open and in the states their filters and
 * actions name, read on demand and every `refresh` minutes once an interface asked for them, and the timeline
 * of an item when asked for, each token read once until the configuration changes or the forge refuses it.
 */
export class DevtoolForgeItems {
  private _sources = new Map<string, ForgeSource>()
  private readonly _states = new Map<string, ForgeItemsPayload>()
  private readonly _tokens = new Map<string, Promise<string | null>>()
  private _timers: NodeJS.Timeout[] = []
  private _started = false
  /** The commits and files of the pull requests read last, by integration, number and commit. */
  private readonly _changes = new Map<string, ForgeChanges>()

  /**
   * @param _host What the items of the forges need from the server.
   */
  constructor (private readonly _host: ForgeItemsHost) {}

  /**
   * Takes the integrations of the configuration, reading their items again once started; the items kept until
   * then are those of an integration still reading the same repository on the same forge with the same token
   * setting, folder and account, in the states it still reads, and a read started before is left to end unseen.
   * @param config The runtime configuration.
   * @param automations The automations of the configuration.
   * @param tokens The tokens of the integrations, by key.
   */
  configure (config: RuntimeConfig, automations: Record<string, CommandAutomation>, tokens: Record<string, string>): void {
    const previous = this._sources
    this._sources = new Map()
    for (const section of Object.values(config.projects)) {
      for (const owner of [{ project: null, path: section.path, integrations: section.integrations }, ...Object.values(section.directories).map(directory => ({ project: directory.slug, path: directory.path, integrations: directory.integrations }))]) {
        for (const integration of owner.integrations) {
          if (integration.type !== 'web') {
            const key = integrationKey(section.slug, owner.project, integration.slug)
            this._sources.set(key, { integration, kind: integration.type, folder: owner.path, token: tokens[key] ?? null, automation: automations[integrationAutomationKey(key)] ?? null })
          }
        }
      }
    }
    for (const repository of config.adt.git.repositories) {
      for (const integration of repository.integrations.filter(candidate => candidate.type !== 'web')) {
        const key = gitIntegrationKey(repository.path, integration.slug)
        this._sources.set(key, { integration, kind: integration.type as ForgeKind, folder: repository.path, token: tokens[key] ?? null, automation: automations[integrationAutomationKey(key)] ?? null })
      }
    }
    this._changes.clear()
    const states = new Map<string, ForgeItemsPayload>()
    for (const [key, source] of this._sources) {
      const kept = readsAlike(previous.get(key), source) ? this._states.get(key) : undefined
      const read = readStates(source.integration)
      if (kept?.kind === 'pullRequests' && source.kind === 'pullRequests') {
        states.set(key, { ...kept, loading: false, items: kept.items.filter(item => read.includes(item.state)) })
      } else if (kept?.kind === 'issues' && source.kind === 'issues') {
        states.set(key, { ...kept, loading: false, items: kept.items.filter(item => read.includes(item.state)) })
      } else {
        states.set(key, { key, kind: source.kind, items: [], viewer: null, updatedAt: null, loading: false, error: null })
      }
    }
    this._states.clear()
    states.forEach((state, key) => this._states.set(key, state))
    this._tokens.clear()
    if (this._started) {
      this._started = false
      this.start()
    } else {
      void this.publish()
    }
  }

  /**
   * Reads every item now, then every `refresh` minutes of its integration; does nothing once started.
   */
  start (): void {
    if (this._started) {
      return
    }
    this._started = true
    this._timers.forEach(timer => clearInterval(timer))
    this._timers = []
    for (const [key, source] of this._sources) {
      if (source.integration.refresh > 0) {
        this._timers.push(setInterval(() => void this.refresh(key), source.integration.refresh * MINUTE_MS).unref())
      }
      void this.refresh(key)
    }
  }

  /**
   * Describes the items of every integration, as last read.
   * @returns The state.
   */
  state (): ForgeItemsPayload[] {
    return [...this._states.values()]
  }

  /**
   * Reads the items of an integration now, unless a read is running.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   */
  async refresh (key: string): Promise<void> {
    const source = this._sources.get(key)
    const state = this._states.get(key)
    if (!source || !state || state.loading) {
      return
    }

    this._states.set(key, { ...state, loading: true })
    await this.publish()
    let next: ForgeItemsPayload
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      const token = await used
      const others = readStates(source.integration).filter(state => state !== 'open')
      const { failure, ...read } = source.kind === 'pullRequests'
        ? { kind: 'pullRequests' as const, ...(await readOpenFirst(states => forge.pullRequests(repository, token, states), others)) }
        : { kind: 'issues' as const, ...(await readOpenFirst(states => forge.issues(repository, token, states.filter((state): state is IssueState => state !== 'merged')), others)) }
      const error = failure ? `the ${others.join(' and ')} items cannot be read: ${this.failure(key, failure.error, used)}` : null
      next = { key, updatedAt: new Date().toISOString(), loading: false, error, ...read }
    } catch (error) {
      next = { ...state, loading: false, error: this.failure(key, error, used) }
    }
    if (this._sources.get(key) === source) {
      this._states.set(key, next)
      await this.publish()
    }
  }

  /**
   * Reads a part of the timeline of an item of an integration: its last events, or every event before
   * a place a previous part gave.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param number The number of the item.
   * @param before Where the events read start, null for the last events.
   * @returns What happened to it, or why it could not be read.
   */
  async timeline (key: string, number: number, before: string | null): Promise<ForgeTimelinePayload> {
    const payload = { key, number, previous: before !== null }
    const source = this._sources.get(key)
    if (!source) {
      return { ...payload, events: [], before: null, remaining: 0, error: `no integration ${key}` }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      const page = before === null ? { last: TIMELINE_LAST } : { before }
      used = this.token(key, source)
      return { ...payload, ...(await forge.timeline(repository, await used, source.kind, number, page)), error: null }
    } catch (error) {
      return { ...payload, events: [], before, remaining: 0, error: this.failure(key, error, used) }
    }
  }

  /**
   * Reads the commits of a pull request of an integration and the files it, or one of its commits, changes, kept to
   * find the files whose diff is asked for next.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param commit The whole hash of one of its commits, null for the whole pull request.
   * @returns The commits and files, or why they could not be read.
   */
  async changes (key: string, number: number, commit: string | null): Promise<ForgeChangesPayload> {
    const payload = { key, number, commit }
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      const changes = await forge.pullRequestChanges(repository, await used, number, commit)
      this._changes.set(changesKey(key, number, commit), changes)
      return { ...payload, ...changes, error: null }
    } catch (error) {
      return { ...payload, commits: [], base: null, head: null, files: [], truncated: false, error: this.failure(key, error, used) }
    }
  }

  /**
   * Reads the diff of a file of a pull request of an integration, or of one of its commits, among the files read
   * last for it: the file at the commit compared with, under its former path when renamed, against the file changed.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param commit The whole hash of one of its commits, null for the whole pull request.
   * @param file The path of the file.
   * @returns The diff, or why it could not be read.
   */
  async diff (key: string, number: number, commit: string | null, file: string): Promise<ForgeDiffPayload> {
    const payload = { key, number, commit, path: file }
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      const changes = this._changes.get(changesKey(key, number, commit))
      const change = changes?.files.find(candidate => candidate.path === file)
      if (!changes?.head || !change) {
        throw new Error(`${file} is not among the files read last, read them again`)
      }
      const { repository, forge } = this.forgeOf(source)
      const beforeCommit = change.status === 'A' || !changes.base ? null : changes.base
      const afterCommit = change.status === 'D' ? null : changes.head
      const mime = mediaTypeOf(change.path)
      if (mime) {
        const version = (commit: string | null, path: string): MediaSource | null => (commit === null
          ? null
          : {
              kind: 'stream',
              identity: `forge:${key}:${commit}:${path}`,
              size: null,
              open: async () => this.openFile(key, source, commit, path)
            })
        const content = this._host.media.publish({ kind: 'mediaSources', mime, before: version(beforeCommit, change.from ?? change.path), after: version(afterCommit, change.path) })
        return { ...payload, content, error: null }
      }
      used = this.token(key, source)
      const token = await used
      const absent = { kind: 'absent' } as const
      const [before, after] = await Promise.all([
        beforeCommit === null ? absent : forge.fileSide(repository, token, beforeCommit, change.from ?? change.path),
        afterCommit === null ? absent : forge.fileSide(repository, token, afterCommit, change.path)
      ])
      return { ...payload, content: diffOf(before, after), error: null }
    } catch (error) {
      return { ...payload, content: null, error: this.failure(key, error, used) }
    }
  }

  /**
   * Reads which branches the forge of an integration protects.
   * @param key The integration.
   * @returns The branch names, or patterns where `*` stands for any characters.
   * @throws {Error} When no integration has that key, no forge hosts it, or the forge refuses or fails.
   */
  async protectedBranches (key: string): Promise<string[]> {
    const source = this._sources.get(key)
    if (!source) {
      throw new Error(`no integration ${key}`)
    }
    const { repository, forge } = this.forgeOf(source)
    let used: Promise<string | null> | null = null
    try {
      used = this.token(key, source)
      return await forge.protectedBranches(repository, await used)
    } catch (error) {
      throw new Error(this.failure(key, error, used), { cause: error })
    }
  }

  /**
   * Reads the pictures the forge of an integration shows for authors of commits.
   * @param key The integration.
   * @param authors The authors, by email and name.
   * @returns The address of each picture, by email in lower case, null when the forge shows none.
   * @throws {Error} When no integration has that key, no forge hosts it, or the forge refuses or fails.
   */
  async avatars (key: string, authors: readonly GitAvatarAuthor[]): Promise<Record<string, string | null>> {
    const source = this._sources.get(key)
    if (!source) {
      throw new Error(`no integration ${key}`)
    }
    const { repository, forge } = this.forgeOf(source)
    let used: Promise<string | null> | null = null
    try {
      used = this.token(key, source)
      return await forge.avatars(repository, await used, authors)
    } catch (error) {
      throw new Error(this.failure(key, error, used), { cause: error })
    }
  }

  /**
   * Finds an integration listing pull requests.
   * @param key The integration.
   * @returns What reading it needs.
   * @throws {Error} When no integration lists pull requests under that key.
   */
  private pullRequestSource (key: string): ForgeSource {
    const source = this._sources.get(key)
    if (source?.kind !== 'pullRequests') {
      throw new Error(`no integration of pull requests ${key}`)
    }
    return source
  }

  /**
   * Gives the repository of an integration and the forge hosting it.
   * @param source The integration.
   * @returns The repository and its forge.
   * @throws {Error} When no forge hosts it.
   */
  private forgeOf (source: ForgeSource): { repository: ForgeRepository, forge: GitForge } {
    const repository = repositoryOf(source.integration.url)
    const forge = repository ? findForge(source.integration.provider?.name ?? null, repository) : null
    if (!repository || !forge) {
      throw new Error(`no forge for ${source.integration.url}`)
    }
    return { repository, forge }
  }

  /**
   * Opens a file of a commit of the repository of an integration, while the integration still reads it as it did.
   * @param key The integration.
   * @param source What reading its items needed when the file was offered.
   * @param commit The whole hash of the commit.
   * @param file The path of the file.
   * @returns The bytes, null when the integration changed or was removed since, or when the forge has no such file.
   * @throws When the forge refuses or cannot be reached.
   */
  private async openFile (key: string, source: ForgeSource, commit: string, file: string): Promise<Readable | null> {
    const current = this._sources.get(key)
    if (!current || !readsAlike(source, current)) {
      return null
    }
    const { repository, forge } = this.forgeOf(current)
    const used = this.token(key, current)
    try {
      const body = (await forge.fileStream(repository, await used, commit, file))?.body
      return body ? Readable.fromWeb(body as WebReadableStream<Uint8Array>) : null
    } catch (error) {
      this.failure(key, error, used)
      throw error
    }
  }

  /**
   * Describes a failure of a forge, forgetting the token it refused unless a newer read replaced it.
   * @param key The integration.
   * @param error The failure.
   * @param used The read of the token the request was sent with, null when none was read.
   * @returns Its message.
   */
  private failure (key: string, error: unknown, used: Promise<string | null> | null): string {
    if (error instanceof ForgeError && error.status === 401 && used !== null && this._tokens.get(key) === used) {
      this._tokens.delete(key)
    }
    const message = error instanceof Error ? error.message : String(error)
    logger.warn('Forges', key, message)
    return message
  }

  /**
   * Gives the token of an integration, its value blocks read on first use, a failed read being forgotten unless a
   * newer one replaced it; the token of an integration the configuration changed since is read without being kept.
   * @param key The integration.
   * @param source What reading its items needs.
   * @returns The token, null when the integration declares none.
   */
  private token (key: string, source: ForgeSource): Promise<string | null> {
    if (this._sources.get(key) !== source) {
      return this.readToken(source)
    }
    let token = this._tokens.get(key)
    if (!token) {
      const read = this.readToken(source)
      read.catch(() => {
        if (this._tokens.get(key) === read) {
          this._tokens.delete(key)
        }
      })
      this._tokens.set(key, read)
      token = read
    }
    return token
  }

  /**
   * Reads the value blocks of the token of an integration, in the folder of its owner.
   * @param source What reading its items needs.
   * @returns The token, null when the integration declares none.
   * @throws {Error} When a value block cannot be read, its cause quoting neither the command, its output nor the file read.
   */
  private async readToken (source: ForgeSource): Promise<string | null> {
    if (source.token === null) {
      return null
    }
    const secrets = new CommandSecrets({
      account: source.automation?.opAccount ?? null,
      folder: source.folder,
      runShell: async command => (await execFileAsync('/bin/sh', ['-c', command], { cwd: source.folder })).stdout,
      readAuth: this._host.readAuth
    })
    try {
      return await secrets.resolve(source.token)
    } catch (error) {
      // eslint-disable-next-line preserve-caught-error -- the error read may quote the command and its output
      throw new Error(`the token cannot be read: ${valueReadFailure(error)}`)
    } finally {
      secrets.close()
    }
  }

  /**
   * Sends the state to every connected interface.
   */
  private async publish (): Promise<void> {
    await this._host.publish(this.state())
  }
}

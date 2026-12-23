import { execFile } from 'node:child_process'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { promisify } from 'node:util'
import type {
  ForgeAction,
  ForgeActionPayload,
  ForgeArtifact,
  ForgeArtifactAddressPayload,
  ForgeArtifactsPayload,
  ForgeFindingsPayload,
  ForgeReports,
  ForgeReportsPayload,
  ForgeTestCasesPayload,
  ForgeChangesPayload,
  ForgeChangesTarget,
  ForgeDiffPayload,
  ForgeItemBase,
  ForgeItemPayload,
  ForgeJobLogPayload,
  ForgeMarkdownPayload,
  ForgeUploadPayload,
  ForgeCommitRequestsPayload,
  ForgeIssueCreatedPayload,
  ForgeIssueBranchPayload,
  ForgeIssueFormPayload,
  ForgeNoteVersionsPayload,
  ForgePipelineAction,
  ForgePipelinesPayload,
  ForgePipelineTarget,
  ForgeWorkflowsPayload,
  ForgePullRequestCreatedPayload,
  ForgePullRequestFormPayload,
  ForgeTarget,
  ForgeTargetPayload,
  ForgeUserPayload,
  ForgeFilter,
  ForgeItemsPayload,
  ForgeItemState,
  ForgeKind,
  ForgeListPayload,
  ForgeListQuery,
  ForgeOptionField,
  ForgeOptionsPayload,
  ForgeTimelineEvent,
  ForgeTimelinePayload,
  GitAvatar,
  GitAvatarAuthor,
  ForgeItemDetail,
  IntegrationDefinition,
  RuntimeConfig
} from '@appsys-sas/devtool-shared'
import { FORGE_COMPARED_BRANCHES, forgeChangesTargetName, forgeComparisonTarget, forgePipelinesName, MAX_FORGE_UPLOAD_BYTES, forgeCriteriaQuery, forgeListQuery, gitIntegrationKey, homeBlockShows, integrationKey, logger } from '@appsys-sas/devtool-shared'
import { diffOf, findForge, type ForgeChanges, ForgeError, type ForgeItems, type GitForge, type IssueState, joinStates, type MediaSource, mediaTypeOf, LIST_PAGE_SIZE, LIST_SIZE, repositoryOf, type ForgeRepository } from '@appsys-sas/devtool-git'
import type { GitMediaShelf } from './git-media.js'
import { type AuthReader, type CommandAutomation, CommandSecrets, valueReadFailure } from './command-automation.js'
import { integrationAutomationKey } from './configure.js'
import { issueInputOf } from './forge-issue-input.js'
import { branchOf, pullRequestInputOf } from './forge-pull-request-input.js'

const execFileAsync = promisify(execFile)
const MINUTE_MS = 60_000
/** How many of the last events of a timeline are read first, the others on demand. */
const TIMELINE_LAST = 30
/** The longest words a search of the suggestions of a filter keeps. */
const SEARCH_LENGTH = 256

/** The kinds of items a text may refer to. */
const FORGE_KINDS: readonly ForgeKind[] = ['pullRequests', 'issues']
/** How many first pages of lists of each integration the server keeps, to answer them at once. */
const KEPT_LISTS = 20
/** The most characters the diffs of pull requests kept hold, those read least lately dropped first. */
const KEPT_DIFF_LENGTH = 32 * 1024 * 1024
/** How old the items of an integration may be before reading one of its lists reads them again. */
const STALE_ITEMS_MS = 30_000
/** How many items read alone, and timelines, the server keeps, to answer them at once. */
const KEPT_READS = 100
/** How many persons the server keeps as read, to answer them at once. */
const KEPT_USERS = 200
/** How long a person read stays kept before it is read again, in milliseconds. */
const USER_KEPT_MS = 60 * MINUTE_MS
/** Every kind of suggestion a forge reads. */
const OPTION_FIELDS: readonly ForgeOptionField[] = ['users', 'labels', 'milestones', 'branches', 'references', 'savedReplies', 'iterations', 'epics', 'issues', 'contacts', 'projects']
/** The hash of a commit, whole or its start. */
const COMMIT_START = /^[\da-f]{4,64}$/
/** A username GitLab or GitHub accepts. */
const USERNAME = /^[\w.-]{1,255}$/
/** The path of a repository on a forge, none of its parts being `.` or `..`. */
const REPOSITORY_PATH = /^(?!\.{1,2}\/)[\w.-]+(?:\/(?!\.{1,2}(?:\/|$))[\w.-]+)+$/
/** A link of a text of GitLab to a file uploaded to its project: the secret of its folder, then its name. */
const UPLOAD_LINK = /\/uploads\/([\da-f]{32})\/([^\s)"'<>\]]+)/g

/**
 * Tells whether a pull request, an issue or a commit asked for is one a forge may hold.
 * @param target What was asked for.
 * @returns Whether its repository, its kind and its number or hash are written as a forge writes them.
 */
function isForgeTarget (target: Partial<Record<keyof ForgeTarget, unknown>> | null | undefined): target is ForgeTarget {
  const { path: repository, kind, id } = target ?? {}
  return typeof repository === 'string' && REPOSITORY_PATH.test(repository) && typeof id === 'string'
    && (kind === 'commits' ? COMMIT_START.test(id) : FORGE_KINDS.includes(kind as ForgeKind) && /^\d{1,9}$/.test(id))
}

/**
 * Tells whether an action is about a comment sent at once: written, edited or deleted; its end then waits only for the
 * timeline read again, the item read again behind it. The comments kept in a review are read with the item.
 * @param action The action.
 * @returns Whether it is.
 */
function changesTimelineOnly (action: ForgeAction): boolean {
  if (action.type === 'comment' || action.type === 'codeComment' || action.type === 'fileComment') {
    return !action.pending
  }
  return action.type === 'editNote' || action.type === 'deleteNote'
}

/** The actions changing what the lists of an integration show of an item, or which items they hold. */
const LISTED_ACTIONS: ReadonlySet<ForgeAction['type']> = new Set<ForgeAction['type']>([
  'merge', 'state', 'draft', 'title', 'base', 'labels', 'assignees', 'reviewers', 'rerequestReview', 'milestone', 'approve',
  'requestChanges', 'submitReview', 'revert', 'cherryPick'
])

/**
 * Gives the texts of an event of a timeline, in Markdown: those of its comments and of the comments of its discussions.
 * @param event The event.
 * @returns The texts.
 */
function eventTexts (event: ForgeTimelineEvent): string[] {
  if (event.type === 'discussion') {
    return event.discussion.notes.map(note => note.body)
  }
  if (event.type === 'review') {
    return [event.note?.body ?? '', ...event.discussions.flatMap(discussion => discussion.notes.map(note => note.body))]
  }
  return []
}

/**
 * Lists the states of the items of an integration a read asks for: open, and those its actions of agents and its
 * filters counted in the sidebar name, the forge counting the others.
 * @param integration The integration.
 * @returns The states, open first.
 */
function readStates (integration: IntegrationDefinition): ForgeItemState[] {
  return [...new Set<ForgeItemState>(['open', ...[...integration.filters.filter(filter => filter.badge), ...integration.agentActions].flatMap(entry => entry.criteria.states)])]
}

/**
 * Reads the open items of an integration and, at the same time, those in its other states, the open items
 * kept when the others cannot be read.
 * @param read Reads the items in some states.
 * @param others The states other than open to read, none to read the open items alone.
 * @returns The username of the token, the items, the last changed first, whether the repository may hold more open items,
 * and why the other states could not be read.
 * @throws {Error} When the open items cannot be read.
 */
async function readOpenFirst<T extends ForgeItemBase> (read: (states: readonly ForgeItemState[]) => Promise<ForgeItems<T>>, others: ForgeItemState[]): Promise<ForgeItems<T> & { partial: boolean, failure: { error: unknown } | null }> {
  const [open, more] = await Promise.all([
    read(['open']),
    others.length ? read(others).then(value => ({ value, failure: null }), (error: unknown) => ({ value: null, failure: { error } })) : { value: null, failure: null }
  ])
  return { viewer: open.viewer, items: joinStates([open.items, more.value?.items ?? []]), partial: open.items.length >= LIST_SIZE, failure: more.failure }
}

/**
 * Lists what is read besides the items of an integration for the filters of the home page: each state they name other
 * than open, and the open items too when the repository may hold more of them than those read.
 * @param source The integration.
 * @param viewer The username of the person, null when unknown.
 * @param partial Whether the repository may hold more open items than those read.
 * @returns The queries by name, each once and about one state, the last changed items first, those about the person left
 * out while it is unknown.
 */
function homeQueries (source: ForgeSource, viewer: string | null, partial: boolean): Map<string, ForgeListQuery> {
  const queries = new Map<string, ForgeListQuery>()
  for (const { criteria } of source.homeFilters) {
    for (const state of criteria.states.filter(candidate => partial || candidate !== 'open')) {
      const query = forgeCriteriaQuery({ ...criteria, states: [state] }, viewer, source.kind)
      if (query) {
        queries.set(JSON.stringify(query), { ...query, sort: 'updatedDesc' })
      }
    }
  }
  return queries
}

/**
 * Reads the first page of the items matching each of some queries, a query that fails keeping its last answer.
 * @param before The last answer of each query, by name.
 * @param queries The queries, by name.
 * @param list Reads the first page of the items matching a query.
 * @returns The items of each query, by name, and why one failed, null when none did.
 */
async function readMatching<T> (before: Record<string, T[]>, queries: Map<string, ForgeListQuery>, list: (query: ForgeListQuery) => Promise<ForgeItems<T>>): Promise<{ home: Record<string, T[]>, failure: { error: unknown } | null }> {
  let failure: { error: unknown } | null = null
  const pages = await Promise.all([...queries].map(async ([name, query]): Promise<[string, T[]]> => [name, await list(query).then(page => page.items, (error: unknown) => {
    failure = { error }
    return before[name] ?? []
  })]))
  return { home: Object.fromEntries(pages), failure }
}

/**
 * Drops what was read for integrations other than some, each entry named by its integration, alone or followed by
 * `#` or a null character and what it reads.
 * @param kept The entries read, by name.
 * @param integrations The integrations whose reads are kept.
 */
function keepReadsOf (kept: Map<string, unknown>, integrations: ReadonlySet<string>): void {
  for (const name of [...kept.keys()]) {
    const owned = [...integrations].some(key => name === key || name.startsWith(`${key}#`) || name.startsWith(`${key}\0`))
    if (!owned) {
      kept.delete(name)
    }
  }
}

/**
 * Names the changes of a pull request, or of part of it, read for an integration.
 * @param key The integration.
 * @param number The number of the pull request.
 * @param target Which of its changes, null for the whole pull request.
 * @returns The name.
 */
function changesKey (key: string, number: number, target: ForgeChangesTarget | null): string {
  return `${key}\0${number}\0${forgeChangesTargetName(target)}`
}

/** Where the end of an action on an item of a forge, and what is read again after it, is sent. */
export interface ForgeActionReplies {
  action: (payload: ForgeActionPayload) => Promise<void>
  item: (payload: ForgeItemPayload) => Promise<void>
  timeline: (payload: ForgeTimelinePayload) => Promise<void>
  pipelines: (payload: ForgePipelinesPayload) => Promise<void>
}

/** What the items of the forges need from the server. */
export interface ForgeItemsHost {
  /** Sends the state to every connected interface. */
  publish: (payload: ForgeItemsPayload[]) => Promise<void>
  /** Reads the values of the signed-in developer for the value blocks of the tokens. */
  readAuth: AuthReader
  /** Where the versions of the media of the diffs, and the files uploaded to the forges, are served. */
  media: Pick<GitMediaShelf, 'publish' | 'address'>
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
  /** The filters of the blocks of the home page showing its items. */
  homeFilters: ForgeFilter[]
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
 * actions name, with those the home page shows of them, read on demand and every `refresh` minutes once an interface asked for them, and the timeline
 * of an item when asked for, each token read once until the configuration changes or the forge refuses it.
 */
export class DevtoolForgeItems {
  private _sources = new Map<string, ForgeSource>()
  private readonly _states = new Map<string, ForgeItemsPayload>()
  /** The integrations whose items changed while they were being read. */
  private readonly _changedMeanwhile = new Set<string>()
  private readonly _tokens = new Map<string, Promise<string | null>>()
  private _timers: NodeJS.Timeout[] = []
  private _started = false
  /** The commits and files of the pull requests read last, by integration, number and commit. */
  private readonly _changes = new Map<string, ForgeChanges>()

  /** The first pages of the lists read last, by integration then by query. */
  private readonly _lists = new Map<string, Map<string, ForgeListPayload>>()

  /** The items read alone last, by `<integration>#<number>`. */
  private readonly _items = new Map<string, ForgeItemPayload>()

  /** The last events of the timelines read last, by `<integration>#<number>`. */
  private readonly _timelines = new Map<string, ForgeTimelinePayload>()

  /** The pipelines of the pull requests read last, by `<integration>#<number>`. */
  private readonly _pipelines = new Map<string, ForgePipelinesPayload>()

  /** The diffs of files between two commits read last, which never change, by integration, commits and paths. */
  private readonly _diffs = new Map<string, { content: ForgeDiffPayload['content'], length: number }>()

  /** How many characters the diffs kept hold. */
  private _diffLength = 0

  /** The files each pipeline kept, as listed last, by `<integration>#<pipeline>`: only these are served. */
  private readonly _artifacts = new Map<string, ForgeArtifact[]>()

  /** The reports of each pull request as read last, by `<integration>#<number>`. */
  private readonly _reports = new Map<string, ForgeReportsPayload>()

  /** The persons read last and when, by `<integration>\0<username>`. */
  private readonly _users = new Map<string, { at: number, payload: ForgeUserPayload }>()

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
    const homeFilters = (kind: ForgeKind, section: string | null, project: string | null): ForgeFilter[] =>
      config.adt.home.flatMap(block => (block.type === kind && homeBlockShows(block, section, project) ? block.filters : []))
    this._sources = new Map()
    for (const section of Object.values(config.projects)) {
      for (const owner of [{ project: null, path: section.path, integrations: section.integrations }, ...Object.values(section.directories).map(directory => ({ project: directory.slug, path: directory.path, integrations: directory.integrations }))]) {
        for (const integration of owner.integrations) {
          if (integration.type !== 'web') {
            const key = integrationKey(section.slug, owner.project, integration.slug)
            this._sources.set(key, { integration, kind: integration.type, folder: owner.path, token: tokens[key] ?? null, automation: automations[integrationAutomationKey(key)] ?? null, homeFilters: homeFilters(integration.type, section.slug, owner.project) })
          }
        }
      }
    }
    for (const repository of config.adt.git.repositories) {
      for (const integration of repository.integrations.filter(candidate => candidate.type !== 'web')) {
        const key = gitIntegrationKey(repository.path, integration.slug)
        const kind = integration.type as ForgeKind
        this._sources.set(key, { integration, kind, folder: repository.path, token: tokens[key] ?? null, automation: automations[integrationAutomationKey(key)] ?? null, homeFilters: homeFilters(kind, null, null) })
      }
    }
    const alike = new Set([...this._sources].filter(([key, source]) => readsAlike(previous.get(key), source)).map(([key]) => key))
    const listedAlike = new Set([...alike].filter(key => JSON.stringify(previous.get(key)?.integration.filters) === JSON.stringify(this._sources.get(key)?.integration.filters)))
    for (const kept of [this._changes, this._diffs, this._items, this._timelines, this._pipelines, this._artifacts, this._reports, this._users]) {
      keepReadsOf(kept, alike)
    }
    keepReadsOf(this._lists, listedAlike)
    this._diffLength = [...this._diffs.values()].reduce((sum, entry) => sum + entry.length, 0)
    const states = new Map<string, ForgeItemsPayload>()
    for (const [key, source] of this._sources) {
      const kept = readsAlike(previous.get(key), source) ? this._states.get(key) : undefined
      const read = readStates(source.integration)
      const counts = JSON.stringify(previous.get(key)?.integration.filters) === JSON.stringify(source.integration.filters) ? (kept?.counts ?? {}) : {}
      if (kept?.kind === 'pullRequests' && source.kind === 'pullRequests') {
        states.set(key, { ...kept, loading: false, counts, items: kept.items.filter(item => read.includes(item.state)) })
      } else if (kept?.kind === 'issues' && source.kind === 'issues') {
        states.set(key, { ...kept, loading: false, counts, items: kept.items.filter(item => read.includes(item.state)) })
      } else {
        states.set(key, { key, kind: source.kind, items: [], home: {}, viewer: null, updatedAt: null, loading: false, error: null, homeError: null, counts: {} })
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
      const { failure, partial, ...read } = source.kind === 'pullRequests'
        ? { kind: 'pullRequests' as const, ...(await readOpenFirst(states => forge.pullRequests(repository, token, states), others)) }
        : { kind: 'issues' as const, ...(await readOpenFirst(states => forge.issues(repository, token, states.filter((state): state is IssueState => state !== 'merged')), others)) }
      const counted = source.integration.filters.flatMap(filter => {
        const query = forgeCriteriaQuery(filter.criteria, read.viewer, source.kind)
        return query ? [{ slug: filter.slug, query }] : []
      })
      const queries = homeQueries(source, read.viewer, partial)
      const [counts, { failure: missed, ...matching }] = await Promise.all([
        (counted.length ? forge.count(repository, token, source.kind, counted.map(entry => entry.query)) : Promise.resolve([])).then(
          found => ({ value: Object.fromEntries(counted.map((entry, index) => [entry.slug, found[index]])), error: null }),
          (error: unknown) => ({ value: {}, error: `the filters cannot be counted: ${this.failure(key, error, used)}` })
        ),
        read.kind === 'pullRequests'
          ? readMatching(state.kind === 'pullRequests' ? state.home : {}, queries, query => forge.pullRequestList(repository, token, query, null)).then(found => ({ ...found, kind: read.kind, items: read.items }))
          : readMatching(state.kind === 'issues' ? state.home : {}, queries, query => forge.issueList(repository, token, query, null)).then(found => ({ ...found, kind: read.kind, items: read.items }))
      ])
      const error = [failure ? `the ${others.join(' and ')} items cannot be read: ${this.failure(key, failure.error, used)}` : null, counts.error].filter(Boolean).join('; ') || null
      const homeError = missed ? this.failure(key, missed.error, used) : null
      next = { key, viewer: read.viewer, updatedAt: new Date().toISOString(), loading: false, error, homeError, counts: counts.value, ...matching }
    } catch (error) {
      const reason = this.failure(key, error, used)
      next = { ...state, loading: false, error: reason, homeError: reason }
    }
    if (this._sources.get(key) === source) {
      this._states.set(key, next)
      await this.publish()
    }
    if (!this._states.get(key)?.loading && this._changedMeanwhile.delete(key)) {
      await this.refresh(key)
    }
  }

  /**
   * Reads the items of an integration again after one of them changed, once the read running ends when there is one.
   * @param key The integration.
   */
  private refreshChanged (key: string): void {
    if (this._states.get(key)?.loading) {
      this._changedMeanwhile.add(key)
      return
    }
    void this.refresh(key)
  }

  /**
   * Reads a part of the timeline of an item of an integration: its last events, or every event before
   * a place a previous part gave.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param number The number of the item.
   * @param before Where the events read start, null for the last events.
   * @returns What happened to it, or why it could not be read.
   */
  async timeline (key: string, number: number, before: string | null, reply: (payload: ForgeTimelinePayload) => Promise<void>): Promise<void> {
    const payload = { key, number, previous: before !== null, media: {} }
    const source = this._sources.get(key)
    if (!source) {
      await reply({ ...payload, events: [], before: null, remaining: 0, error: `no integration ${key}` })
      return
    }
    const name = `${key}#${number}`
    const kept = before === null ? this._timelines.get(name) : undefined
    if (kept) {
      await reply(kept)
    }
    let used: Promise<string | null> | null = null
    let read: ForgeTimelinePayload
    try {
      const { repository, forge } = this.forgeOf(source)
      const page = before === null ? { last: TIMELINE_LAST } : { before }
      used = this.token(key, source)
      const part = await forge.timeline(repository, await used, source.kind, number, page)
      read = { ...payload, ...part, media: this.uploads(key, source, part.events.flatMap(eventTexts)), error: null }
    } catch (error) {
      read = { ...payload, events: [], before, remaining: 0, error: this.failure(key, error, used) }
    }
    if (before === null && read.error === null && this._sources.get(key) === source) {
      this.keep(this._timelines, name, read)
    }
    await reply(read)
  }

  /**
   * Reads a page of the list of the items of an integration matching a query. A first page kept from an earlier read
   * is answered at once, before the page read again; reading a first page also reads the items of the integration
   * again when they were read long ago.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param id The number the interface gave the read.
   * @param query What the items match, and their order, as the interface sent it.
   * @param after Where the page starts, as the page before gave it, null for the first page.
   * @param reply Sends a page, or why it could not be read.
   */
  async list (key: string, id: number, query: unknown, after: string | null, reply: (payload: ForgeListPayload) => Promise<void>): Promise<void> {
    const source = this._sources.get(key)
    const payload = { key, id, after, cached: false, next: null }
    if (!source) {
      await reply({ ...payload, kind: 'pullRequests', items: [], error: `no integration ${key}` })
      return
    }
    const read = forgeListQuery(query, source.kind)
    const name = JSON.stringify(read)
    if (after === null) {
      const kept = this._lists.get(key)?.get(name)
      if (kept) {
        await reply({ ...kept, id, cached: true })
      }
      this.refreshIfOld(key)
    }
    let used: Promise<string | null> | null = null
    let page: ForgeListPayload
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      const token = await used
      if (source.kind === 'pullRequests') {
        const { items, next } = await forge.pullRequestList(repository, token, read, after)
        page = { ...payload, kind: 'pullRequests', items, next, error: null }
      } else {
        const { items, next } = await forge.issueList(repository, token, read, after)
        page = { ...payload, kind: 'issues', items, next, error: null }
      }
    } catch (error) {
      page = { ...payload, kind: source.kind, items: [], error: this.failure(key, error, used) }
    }
    if (after === null && page.error === null && this._sources.get(key) === source) {
      this.keepList(key, name, page)
    }
    await reply(page)
  }

  /**
   * Keeps the first page of a list of an integration, the lists of the integration read longest ago forgotten beyond
   * {@link KEPT_LISTS}.
   * @param key The integration.
   * @param name The query of the list.
   * @param page The page.
   */
  private keepList (key: string, name: string, page: ForgeListPayload): void {
    const lists = this._lists.get(key) ?? new Map<string, ForgeListPayload>()
    lists.delete(name)
    lists.set(name, page)
    for (const oldest of lists.keys()) {
      if (lists.size <= KEPT_LISTS) {
        break
      }
      lists.delete(oldest)
    }
    this._lists.set(key, lists)
  }

  /**
   * Reads the items of an integration again when they were last read longer ago than {@link STALE_ITEMS_MS}, unless a
   * read is running.
   * @param key The integration.
   */
  private refreshIfOld (key: string): void {
    const state = this._states.get(key)
    if (state && !state.loading && (state.updatedAt === null || Date.now() - Date.parse(state.updatedAt) > STALE_ITEMS_MS)) {
      void this.refresh(key)
    }
  }

  /**
   * Reads an item of an integration alone.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param number The number of the item.
   * @returns The item, null when the repository holds none of that number, or why it could not be read.
   */
  async item (key: string, number: number, reply: (payload: ForgeItemPayload) => Promise<void>): Promise<void> {
    const source = this._sources.get(key)
    const payload = { key, number, cached: false, detail: null }
    if (!source) {
      await reply({ ...payload, kind: 'pullRequests', item: null, error: `no integration ${key}` })
      return
    }
    const name = `${key}#${number}`
    const kept = this._items.get(name)
    if (kept) {
      await reply({ ...kept, cached: true })
    }
    let used: Promise<string | null> | null = null
    let read: ForgeItemPayload
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      const token = await used
      const withMedia = (detail: Omit<ForgeItemDetail, 'media'> | null, item: { body: string } | null): ForgeItemDetail | null => (detail && item ? { ...detail, media: this.uploads(key, source, [item.body]) } : null)
      if (source.kind === 'pullRequests') {
        const [{ item }, detail] = await Promise.all([forge.pullRequest(repository, token, number), forge.detail(repository, token, source.kind, number)])
        read = { ...payload, kind: 'pullRequests', item, detail: withMedia(detail, item), error: null }
      } else {
        const [{ item }, detail] = await Promise.all([forge.issue(repository, token, number), forge.detail(repository, token, source.kind, number)])
        read = { ...payload, kind: 'issues', item, detail: withMedia(detail, item), error: null }
      }
    } catch (error) {
      read = { ...payload, kind: source.kind, item: null, error: this.failure(key, error, used) }
    }
    if (read.error === null && this._sources.get(key) === source) {
      this.keep(this._items, name, read)
    }
    await reply(read)
  }

  /**
   * Reads the last pipelines of a pull request, of a branch or of the whole repository of an integration, answering
   * first with those kept from an earlier read.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param target Whose pipelines are read.
   * @param reply Sends the pipelines kept, then those read.
   * @param count How many of the last pipelines are read, by default as many as read last, at first one page.
   */
  async pipelines (key: string, target: ForgePipelineTarget, reply: (payload: ForgePipelinesPayload) => Promise<void>, count?: number): Promise<void> {
    const name = forgePipelinesName(key, target)
    const kept = this._pipelines.get(name)
    const asked = count !== undefined && Number.isSafeInteger(count) && count > 0 ? count : kept?.count ?? LIST_PAGE_SIZE
    const unread = { key, target, cached: false, pipelines: [], count: asked, more: false, startable: false }
    const source = this._sources.get(key)
    if (!source) {
      await reply({ ...unread, error: `no integration ${key}` })
      return
    }
    if (kept) {
      await reply({ ...kept, cached: true })
    }
    let used: Promise<string | null> | null = null
    let read: ForgePipelinesPayload
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      read = { ...unread, error: null, ...await forge.pipelines(repository, await used, target, asked) }
    } catch (error) {
      read = { ...unread, error: this.failure(key, error, used) }
    }
    if (read.error === null && this._sources.get(key) === source) {
      this.keep(this._pipelines, name, read)
    }
    await reply(read)
  }

  /**
   * Reads the reports of a pipeline of a pull request of an integration: those read last at once when the server kept
   * them, then those the forge gives now. A pipeline other than the last one must be among those read last for it.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param pipelineId The identifier of the pipeline, null for the last one.
   * @param reply Sends each answer.
   */
  async reports (key: string, number: number, pipelineId: string | null, reply: (payload: ForgeReportsPayload) => Promise<void>): Promise<void> {
    const name = `${key}#${number}#${pipelineId ?? ''}`
    const kept = this._reports.get(name)
    if (kept) {
      await reply({ ...kept, cached: true })
    }
    let used: Promise<string | null> | null = null
    let read: ForgeReportsPayload
    let source: ForgeSource | null = null
    try {
      source = this.pullRequestSource(key)
      if (pipelineId !== null && !this._pipelines.get(`${key}#${number}`)?.pipelines.some(pipeline => pipeline.id === pipelineId)) {
        throw new Error(`${pipelineId} is not among the pipelines read last, read them again`)
      }
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      read = { key, number, pipelineId, cached: false, error: null, reports: await forge.pullRequestReports(repository, await used, number, pipelineId) }
    } catch (error) {
      read = { key, number, pipelineId, cached: false, error: this.failure(key, error, used), reports: null }
    }
    if (read.error === null && source && this._sources.get(key) === source) {
      this.keep(this._reports, name, read)
    }
    await reply(read)
  }

  /**
   * Gives the reports of a pipeline of a pull request of an integration the server read last.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param pipelineId The identifier of the pipeline.
   * @returns The reports, null when none of the reports kept are those of that pipeline.
   */
  private keptReports (key: string, number: number, pipelineId: string): ForgeReports | null {
    return [...this._reports.values()].find(read => read.key === key && read.number === number && read.reports?.pipeline?.id === pipelineId)?.reports ?? null
  }

  /**
   * Reads a page of all the findings of the security scans of a pipeline of a pull request of an integration, the
   * pipeline being that of reports read last.
   * @param key The integration.
   * @param id The number the interface gave the read.
   * @param number The number of the pull request.
   * @param pipelineId The identifier of the pipeline.
   * @param after Where the page starts, null for the first one.
   * @returns The findings, or why they could not be read.
   */
  async findings (key: string, id: number, number: number, pipelineId: string, after: string | null): Promise<ForgeFindingsPayload> {
    const answer = { key, id, findings: [], next: null }
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      if (!this.keptReports(key, number, pipelineId)) {
        throw new Error('this pipeline is not among the reports read last, read them again')
      }
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { ...answer, ...await forge.pipelineFindings(repository, await used, pipelineId, after), error: null }
    } catch (error) {
      return { ...answer, error: this.failure(key, error, used) }
    }
  }

  /**
   * Reads a page of the tests of a suite of the reports of a pull request of an integration read last.
   * @param key The integration.
   * @param id The number the interface gave the read.
   * @param number The number of the pull request.
   * @param pipelineId The identifier of the pipeline of the reports.
   * @param jobs The jobs whose results the suite gathers.
   * @param after Where the page starts, null for the first one.
   * @returns The tests, or why they could not be read.
   */
  async testCases (key: string, id: number, number: number, pipelineId: string, jobs: string[], after: string | null): Promise<ForgeTestCasesPayload> {
    const answer = { key, id, cases: [], next: null }
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      const known = jobs.length > 0 && this.keptReports(key, number, pipelineId)?.tests?.suites.some(suite => suite.jobs.length === jobs.length && suite.jobs.every(job => jobs.includes(job)))
      if (!known) {
        throw new Error('this suite is not among the reports read last, read them again')
      }
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { ...answer, ...await forge.testCases(repository, await used, pipelineId, jobs, after), error: null }
    } catch (error) {
      return { ...answer, error: this.failure(key, error, used) }
    }
  }

  /**
   * Lists the files a pipeline of an integration kept, the pipeline being one of those read last for the same target.
   * @param key The integration.
   * @param id The number the interface gave the read.
   * @param target Whose pipelines hold it.
   * @param pipelineId The identifier of the pipeline.
   * @returns The files, or why they could not be read.
   */
  async artifacts (key: string, id: number, target: ForgePipelineTarget, pipelineId: string): Promise<ForgeArtifactsPayload> {
    const answer = { key, id, artifacts: [] }
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      if (!this._pipelines.get(forgePipelinesName(key, target))?.pipelines.some(pipeline => pipeline.id === pipelineId)) {
        throw new Error(`${pipelineId} is not among the pipelines read last, read them again`)
      }
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      const artifacts = await forge.pipelineArtifacts(repository, await used, pipelineId)
      this.keep(this._artifacts, `${key}#${pipelineId}`, artifacts)
      return { ...answer, artifacts, error: null }
    } catch (error) {
      return { ...answer, error: this.failure(key, error, used) }
    }
  }

  /**
   * Gives the address the devtool serves a file kept by a pipeline at, the file read from the forge each time the
   * address is opened and never kept; only a file listed last for the pipeline is served.
   * @param key The integration.
   * @param id The number the interface gave the request.
   * @param pipelineId The identifier of the pipeline.
   * @param artifactId The identifier of the file.
   * @returns The address, or why the file cannot be served.
   */
  artifactAddress (key: string, id: number, pipelineId: string, artifactId: string): ForgeArtifactAddressPayload {
    const answer = { key, id }
    try {
      const source = this.pullRequestSource(key)
      const artifact = this._artifacts.get(`${key}#${pipelineId}`)?.find(entry => entry.id === artifactId)
      if (!artifact) {
        throw new Error(`${artifactId} is not among the files listed last, list them again`)
      }
      if (artifact.expired) {
        throw new Error(`${artifact.name} is no longer kept by the forge`)
      }
      const address = this._host.media.address({
        kind: 'stream',
        identity: `artifact:${key}:${pipelineId}:${artifact.id}`,
        size: artifact.size,
        open: async () => this.openArtifact(key, source, artifact)
      }, 'application/zip')
      return { ...answer, address, error: null }
    } catch (error) {
      return { ...answer, address: null, error: this.failure(key, error, null) }
    }
  }

  /**
   * Opens a file kept by a pipeline as a stream, while the integration still reads the same repository.
   * @param key The integration.
   * @param source The integration as it was when the file was listed.
   * @param artifact The file.
   * @returns The stream, null when the integration changed or the forge no longer holds the file.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  private async openArtifact (key: string, source: ForgeSource, artifact: ForgeArtifact): Promise<Readable | null> {
    const current = this._sources.get(key)
    if (!current || !readsAlike(source, current)) {
      return null
    }
    const { repository, forge } = this.forgeOf(current)
    const used = this.token(key, current)
    try {
      const body = (await forge.artifactFile(repository, await used, artifact))?.body
      return body ? Readable.fromWeb(body as WebReadableStream<Uint8Array>) : null
    } catch (error) {
      this.failure(key, error, used)
      throw error
    }
  }

  /**
   * Renders a text as the forge of an integration shows it, the files it links served by the devtool.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param id The number the interface gave the read.
   * @param text The text, in Markdown.
   * @returns The HTML, or why the forge could not render it.
   */
  async markdown (key: string, id: number, text: string): Promise<ForgeMarkdownPayload> {
    const source = this._sources.get(key)
    if (!source) {
      return { key, id, html: null, media: {}, error: `no integration ${key}` }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { key, id, html: await forge.renderMarkdown(repository, await used, text), media: this.uploads(key, source, [text]), error: null }
    } catch (error) {
      return { key, id, html: null, media: {}, error: this.failure(key, error, used) }
    }
  }

  /**
   * Sends a file to the forge of an integration, to attach it to a text.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param id The number the interface gave the sending.
   * @param name The name of the file.
   * @param mime Its media type.
   * @param data Its content, in base64.
   * @returns The Markdown linking the file, or why the forge refused it.
   */
  async upload (key: string, id: number, name: string, mime: string, data: string): Promise<ForgeUploadPayload> {
    const source = this._sources.get(key)
    if (!source) {
      return { key, id, markdown: null, error: `no integration ${key}` }
    }
    const bytes = Buffer.from(data, 'base64')
    if (bytes.byteLength > MAX_FORGE_UPLOAD_BYTES) {
      return { key, id, markdown: null, error: `${name} is larger than ${MAX_FORGE_UPLOAD_BYTES / 1024 / 1024} MiB` }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { key, id, markdown: await forge.uploadFile(repository, await used, path.basename(name) || 'file', mime || 'application/octet-stream', bytes), error: null }
    } catch (error) {
      return { key, id, markdown: null, error: this.failure(key, error, used) }
    }
  }

  /**
   * Reads the end of the log of a job of a pipeline of an integration.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param target Whose pipelines hold the job.
   * @param job The job, as its pipeline gives it.
   * @param reply Sends the log.
   */
  async jobLog (key: string, target: ForgePipelineTarget, job: string, reply: (payload: ForgeJobLogPayload) => Promise<void>): Promise<void> {
    const source = this._sources.get(key)
    if (!source) {
      await reply({ key, target, job, error: `no integration ${key}`, sections: null, truncated: false, later: false })
      return
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      await reply({ key, target, job, error: null, ...await forge.jobLog(repository, await used, job) })
    } catch (error) {
      await reply({ key, target, job, error: this.failure(key, error, used), sections: null, truncated: false, later: false })
    }
  }

  /**
   * Does something to an item of an integration, or to one of its comments, discussions or checks, then reads the item,
   * its timeline and its pipelines when they were read, again for the interface that asked; the end of an action done is
   * sent once what it changed is read again, the timeline alone for a comment, so that what it changed shows as it ends,
   * the end of an action refused at once. The items of the integration are read again behind it when the action changes
   * what its lists show.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param number The number of the item.
   * @param id The number the interface gave the action.
   * @param action What is done.
   * @param reply Sends the end of the action and what was read again.
   */
  async act (key: string, number: number, id: number, action: ForgeAction, reply: ForgeActionReplies): Promise<void> {
    const source = this._sources.get(key)
    if (!source) {
      await reply.action({ key, number, id, error: `no integration ${key}` })
      return
    }
    let used: Promise<string | null> | null = null
    let error: string | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      const token = await used
      const detail = this._items.get(`${key}#${number}`)?.detail ?? await forge.detail(repository, token, source.kind, number)
      if (!detail) {
        throw new Error(`no item ${number} in ${repository.path}`)
      }
      await forge.act(repository, token, source.kind, number, detail, action)
    } catch (failure) {
      error = this.failure(key, failure, used)
    }
    if (error !== null) {
      await reply.action({ key, number, id, error })
    }
    if (LISTED_ACTIONS.has(action.type)) {
      this.refreshChanged(key)
    }
    const name = `${key}#${number}`
    const pipelines = this._pipelines.get(name)?.count
    this._items.delete(name)
    this._timelines.delete(name)
    this._pipelines.delete(name)
    const timeline = this.timeline(key, number, null, reply.timeline)
    const rest = Promise.all([this.item(key, number, reply.item), pipelines === undefined ? null : this.pipelines(key, number, reply.pipelines, pipelines)])
    try {
      await (changesTimelineOnly(action) ? timeline : Promise.all([timeline, rest]))
    } finally {
      if (error === null) {
        await reply.action({ key, number, id, error })
      }
    }
    await rest
  }

  /**
   * Lists the workflows a person may start on a branch of the repository of an integration.
   * @param key The integration.
   * @param id The number the interface gave the read.
   * @param branch The branch.
   * @returns The workflows, null on a forge running the one pipeline of the branch, or why they could not be read.
   */
  async workflows (key: string, id: number, branch: string): Promise<ForgeWorkflowsPayload> {
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { key, id, workflows: await forge.workflows(repository, await used, branch), error: null }
    } catch (error) {
      return { key, id, workflows: null, error: this.failure(key, error, used) }
    }
  }

  /**
   * Does something to the pipelines of a branch or of the whole repository of an integration, then reads those pipelines
   * again for the interface that asked; the end of an action done is sent once they are read again, the end of an action
   * refused at once.
   * @param key The integration.
   * @param target Whose pipelines are read again.
   * @param id The number the interface gave the action.
   * @param action What is done.
   * @param reply Sends the end of the action and the pipelines read again.
   */
  async actOnPipelines (key: string, target: ForgePipelineTarget, id: number, action: ForgePipelineAction, reply: Pick<ForgeActionReplies, 'action' | 'pipelines'>): Promise<void> {
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      await forge.actOnPipelines(repository, await used, action)
    } catch (error) {
      await reply.action({ key, number: null, id, error: this.failure(key, error, used) })
      return
    }
    try {
      const name = forgePipelinesName(key, target)
      const count = this._pipelines.get(name)?.count
      this._pipelines.delete(name)
      await this.pipelines(key, target, reply.pipelines, count)
    } finally {
      await reply.action({ key, number: null, id, error: null })
    }
  }

  /**
   * Gives an address of the devtool to each file uploaded to the forge of an integration that texts of its items link to,
   * the file read through the forge with the token of the integration when the address is asked for.
   * @param key The integration.
   * @param source What reading its items needed when the texts were read.
   * @param texts The texts, in Markdown.
   * @returns The address of each file, by its path among the uploads, `<secret>/<name>`.
   */
  private uploads (key: string, source: ForgeSource, texts: string[]): Record<string, string> {
    const found = new Set(texts.flatMap(text => [...text.matchAll(UPLOAD_LINK)].map(match => `${match[1]}/${match[2]}`)))
    return Object.fromEntries([...found].map(upload => [upload, this._host.media.address({
      kind: 'stream',
      identity: `forge-upload:${key}:${upload}`,
      size: null,
      open: async () => this.openUpload(key, source, upload)
    }, mediaTypeOf(upload) ?? 'application/octet-stream')]))
  }

  /**
   * Opens a file uploaded to the forge of an integration, while the integration still reads it as it did.
   * @param key The integration.
   * @param source What reading its items needed when the file was offered.
   * @param upload The path of the file among the uploads, `<secret>/<name>`.
   * @returns The bytes, null when the integration changed or was removed since, or when the forge has no such file.
   * @throws When the forge refuses or cannot be reached.
   */
  private async openUpload (key: string, source: ForgeSource, upload: string): Promise<Readable | null> {
    const current = this._sources.get(key)
    if (!current || !readsAlike(source, current)) {
      return null
    }
    const { repository, forge } = this.forgeOf(current)
    const used = this.token(key, current)
    try {
      const body = (await forge.upload(repository, await used, upload))?.body
      return body ? Readable.fromWeb(body as WebReadableStream<Uint8Array>) : null
    } catch (error) {
      this.failure(key, error, used)
      throw error
    }
  }

  /**
   * Keeps what was read last of an integration under a name, what was read longest ago forgotten beyond
   * {@link KEPT_READS}.
   * @param kept Where it is kept.
   * @param name Its name.
   * @param value What was read.
   */
  private keep<T> (kept: Map<string, T>, name: string, value: T): void {
    kept.delete(name)
    kept.set(name, value)
    for (const oldest of kept.keys()) {
      if (kept.size <= KEPT_READS) {
        break
      }
      kept.delete(oldest)
    }
  }

  /**
   * Reads what the forge of an integration suggests for a filter of its list, or for a text: people, labels,
   * milestones, or the pull requests and issues a text may refer to.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param id The number the interface gave the read.
   * @param field What is suggested, as the interface sent it.
   * @param search Words the suggestions hold, as the interface sent them.
   * @param after Where the page starts, as the page before it gave it, absent for the first page.
   * @param kinds For references, the kinds of items suggested, as the interface sent them, absent for every kind.
   * @returns A page of the suggestions, or why they could not be read.
   */
  async options (key: string, id: number, field: unknown, search: unknown, after: unknown, kinds: unknown): Promise<ForgeOptionsPayload> {
    const asked: ForgeOptionField = OPTION_FIELDS.find(known => known === field) ?? 'users'
    const start = typeof after === 'string' && after ? after : null
    const source = this._sources.get(key)
    if (!source) {
      return { key, id, field: asked, options: [], after: start, next: null, error: `no integration ${key}` }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      const token = await used
      const words = typeof search === 'string' ? search.trim().slice(0, SEARCH_LENGTH) : ''
      if (asked === 'references') {
        const wanted = Array.isArray(kinds) ? FORGE_KINDS.filter(kind => kinds.includes(kind)) : [...FORGE_KINDS]
        return { key, id, field: asked, after: start, ...(await forge.references(repository, token, wanted, words, start)), error: null }
      }
      return { key, id, after: start, ...(await forge.options(repository, token, asked, words, start)), error: null }
    } catch (error) {
      return { key, id, field: asked, options: [], after: start, next: null, error: this.failure(key, error, used) }
    }
  }

  /**
   * Reads the commits of a pull request of an integration and the files it, or part of it, changes, kept to find the
   * files whose diff is asked for next.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param target Which of its changes, null for the whole pull request.
   * @returns The commits and files, or why they could not be read.
   */
  async changes (key: string, number: number, target: ForgeChangesTarget | null): Promise<ForgeChangesPayload> {
    const payload = { key, number, target }
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      const changes = await forge.pullRequestChanges(repository, await used, number, target)
      this.keep(this._changes, changesKey(key, number, target), changes)
      return { ...payload, ...changes, error: null }
    } catch (error) {
      return { ...payload, commits: [], base: null, head: null, files: [], truncated: false, error: this.failure(key, error, used) }
    }
  }

  /**
   * Gives the commits and files of a pull request of an integration, or of part of it, as read last, to show at once
   * while they are read again.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param target Which of its changes, null for the whole pull request.
   * @returns The changes read last, null when none were.
   */
  keptChanges (key: string, number: number, target: ForgeChangesTarget | null): ForgeChangesPayload | null {
    const changes = this._changes.get(changesKey(key, number, target))
    return changes ? { key, number, target, ...changes, error: null } : null
  }

  /**
   * Reads the diff of a file of a pull request of an integration, or of part of it, among the files read last for it:
   * the file at the commit compared with, under its former path when renamed, against the file changed.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param target Which of its changes, null for the whole pull request.
   * @param file The path of the file.
   * @returns The diff, or why it could not be read.
   */
  async diff (key: string, number: number, target: ForgeChangesTarget | null, file: string): Promise<ForgeDiffPayload> {
    const payload = { key, number, target, path: file }
    let used: Promise<string | null> | null = null
    try {
      const source = this.pullRequestSource(key)
      const changes = this._changes.get(changesKey(key, number, target))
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
      const kept = `${key}\0${beforeCommit ?? ''}\0${change.from ?? change.path}\0${afterCommit ?? ''}\0${change.path}`
      const known = this._diffs.get(kept)
      if (known) {
        this._diffs.delete(kept)
        this._diffs.set(kept, known)
        return { ...payload, content: known.content, error: null }
      }
      used = this.token(key, source)
      const token = await used
      const absent = { kind: 'absent' } as const
      const [before, after] = await Promise.all([
        beforeCommit === null ? absent : forge.fileSide(repository, token, beforeCommit, change.from ?? change.path),
        afterCommit === null ? absent : forge.fileSide(repository, token, afterCommit, change.path)
      ])
      const content = diffOf(before, after)
      this.keepDiff(kept, content)
      return { ...payload, content, error: null }
    } catch (error) {
      return { ...payload, content: null, error: this.failure(key, error, used) }
    }
  }

  /**
   * Keeps the diff of a file between two commits, which never changes, dropping those read least lately past
   * {@link KEPT_DIFF_LENGTH}.
   * @param name The integration, the commits and the paths the diff is read at.
   * @param content The diff.
   */
  private keepDiff (name: string, content: ForgeDiffPayload['content']): void {
    const length = JSON.stringify(content).length
    this._diffLength -= this._diffs.get(name)?.length ?? 0
    this._diffs.delete(name)
    if (length > KEPT_DIFF_LENGTH) {
      return
    }
    this._diffs.set(name, { content, length })
    this._diffLength += length
    for (const [oldest, entry] of this._diffs) {
      if (this._diffLength <= KEPT_DIFF_LENGTH) {
        break
      }
      this._diffs.delete(oldest)
      this._diffLength -= entry.length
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
   * Finds the persons of the forge of an integration the authors of commits are.
   * @param key The integration.
   * @param authors The authors, by email and name.
   * @returns The picture and username of each author, by email in lower case, null when the forge does not know them.
   * @throws {Error} When no integration has that key, no forge hosts it, or the forge refuses or fails.
   */
  async avatars (key: string, authors: readonly GitAvatarAuthor[]): Promise<Record<string, GitAvatar | null>> {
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
   * Reads what the forge of an integration tells of a person, kept {@link USER_KEPT_MS} once read, a failure never kept.
   * @param key The integration.
   * @param username The username of the person.
   * @returns The person, or why it could not be read.
   */
  async user (key: string, username: unknown): Promise<ForgeUserPayload> {
    const name = typeof username === 'string' ? username : ''
    const answer = { key, username: name }
    if (!USERNAME.test(name)) {
      return { ...answer, user: null, error: `${name} is not a username` }
    }
    const kept = this._users.get(`${key}\0${name}`)
    if (kept && Date.now() - kept.at < USER_KEPT_MS) {
      return kept.payload
    }
    const source = this._sources.get(key)
    if (!source) {
      return { ...answer, user: null, error: `no integration ${key}` }
    }
    let used: Promise<string | null> | null = null
    let payload: ForgeUserPayload
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      payload = { ...answer, user: await forge.user(repository, await used, name), error: null }
    } catch (error) {
      return { ...answer, user: null, error: this.failure(key, error, used) }
    }
    this._users.delete(`${key}\0${name}`)
    this._users.set(`${key}\0${name}`, { at: Date.now(), payload })
    for (const oldest of this._users.keys()) {
      if (this._users.size <= KEPT_USERS) {
        break
      }
      this._users.delete(oldest)
    }
    return payload
  }

  /**
   * Reads what the forge of an integration tells of a pull request, an issue or a commit of any of its repositories,
   * read again each time.
   * @param key The integration, whose token the forge is asked with.
   * @param target The pull request, the issue or the commit.
   * @returns What the forge tells of it, null when it holds none or could not be read.
   */
  async target (key: string, target: ForgeTarget): Promise<ForgeTargetPayload> {
    const source = this._sources.get(key)
    if (!source || !isForgeTarget(target)) {
      return { key, target, card: null }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository: own, forge } = this.forgeOf(source)
      const repository = { host: own.host, path: target.path, webUrl: `${new URL(own.webUrl).origin}/${target.path}` }
      used = this.token(key, source)
      const token = await used
      if (target.kind === 'commits') {
        const commit = await forge.commit(repository, token, target.id)
        return { key, target, card: { title: commit.subject, state: null, author: commit.author || null, labels: [], date: commit.date } }
      }
      const { item } = target.kind === 'pullRequests' ? await forge.pullRequest(repository, token, Number(target.id)) : await forge.issue(repository, token, Number(target.id))
      return { key, target, card: item && { title: item.title, state: item.state, author: item.author?.name ?? null, labels: item.labels, date: null } }
    } catch (error) {
      this.failure(key, error, used)
      return { key, target, card: null }
    }
  }

  /**
   * Reads the versions the forge of an integration keeps of a comment, read again each time.
   * @param key The integration.
   * @param noteId The identifier of the comment.
   * @returns The versions, or why they could not be read.
   */
  async noteVersions (key: string, noteId: unknown): Promise<ForgeNoteVersionsPayload> {
    const id = typeof noteId === 'string' ? noteId : ''
    const answer = { key, noteId: id, versions: [] }
    const source = this._sources.get(key)
    if (!id || !source) {
      return { ...answer, error: id ? `no integration ${key}` : 'no comment' }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { ...answer, versions: await forge.noteVersions(repository, await used, id), error: null }
    } catch (error) {
      return { ...answer, error: this.failure(key, error, used) }
    }
  }

  /**
   * Finds the pull requests of the repository of an integration holding a commit.
   * @param key The integration.
   * @param id The number the interface gave the read.
   * @param sha The hash of the commit, whole or its start.
   * @returns Their numbers, or why they could not be read.
   */
  async commitRequests (key: string, id: number, sha: unknown): Promise<ForgeCommitRequestsPayload> {
    const hash = typeof sha === 'string' ? sha : ''
    const answer = { key, id, sha: hash, numbers: [] }
    const source = this._sources.get(key)
    if (!COMMIT_START.test(hash) || !source) {
      return { ...answer, error: source ? `${hash} is not the hash of a commit` : `no integration ${key}` }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { ...answer, numbers: await forge.commitRequests(repository, await used, hash), error: null }
    } catch (error) {
      return { ...answer, error: this.failure(key, error, used) }
    }
  }

  /**
   * Reads what the form opening an issue in the repository of an integration listing issues offers, read again each
   * time.
   * @param key The integration.
   * @param id The number the interface gave the read.
   * @returns The form, or why it could not be read.
   */
  async issueForm (key: string, id: number): Promise<ForgeIssueFormPayload> {
    const empty = { key, id, canCreate: false, templates: [], defaultTemplate: null, defaultBody: null, blank: true, contactLinks: [], types: [] }
    const source = this._sources.get(key)
    if (source?.kind !== 'issues') {
      return { ...empty, error: `no integration ${key} listing issues` }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { ...empty, ...(await forge.issueForm(repository, await used)), error: null }
    } catch (error) {
      return { ...empty, error: this.failure(key, error, used) }
    }
  }

  /**
   * Opens an issue in the repository of an integration listing issues, then reads its items again.
   * @param key The integration.
   * @param id The number the interface gave the creation.
   * @param input What the issue is opened with, as the interface sent it.
   * @returns The issue opened, or why it was not.
   */
  async createIssue (key: string, id: number, input: unknown): Promise<ForgeIssueCreatedPayload> {
    const answer = { key, id, issue: null }
    const source = this._sources.get(key)
    if (source?.kind !== 'issues') {
      return { ...answer, error: `no integration ${key} listing issues` }
    }
    const read = issueInputOf(input)
    if (typeof read === 'string') {
      return { ...answer, error: read }
    }
    let used: Promise<string | null> | null = null
    let created: ForgeIssueCreatedPayload
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      created = { ...answer, issue: await forge.createIssue(repository, await used, read), error: null }
    } catch (error) {
      return { ...answer, error: this.failure(key, error, used) }
    }
    this.refreshChanged(key)
    return created
  }

  /**
   * Reads what the form opening a pull request in the repository of an integration listing pull requests offers for
   * a source and a target branch, and keeps their comparison, whose files are then read as the changes of
   * {@link FORGE_COMPARED_BRANCHES}.
   * @param key The integration.
   * @param id The number the interface gave the read.
   * @param source The source branch, null before one is chosen.
   * @param target The target branch, null for the default branch.
   * @returns The form, or why it could not be read.
   */
  async pullRequestForm (key: string, id: number, source: unknown, target: unknown): Promise<ForgePullRequestFormPayload> {
    const empty: ForgePullRequestFormPayload = {
      key,
      id,
      canCreate: false,
      defaultBranch: '',
      source: null,
      target: '',
      existing: null,
      comparison: null,
      templates: [],
      defaultTemplate: null,
      title: '',
      body: '',
      labels: [],
      milestone: null,
      draft: false,
      fields: { assignees: false, multipleAssignees: false, reviewers: false, labels: false, milestone: false, removeSourceBranch: null, squash: 'never', mergeAfter: false },
      error: null
    }
    const from = source === null ? null : branchOf(source)
    const into = target === null ? null : branchOf(target)
    if ((source !== null && !from) || (target !== null && !into)) {
      return { ...empty, error: 'The branches of the pull request cannot be read' }
    }
    let used: Promise<string | null> | null = null
    try {
      const integration = this.pullRequestSource(key)
      const { repository, forge } = this.forgeOf(integration)
      used = this.token(key, integration)
      const form = await forge.pullRequestForm(repository, await used, from, into)
      if (form.comparison) {
        this.keep(this._changes, changesKey(key, FORGE_COMPARED_BRANCHES, forgeComparisonTarget(form.comparison)), form.comparison)
      }
      return { ...form, key, id, error: null }
    } catch (error) {
      return { ...empty, error: this.failure(key, error, used) }
    }
  }

  /**
   * Opens a pull request in the repository of an integration listing pull requests, or sets again the fields of one
   * opened before that the forge refused then, then reads its items again.
   * @param key The integration.
   * @param id The number the interface gave the creation.
   * @param input What the pull request is opened with, as the interface sent it.
   * @param number The pull request opened before whose fields are set again, null to open one.
   * @returns The pull request, the fields the forge refused, or why it was not opened.
   */
  async createPullRequest (key: string, id: number, input: unknown, number: unknown): Promise<ForgePullRequestCreatedPayload> {
    const answer = { key, id, pullRequest: null, failures: [] }
    const read = pullRequestInputOf(input)
    if (typeof read === 'string') {
      return { ...answer, error: read }
    }
    if (number !== null && !(Number.isInteger(number) && (number as number) > 0)) {
      return { ...answer, error: 'The pull request opened before cannot be read' }
    }
    let used: Promise<string | null> | null = null
    let created: ForgePullRequestCreatedPayload
    try {
      const integration = this.pullRequestSource(key)
      const { repository, forge } = this.forgeOf(integration)
      used = this.token(key, integration)
      const opened = await forge.createPullRequest(repository, await used, read, number as number | null)
      created = { key, id, pullRequest: { number: opened.number, url: opened.url }, failures: opened.failures, error: null }
    } catch (error) {
      return { ...answer, error: this.failure(key, error, used) }
    }
    this.refreshChanged(key)
    return created
  }

  /**
   * Gives the branch a pull request resolving an issue of an integration listing issues is opened from, created on the
   * forge when the issue has none yet.
   * @param key The integration of the issues.
   * @param id The number the interface gave the request.
   * @param number The number of the issue, as the interface sent it.
   * @returns The branch, or why there is none.
   */
  async createIssueBranch (key: string, id: number, number: unknown): Promise<ForgeIssueBranchPayload> {
    const answer = { key, id, branch: null, created: false }
    const source = this._sources.get(key)
    if (source?.kind !== 'issues') {
      return { ...answer, error: `no integration ${key} listing issues` }
    }
    if (!(Number.isInteger(number) && (number as number) > 0)) {
      return { ...answer, error: 'The issue cannot be read' }
    }
    let used: Promise<string | null> | null = null
    try {
      const { repository, forge } = this.forgeOf(source)
      used = this.token(key, source)
      return { key, id, ...(await forge.createIssueBranch(repository, await used, number as number)), error: null }
    } catch (error) {
      return { ...answer, error: this.failure(key, error, used) }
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

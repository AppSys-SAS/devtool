import { shallowRef } from 'vue'
import type { ForgeTarget, ForgeTargetPayload, ForgeAction, ForgeActionPayload, ForgeEntry, ForgeItemPayload, ForgeKind, ForgeJobLogPayload, ForgeLocalPayload, ForgeListPayload, ForgeMarkdownPayload, ForgePipelineAction, ForgePipelinesPayload, ForgePipelineTarget, ForgeWorkflowsPayload, ForgeReportsPayload, ForgeTestCasesPayload, ForgeFindingsPayload, ForgeListQuery, ForgeOptionField, ForgeOptionsPayload, ForgeUploadPayload, ForgeUserPayload, ForgeIssueCreatedPayload, ForgeNoteVersionsPayload, ForgeCommitRequestsPayload, ForgeArtifactAddressPayload, ForgeArtifactsPayload, ForgeIssueBranchPayload, ForgeIssueFormPayload, ForgeIssueInput, ForgePullRequestCreatedPayload, ForgePullRequestFormPayload, ForgePullRequestInput } from '@appsys-sas/devtool-shared'
import { forgePipelinesName, LIST_PAGE_SIZE, MAX_FORGE_UPLOAD_BYTES } from '@appsys-sas/devtool-shared'
import { refreshedEntries } from '@/lib/forge-refresh'
import wsStore from './ws'

/** How many lists read are kept, to show again at once while they are read again. */
const KEPT_VIEWS = 20

/** A list of the items of an integration, as far as it was read. */
export interface ForgeListView {
  /** The items read, in order, each with its kind. */
  entries: ForgeEntry[]
  /** Where the next page starts, null after the last page. */
  next: string | null
  /** Whether its first page is being read, the items read before shown meanwhile. */
  loading: boolean
  /** Whether its next page is being read. */
  loadingMore: boolean
  /** Why the last read failed. */
  error: string | null
  /** Whether a first page was read since the list was asked for. */
  read: boolean
}

/** A read of a list waiting for its answer. */
interface PendingRead {
  id: number
  view: string
  after: string | null
  /** Whether the first page is read again over the entries shown, the pages read beyond it kept. */
  again: boolean
}

/**
 * Names a list of an integration.
 * @param key The integration.
 * @param query What its items match.
 * @returns Its name.
 */
export function forgeListViewKey (key: string, query: ForgeListQuery): string {
  return `${key}\n${JSON.stringify(query)}`
}

/**
 * Names a pull request, an issue or a commit a link leads to, as read through an integration.
 * @param key The integration.
 * @param target The pull request, the issue or the commit.
 * @returns Its name.
 */
function targetName (key: string, target: ForgeTarget): string {
  return [key, target.path, target.kind, target.id].join('\0')
}

/**
 * Gives the items of a page of a list with their kind.
 * @param payload The page.
 * @returns The items, each with its kind.
 */
function entriesOf (payload: ForgeListPayload): ForgeEntry[] {
  return payload.kind === 'pullRequests' ? payload.items.map(item => ({ kind: 'pullRequests', item })) : payload.items.map(item => ({ kind: 'issues', item }))
}

/**
 * Gives the form opening an issue that could not be read, offering nothing.
 * @param key The integration.
 * @param id The number of the read.
 * @param error Why it could not be read.
 * @returns The form.
 */
function unreadIssueForm (key: string, id: number, error: string): ForgeIssueFormPayload {
  return { key, id, canCreate: false, templates: [], defaultTemplate: null, defaultBody: null, blank: true, contactLinks: [], types: [], error }
}

/**
 * Writes the form opening a pull request that could not be read.
 * @param key The integration.
 * @param id The number the interface gave the read.
 * @param error Why it could not be read.
 * @returns The form, offering nothing.
 */
function unreadPullRequestForm (key: string, id: number, error: string): ForgePullRequestFormPayload {
  return {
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
    error
  }
}

/**
 * The lists of the items of the integrations as read page by page, the items read alone and what the forges suggest
 * for the filters; only the last read of each integration is applied, the answers of older reads dropped.
 */
class ForgeListsStore {
  views = shallowRef<Record<string, ForgeListView>>({})

  items = shallowRef<Record<string, ForgeItemPayload>>({})

  /** What the forges told of persons, by `<integration>\0<username>`. */
  users = shallowRef<Record<string, ForgeUserPayload>>({})
  /** The persons asked of the server and not told yet, by `<integration>\0<username>`. */
  private readonly _userReads = new Set<string>()

  /** What the forges told last of the pull requests, issues and commits links lead to, by the name `targetName` gives. */
  targets = shallowRef<Record<string, ForgeTargetPayload>>({})

  options = shallowRef<Record<string, ForgeOptionsPayload>>({})

  /** The suggestions waiting for an answer of the forge, by `<integration>\n<field>`. */
  optionsReading = shallowRef<Record<string, boolean>>({})

  /** The pipelines read, by the name `forgePipelinesName` gives them. */
  pipelines = shallowRef<Record<string, ForgePipelinesPayload>>({})
  /** The reports of the pull requests read, by `<integration>#<number>`. */
  reports = shallowRef<Record<string, ForgeReportsPayload>>({})

  /** What the devtool keeps about the items the forges do not keep, by `<integration>#<number>`. */
  local = shallowRef<Record<string, ForgeLocalPayload>>({})

  /** Why what the devtool keeps about an item could not be read or kept last, by `<integration>#<number>`. */
  localErrors = shallowRef<Record<string, string>>({})

  /** The log of the job read last among the pipelines of each target, by the name `forgePipelinesName` gives them. */
  jobLogs = shallowRef<Record<string, ForgeJobLogPayload>>({})

  private _lastId = 0

  private readonly _pending = new Map<string, PendingRead>()

  private readonly _optionReads = new Map<string, number>()

  /** The job whose log was asked for last, by the name of the pipelines holding it. */
  private readonly _jobReads = new Map<string, string>()

  /** How many of the last pipelines of each target are asked for, by the name `forgePipelinesName` gives them. */
  pipelineCounts = shallowRef<Record<string, number>>({})

  /** The names of the pipelines read again after a read that failed. */
  pipelineRetries = shallowRef<ReadonlySet<string>>(new Set())

  /** What the last suggestions asked for of each filter were searched with, to read their next page alike. */
  private readonly _optionSearches = new Map<string, { search: string, kinds: ForgeKind[] | null }>()

  /** The actions waiting for their end, by number: the item or pipelines they are done to, and what is told once they end. */
  private readonly _actions = new Map<number, { item: string, resolve: (error: string | null) => void }>()

  /** What was read again of each item while an action on it waited for its end, applied once it ends, by item. */
  private readonly _held = new Map<string, (() => void)[]>()

  /**
   * Keeps what was read again of an item, or of the pipelines of a branch or repository, while an action on it waits
   * for its end, so that what the action changed shows at the moment it ends.
   * @param key The integration.
   * @param target The number of the item, or whose pipelines were read.
   * @param apply Shows what was read.
   * @returns Whether it was kept, else it is to be shown now.
   */
  holdWhileActing (key: string, target: ForgePipelineTarget, apply: () => void): boolean {
    const item = forgePipelinesName(key, target)
    if (![...this._actions.values()].some(action => action.item === item)) {
      return false
    }
    this._held.set(item, [...this._held.get(item) ?? [], apply])
    return true
  }

  /**
   * Shows what was kept of an item while actions on it waited, once none waits any more.
   * @param item The item, `<integration>#<number>`, or the name of the pipelines.
   */
  private releaseHeld (item: string): void {
    if ([...this._actions.values()].some(action => action.item === item)) {
      return
    }
    const held = this._held.get(item) ?? []
    this._held.delete(item)
    held.forEach(apply => apply())
  }

  /**
   * Does something to an item of a forge, or to one of its comments, discussions or checks, the item and its timeline
   * read again once done.
   * @param key The integration.
   * @param number The number of the item.
   * @param action What is done.
   * @returns Why the forge refused it or could not be reached, null once done.
   */
  act (key: string, number: number, action: ForgeAction): Promise<string | null> {
    if (!wsStore.ready.value) {
      return Promise.resolve('The devtool is not connected')
    }
    this._lastId += 1
    const id = this._lastId
    return new Promise(resolve => {
      this._actions.set(id, { item: `${key}#${number}`, resolve })
      wsStore.send('forgeAction', { key, number, id, action })
    })
  }

  /**
   * Does something to the pipelines of a branch or of the whole repository of an integration, read again once done.
   * @param key The integration listing the pull requests of the repository.
   * @param target Whose pipelines are shown.
   * @param action What is done.
   * @returns Why the forge refused it or could not be reached, null once done.
   */
  actOnPipelines (key: string, target: ForgePipelineTarget, action: ForgePipelineAction): Promise<string | null> {
    if (!wsStore.ready.value) {
      return Promise.resolve('The devtool is not connected')
    }
    this._lastId += 1
    const id = this._lastId
    return new Promise(resolve => {
      this._actions.set(id, { item: forgePipelinesName(key, target), resolve })
      wsStore.send('forgePipelineAction', { key, target, id, action })
    })
  }

  private readonly _workflowReads = new Map<number, (payload: ForgeWorkflowsPayload) => void>()

  /**
   * Lists the workflows a person may start on a branch.
   * @param key The integration listing the pull requests of the repository.
   * @param branch The branch.
   * @returns The workflows, null on a forge running the one pipeline of the branch, or why they could not be read.
   */
  readWorkflows (key: string, branch: string): Promise<ForgeWorkflowsPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, workflows: null, error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._workflowReads.set(id, resolve)
      wsStore.send('forgeWorkflowsRead', { key, id, branch })
    })
  }

  /**
   * Takes the workflows of a branch sent by the server.
   * @param payload The workflows, or why they could not be read.
   */
  loadWorkflows (payload: ForgeWorkflowsPayload): void {
    this._workflowReads.get(payload.id)?.(payload)
    this._workflowReads.delete(payload.id)
  }

  /**
   * Takes the end of an action sent by the server: what was read again of its item meanwhile shows, then the end is
   * told, both before the page is drawn again.
   * @param payload The end of the action.
   */
  loadAction (payload: ForgeActionPayload): void {
    const action = this._actions.get(payload.id)
    if (!action) {
      return
    }
    this._actions.delete(payload.id)
    this.releaseHeld(action.item)
    action.resolve(payload.error)
  }

  private readonly _commitReads = new Map<number, (payload: ForgeCommitRequestsPayload) => void>()

  /**
   * Finds the pull requests of the repository of an integration holding a commit.
   * @param key The integration.
   * @param sha The hash of the commit, whole or its start.
   * @returns Their numbers, or why they could not be read.
   */
  commitRequests (key: string, sha: string): Promise<ForgeCommitRequestsPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, sha, numbers: [], error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._commitReads.set(id, resolve)
      wsStore.send('forgeCommitRequestsRead', { key, id, sha })
    })
  }

  /**
   * Takes the pull requests holding a commit sent by the server.
   * @param payload Their numbers, or why they could not be read.
   */
  loadCommitRequests (payload: ForgeCommitRequestsPayload): void {
    this._commitReads.get(payload.id)?.(payload)
    this._commitReads.delete(payload.id)
  }

  private readonly _creations = new Map<number, (payload: ForgeIssueCreatedPayload) => void>()

  /**
   * Opens an issue in the repository of an integration listing issues.
   * @param key The integration.
   * @param input What the issue is opened with.
   * @returns The issue opened, or why it was not.
   */
  createIssue (key: string, input: ForgeIssueInput): Promise<ForgeIssueCreatedPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, issue: null, error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._creations.set(id, resolve)
      wsStore.send('forgeIssueCreate', { key, id, input })
    })
  }

  /** The forms opening an issue read last, by integration, null while one is read. */
  issueForms = shallowRef<Record<string, ForgeIssueFormPayload | null>>({})
  /** The number of the last read of the form of each integration, an older answer then left aside. */
  private readonly _issueFormReads = new Map<string, number>()

  /**
   * Reads again what the form opening an issue in the repository of an integration offers.
   * @param key The integration listing the issues.
   */
  readIssueForm (key: string): void {
    this._lastId += 1
    const id = this._lastId
    this._issueFormReads.set(key, id)
    if (!wsStore.ready.value) {
      this.issueForms.value = { ...this.issueForms.value, [key]: unreadIssueForm(key, id, 'The devtool is not connected') }
      return
    }
    this.issueForms.value = { ...this.issueForms.value, [key]: null }
    wsStore.send('forgeIssueFormRead', { key, id })
  }

  /**
   * Takes the form opening an issue sent by the server, unless a later read was asked for.
   * @param payload The form, or why it could not be read.
   */
  loadIssueForm (payload: ForgeIssueFormPayload): void {
    if (this._issueFormReads.get(payload.key) === payload.id) {
      this.issueForms.value = { ...this.issueForms.value, [payload.key]: payload }
    }
  }

  /**
   * Takes the end of the creation of an issue sent by the server.
   * @param payload The end of the creation.
   */
  loadIssueCreated (payload: ForgeIssueCreatedPayload): void {
    this._creations.get(payload.id)?.(payload)
    this._creations.delete(payload.id)
  }

  private readonly _pullRequestFormReads = new Map<number, (payload: ForgePullRequestFormPayload) => void>()

  /**
   * Reads what the form opening a pull request offers for a source and a target branch.
   * @param key The integration listing the pull requests.
   * @param source The source branch, null before one is chosen.
   * @param target The target branch, null for the default branch.
   * @returns The form, or why it could not be read.
   */
  readPullRequestForm (key: string, source: string | null, target: string | null): Promise<ForgePullRequestFormPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve(unreadPullRequestForm(key, id, 'The devtool is not connected'))
    }
    return new Promise(resolve => {
      this._pullRequestFormReads.set(id, resolve)
      wsStore.send('forgePullRequestFormRead', { key, id, source, target })
    })
  }

  /**
   * Takes the form opening a pull request sent by the server.
   * @param payload The form, or why it could not be read.
   */
  loadPullRequestForm (payload: ForgePullRequestFormPayload): void {
    this._pullRequestFormReads.get(payload.id)?.(payload)
    this._pullRequestFormReads.delete(payload.id)
  }

  private readonly _pullRequestCreations = new Map<number, (payload: ForgePullRequestCreatedPayload) => void>()

  /**
   * Opens a pull request in the repository of an integration listing pull requests, or sets again the fields of one
   * opened before that the forge refused then.
   * @param key The integration.
   * @param input What the pull request is opened with.
   * @param number The pull request opened before, null to open one.
   * @returns The pull request, the fields the forge refused, or why it was not opened.
   */
  createPullRequest (key: string, input: ForgePullRequestInput, number: number | null): Promise<ForgePullRequestCreatedPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, pullRequest: null, failures: [], error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._pullRequestCreations.set(id, resolve)
      wsStore.send('forgePullRequestCreate', { key, id, input, number })
    })
  }

  private readonly _artifactReads = new Map<number, (payload: ForgeArtifactsPayload) => void>()

  /**
   * Lists the files a pipeline kept.
   * @param key The integration listing the pull requests.
   * @param target Whose pipelines hold it.
   * @param pipelineId The identifier of the pipeline.
   * @returns The files, or why they could not be read.
   */
  readArtifacts (key: string, target: ForgePipelineTarget, pipelineId: string): Promise<ForgeArtifactsPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, artifacts: [], error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._artifactReads.set(id, resolve)
      wsStore.send('forgeArtifactsRead', { key, id, target, pipelineId })
    })
  }

  /**
   * Takes the files of a pipeline sent by the server.
   * @param payload The files, or why they could not be read.
   */
  loadArtifacts (payload: ForgeArtifactsPayload): void {
    this._artifactReads.get(payload.id)?.(payload)
    this._artifactReads.delete(payload.id)
  }

  private readonly _testCaseReads = new Map<number, (payload: ForgeTestCasesPayload) => void>()

  /**
   * Reads a page of the tests of a suite of the reports of a pull request.
   * @param key The integration listing the pull requests.
   * @param number The number of the pull request.
   * @param pipelineId The identifier of the pipeline of the reports.
   * @param jobs The jobs whose results the suite gathers.
   * @param after Where the page starts, null for the first one.
   * @returns The tests, or why they could not be read.
   */
  readTestCases (key: string, number: number, pipelineId: string, jobs: string[], after: string | null): Promise<ForgeTestCasesPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, cases: [], next: null, error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._testCaseReads.set(id, resolve)
      wsStore.send('forgeTestCasesRead', { key, id, number, pipelineId, jobs, after })
    })
  }

  /**
   * Takes a page of tests sent by the server.
   * @param payload The tests, or why they could not be read.
   */
  loadTestCases (payload: ForgeTestCasesPayload): void {
    this._testCaseReads.get(payload.id)?.(payload)
    this._testCaseReads.delete(payload.id)
  }

  private readonly _artifactAddresses = new Map<number, (payload: ForgeArtifactAddressPayload) => void>()

  /**
   * Gives the address the devtool serves a file kept by a pipeline at.
   * @param key The integration listing the pull requests.
   * @param pipelineId The identifier of the pipeline.
   * @param artifactId The identifier of the file, as the pipeline listed it last.
   * @returns The address, or why the file cannot be served.
   */
  artifactAddress (key: string, pipelineId: string, artifactId: string): Promise<ForgeArtifactAddressPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, address: null, error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._artifactAddresses.set(id, resolve)
      wsStore.send('forgeArtifactAddressRead', { key, id, pipelineId, artifactId })
    })
  }

  /**
   * Takes the address of a file of a pipeline sent by the server.
   * @param payload The address, or why the file cannot be served.
   */
  loadArtifactAddress (payload: ForgeArtifactAddressPayload): void {
    this._artifactAddresses.get(payload.id)?.(payload)
    this._artifactAddresses.delete(payload.id)
  }

  private readonly _issueBranches = new Map<number, (payload: ForgeIssueBranchPayload) => void>()

  /**
   * Gives the branch a pull request resolving an issue is opened from, created on the forge when the issue has none.
   * @param key The integration listing the issues.
   * @param number The number of the issue.
   * @returns The branch, or why there is none.
   */
  createIssueBranch (key: string, number: number): Promise<ForgeIssueBranchPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, branch: null, created: false, error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._issueBranches.set(id, resolve)
      wsStore.send('forgeIssueBranchCreate', { key, id, number })
    })
  }

  /**
   * Takes the branch of an issue sent by the server.
   * @param payload The branch, or why there is none.
   */
  loadIssueBranch (payload: ForgeIssueBranchPayload): void {
    this._issueBranches.get(payload.id)?.(payload)
    this._issueBranches.delete(payload.id)
  }

  /**
   * Takes the end of the creation of a pull request sent by the server.
   * @param payload The end of the creation.
   */
  loadPullRequestCreated (payload: ForgePullRequestCreatedPayload): void {
    this._pullRequestCreations.get(payload.id)?.(payload)
    this._pullRequestCreations.delete(payload.id)
  }

  /** The versions of comments read last, by `<integration>\0<comment>`, null while they are read. */
  noteVersions = shallowRef<Record<string, ForgeNoteVersionsPayload | null>>({})

  /**
   * Reads again the versions the forge keeps of a comment.
   * @param key The integration.
   * @param noteId The identifier of the comment.
   */
  readNoteVersions (key: string, noteId: string): void {
    if (!wsStore.ready.value) {
      this.loadNoteVersions({ key, noteId, versions: [], error: 'The devtool is not connected' })
      return
    }
    this.noteVersions.value = { ...this.noteVersions.value, [`${key}\0${noteId}`]: null }
    wsStore.send('forgeNoteVersionsRead', { key, noteId })
  }

  /**
   * Takes the versions of a comment sent by the server.
   * @param payload The versions, or why they could not be read.
   */
  loadNoteVersions (payload: ForgeNoteVersionsPayload): void {
    this.noteVersions.value = { ...this.noteVersions.value, [`${payload.key}\0${payload.noteId}`]: payload }
  }

  private readonly _answers = new Map<number, (payload: ForgeMarkdownPayload | ForgeUploadPayload) => void>()

  /**
   * Sends a request whose answer the server numbers as the interface did, and waits for it.
   * @param type The type of the message.
   * @param data What the message holds besides its number.
   * @param failed The answer given when the devtool is or gets disconnected.
   * @returns The answer.
   */
  private ask<T extends ForgeMarkdownPayload | ForgeUploadPayload> (type: string, data: Record<string, unknown>, failed: (error: string) => T): Promise<T> {
    if (!wsStore.ready.value) {
      return Promise.resolve(failed('The devtool is not connected'))
    }
    this._lastId += 1
    const id = this._lastId
    return new Promise(resolve => {
      this._answers.set(id, answer => resolve(answer as T))
      wsStore.send(type, { ...data, id })
    })
  }

  /**
   * Renders a text as the forge of an integration shows it.
   * @param key The integration.
   * @param text The text, in Markdown.
   * @returns The HTML, or why the forge could not render it.
   */
  renderMarkdown (key: string, text: string): Promise<ForgeMarkdownPayload> {
    return this.ask('forgeMarkdownRead', { key, text }, error => ({ key, id: 0, html: null, media: {}, error }))
  }

  /**
   * Sends a file to the forge of an integration, to attach it to a text.
   * @param key The integration.
   * @param file The file.
   * @returns The Markdown linking the file, or why it was refused.
   */
  async upload (key: string, file: File): Promise<ForgeUploadPayload> {
    if (file.size > MAX_FORGE_UPLOAD_BYTES) {
      return { key, id: 0, markdown: null, error: `${file.name} is larger than ${MAX_FORGE_UPLOAD_BYTES / 1024 / 1024} MiB` }
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for (let start = 0; start < bytes.length; start += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
    }
    return this.ask('forgeUpload', { key, name: file.name, mime: file.type, data: btoa(binary) }, error => ({ key, id: 0, markdown: null, error }))
  }

  /**
   * Takes an answer of the server to a numbered request.
   * @param payload The answer.
   */
  loadAnswer (payload: ForgeMarkdownPayload | ForgeUploadPayload): void {
    this._answers.get(payload.id)?.(payload)
    this._answers.delete(payload.id)
  }

  /**
   * Reads the first page of a list, the items read before for the same query shown meanwhile.
   * @param key The integration.
   * @param query What the items match, and their order.
   */
  read (key: string, query: ForgeListQuery): void {
    const view = forgeListViewKey(key, query)
    this.supersede(key, view)
    const known = this.views.value[view]
    this.setView(view, { entries: known?.entries ?? [], next: known?.next ?? null, loading: true, loadingMore: false, error: null, read: known?.read ?? false })
    this.send(key, view, query, null)
  }

  /**
   * Reads the first page of a list shown again, its entries staying shown and the pages read beyond it kept, unless a
   * page of it is being read or it was never read.
   * @param key The integration.
   * @param query What the items match, and their order.
   */
  refresh (key: string, query: ForgeListQuery): void {
    const view = forgeListViewKey(key, query)
    const known = this.views.value[view]
    if (!known?.read || known.loading || known.loadingMore) {
      return
    }
    this.setView(view, { ...known, loading: true, error: null })
    this.send(key, view, query, null, true)
  }

  /**
   * Reads the next page of a list, unless a page of it is being read or it has no other page.
   * @param key The integration.
   * @param query What the items match, and their order.
   */
  readMore (key: string, query: ForgeListQuery): void {
    const view = forgeListViewKey(key, query)
    const known = this.views.value[view]
    if (!known?.next || known.loading || known.loadingMore) {
      return
    }
    this.setView(view, { ...known, loadingMore: true, error: null })
    this.send(key, view, query, known.next)
  }

  /**
   * Takes a page of a list sent by the server, unless a newer read of its integration replaced the one it answers; a
   * page the server kept is shown while the page read again is awaited.
   * @param payload The page.
   */
  load (payload: ForgeListPayload): void {
    const pending = this._pending.get(payload.key)
    if (pending?.id !== payload.id) {
      return
    }
    if (payload.cached) {
      if (!pending.again) {
        this.setView(pending.view, { entries: entriesOf(payload), next: payload.next, loading: true, loadingMore: false, error: null, read: true })
      }
      return
    }
    this._pending.delete(payload.key)
    const known = this.views.value[pending.view]
    if (payload.error) {
      this.setView(pending.view, { ...(known ?? { entries: [], next: null, read: false }), loading: false, loadingMore: false, error: payload.error })
      return
    }
    const entries = entriesOf(payload)
    if (pending.again && known) {
      const kept = refreshedEntries(entries, payload.next !== null, known.entries, entry => entry.item.number)
      this.setView(pending.view, { entries: kept, next: kept.length > entries.length ? known.next : payload.next, loading: false, loadingMore: false, error: null, read: true })
      return
    }
    if (pending.after === null) {
      this.setView(pending.view, { entries, next: payload.next, loading: false, loadingMore: false, error: null, read: true })
      return
    }
    const numbers = new Set(known?.entries.map(entry => entry.item.number))
    this.setView(pending.view, {
      entries: [...(known?.entries ?? []), ...entries.filter(entry => !numbers.has(entry.item.number))],
      next: payload.next,
      loading: false,
      loadingMore: false,
      error: null,
      read: true
    })
  }

  /**
   * Gives a list as far as it was read.
   * @param key The integration.
   * @param query What its items match.
   * @returns The list, null before it is asked for.
   */
  view (key: string, query: ForgeListQuery): ForgeListView | null {
    return this.views.value[forgeListViewKey(key, query)] ?? null
  }

  /**
   * Reads an item alone.
   * @param key The integration.
   * @param number The number of the item.
   */
  readItem (key: string, number: number): void {
    wsStore.send('forgeItemRead', { key, number })
  }

  /**
   * Asks the forge of an integration what it tells of a person, unless it told it already.
   * @param key The integration.
   * @param username The username of the person.
   */
  readUser (key: string, username: string): void {
    const name = `${key}\0${username}`
    const known = this.users.value[name] as ForgeUserPayload | undefined
    if (known?.error !== null && !this._userReads.has(name)) {
      this._userReads.add(name)
      wsStore.send('forgeUserRead', { key, username })
    }
  }

  /**
   * Takes what the forge of an integration told of a person.
   * @param payload The person, or why it could not be read.
   */
  loadUser (payload: ForgeUserPayload): void {
    const name = `${payload.key}\0${payload.username}`
    this._userReads.delete(name)
    this.users.value = { ...this.users.value, [name]: payload }
  }

  /**
   * Gives what the forge of an integration told of a person.
   * @param key The integration.
   * @param username The username of the person.
   * @returns The person, or why it could not be read; null before the forge answered.
   */
  userOf (key: string, username: string): ForgeUserPayload | null {
    return this.users.value[`${key}\0${username}`] ?? null
  }

  /**
   * Asks the forge of an integration what it tells of a pull request, an issue or a commit a link leads to.
   * @param key The integration.
   * @param target The pull request, the issue or the commit.
   */
  readTarget (key: string, target: ForgeTarget): void {
    wsStore.send('forgeTargetRead', { key, target })
  }

  /**
   * Takes what the forge of an integration told of a pull request, an issue or a commit, what it told before kept when
   * it could not be read again.
   * @param payload What it told.
   */
  loadTarget (payload: ForgeTargetPayload): void {
    const name = targetName(payload.key, payload.target)
    const kept = this.targets.value[name] as ForgeTargetPayload | undefined
    this.targets.value = { ...this.targets.value, [name]: payload.card ? payload : kept ?? payload }
  }

  /**
   * Gives what the forge of an integration told of a pull request, an issue or a commit.
   * @param key The integration.
   * @param target The pull request, the issue or the commit.
   * @returns What it told, null before it answered.
   */
  targetOf (key: string, target: ForgeTarget): ForgeTargetPayload | null {
    return this.targets.value[targetName(key, target)] ?? null
  }

  /**
   * Takes an item read alone sent by the server, an item read before kept, with the reason, when reading it again
   * failed.
   * @param payload The item.
   */
  loadItem (payload: ForgeItemPayload): void {
    const name = `${payload.key}#${payload.number}`
    const kept = this.items.value[name]
    const read = payload.error !== null && kept?.item ? { ...kept, error: payload.error } : payload
    this.items.value = { ...this.items.value, [name]: read }
  }

  /**
   * Gives an item read alone.
   * @param key The integration.
   * @param number The number of the item.
   * @returns The item, null until the server sends it.
   */
  itemOf (key: string, number: number): ForgeItemPayload | null {
    return this.items.value[`${key}#${number}`] ?? null
  }

  /**
   * Reads the last pipelines of a pull request, of a branch or of the whole repository, as many as asked for last; at
   * first as many as the server read last for it, the count it answers being kept.
   * @param key The integration.
   * @param target Whose pipelines are read.
   * @param more Whether one more page of older pipelines is read than asked for last.
   */
  readPipelines (key: string, target: ForgePipelineTarget, more = false): void {
    const name = forgePipelinesName(key, target)
    const known = this.pipelineCounts.value[name]
    const count = known === undefined ? undefined : known + (more ? LIST_PAGE_SIZE : 0)
    if (count !== undefined) {
      this.pipelineCounts.value = { ...this.pipelineCounts.value, [name]: count }
    }
    if (this.pipelines.value[name]?.error) {
      this.pipelineRetries.value = new Set([...this.pipelineRetries.value, name])
    }
    wsStore.send('forgePipelinesRead', { key, target, count })
  }

  /**
   * Takes the pipelines sent by the server, unless they answer another count than the one asked for last; a read that
   * failed keeps the pipelines read before, with why it failed.
   * @param payload The pipelines.
   */
  loadPipelines (payload: ForgePipelinesPayload): void {
    const name = forgePipelinesName(payload.key, payload.target)
    const asked = this.pipelineCounts.value[name]
    if (asked !== undefined && payload.count !== asked) {
      return
    }
    if (asked === undefined) {
      this.pipelineCounts.value = { ...this.pipelineCounts.value, [name]: payload.count }
    }
    const before = this.pipelines.value[name]
    const taken = payload.error !== null && before?.pipelines.length ? { ...payload, pipelines: before.pipelines, more: before.more, startable: before.startable } : payload
    this.pipelines.value = { ...this.pipelines.value, [name]: taken }
    if (this.pipelineRetries.value.has(name)) {
      this.pipelineRetries.value = new Set([...this.pipelineRetries.value].filter(entry => entry !== name))
    }
  }

  /**
   * Tells whether the pipelines asked for last are awaited.
   * @param key The integration.
   * @param target Whose pipelines they are.
   * @returns Whether no answer for the count asked for last came yet, or for the read again of pipelines that failed.
   */
  readingPipelines (key: string, target: ForgePipelineTarget): boolean {
    const name = forgePipelinesName(key, target)
    const asked = this.pipelineCounts.value[name]
    return asked !== undefined && (this.pipelines.value[name]?.count !== asked || this.pipelineRetries.value.has(name))
  }

  /**
   * Gives the pipelines of a pull request, of a branch or of the whole repository.
   * @param key The integration.
   * @param target Whose pipelines they are.
   * @returns The pipelines, null until the server sends them.
   */
  pipelinesOf (key: string, target: ForgePipelineTarget): ForgePipelinesPayload | null {
    return this.pipelines.value[forgePipelinesName(key, target)] ?? null
  }

  /**
   * Reads the reports of a pipeline of a pull request.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param pipelineId The pipeline, null for the last one.
   */
  readReports (key: string, number: number, pipelineId: string | null = null): void {
    wsStore.send('forgeReportsRead', { key, number, pipelineId })
  }

  /**
   * Takes the reports of a pipeline of a pull request sent by the server, the reports shown before kept when they
   * could not be read again.
   * @param payload The reports.
   */
  loadReports (payload: ForgeReportsPayload): void {
    const name = `${payload.key}#${payload.number}#${payload.pipelineId ?? ''}`
    const before = this.reports.value[name]
    this.reports.value = { ...this.reports.value, [name]: payload.error && before?.reports ? { ...payload, reports: before.reports } : payload }
  }

  /**
   * Gives the reports of a pipeline of a pull request.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param pipelineId The pipeline, null for the last one.
   * @returns The reports, null until the server sends them.
   */
  reportsOf (key: string, number: number, pipelineId: string | null = null): ForgeReportsPayload | null {
    return this.reports.value[`${key}#${number}#${pipelineId ?? ''}`] ?? null
  }

  private readonly _findingReads = new Map<number, (payload: ForgeFindingsPayload) => void>()

  /**
   * Reads a page of all the findings of the security scans of a pipeline of a pull request.
   * @param key The integration listing the pull requests.
   * @param number The number of the pull request.
   * @param pipelineId The pipeline of the reports read.
   * @param after Where the page starts, null for the first one.
   * @returns The findings, or why they could not be read.
   */
  readFindings (key: string, number: number, pipelineId: string, after: string | null): Promise<ForgeFindingsPayload> {
    this._lastId += 1
    const id = this._lastId
    if (!wsStore.ready.value) {
      return Promise.resolve({ key, id, findings: [], next: null, error: 'The devtool is not connected' })
    }
    return new Promise(resolve => {
      this._findingReads.set(id, resolve)
      wsStore.send('forgeFindingsRead', { key, id, number, pipelineId, after })
    })
  }

  /**
   * Takes a page of findings sent by the server.
   * @param payload The findings, or why they could not be read.
   */
  loadFindings (payload: ForgeFindingsPayload): void {
    this._findingReads.get(payload.id)?.(payload)
    this._findingReads.delete(payload.id)
  }

  /**
   * Reads what the devtool keeps about an item: the texts being written and the files marked viewed.
   * @param key The integration.
   * @param number The number of the item.
   */
  readLocal (key: string, number: number): void {
    wsStore.send('forgeLocalRead', { key, number })
  }

  /**
   * Takes what the devtool keeps about an item, sent by the server; a failure keeps what was kept before.
   * @param payload What is kept, or why it could not be read or kept.
   */
  loadLocal (payload: ForgeLocalPayload): void {
    const name = `${payload.key}#${payload.number}`
    if (payload.error !== null) {
      this.localErrors.value = { ...this.localErrors.value, [name]: payload.error }
      return
    }
    this.local.value = { ...this.local.value, [name]: payload }
    this.localErrors.value = Object.fromEntries(Object.entries(this.localErrors.value).filter(([kept]) => kept !== name))
  }

  /**
   * Gives what the devtool keeps about an item.
   * @param key The integration.
   * @param number The number of the item.
   * @returns What is kept, null until the server sends it.
   */
  localOf (key: string, number: number): ForgeLocalPayload | null {
    return this.local.value[`${key}#${number}`] ?? null
  }

  /**
   * Keeps the text being written in a place about an item, or forgets it.
   * @param key The integration.
   * @param number The number of the item.
   * @param slot The place the text is written in.
   * @param text The text, null or blank to forget it.
   */
  keepDraft (key: string, number: number, slot: string, text: string | null): void {
    wsStore.send('forgeDraftWrite', { key, number, slot, text })
  }

  /**
   * Keeps a file of an item marked viewed with the fingerprint of its changes, or forgets the mark.
   * @param key The integration.
   * @param number The number of the item.
   * @param path The path of the file.
   * @param fingerprint The fingerprint of its changes, null to forget the mark.
   */
  keepViewed (key: string, number: number, path: string, fingerprint: string | null): void {
    wsStore.send('forgeViewedWrite', { key, number, path, fingerprint })
  }

  /**
   * Reads the log of a job of a pipeline.
   * @param key The integration.
   * @param target Whose pipelines hold the job.
   * @param job The job.
   */
  readJobLog (key: string, target: ForgePipelineTarget, job: string): void {
    this._jobReads.set(forgePipelinesName(key, target), job)
    wsStore.send('forgeJobLogRead', { key, target, job })
  }

  /**
   * Takes the log of a job sent by the server, the log of one job kept for the pipelines of each target, unless the
   * log of another job was asked for since.
   * @param payload The log.
   */
  loadJobLog (payload: ForgeJobLogPayload): void {
    const name = forgePipelinesName(payload.key, payload.target)
    if (this._jobReads.get(name) === payload.job) {
      this.jobLogs.value = { ...this.jobLogs.value, [name]: payload }
    }
  }

  /**
   * Gives the log of a job.
   * @param key The integration.
   * @param target Whose pipelines hold the job.
   * @param job The job.
   * @returns The log, null until the server sends it.
   */
  jobLogOf (key: string, target: ForgePipelineTarget, job: string): ForgeJobLogPayload | null {
    const log = this.jobLogs.value[forgePipelinesName(key, target)]
    return log?.job === job ? log : null
  }

  /**
   * Asks the forge of an integration the first page of what it suggests for a filter, only the last read of the
   * filter applied.
   * @param key The integration.
   * @param field What is suggested.
   * @param search Words the suggestions hold, empty for any.
   * @param kinds For references, the kinds of items suggested, null for every kind.
   */
  readOptions (key: string, field: ForgeOptionField, search: string, kinds: ForgeKind[] | null = null): void {
    const name = `${key}\n${field}`
    this._optionSearches.set(name, { search, kinds })
    this.sendOptionsRead(key, field, name, null)
  }

  /**
   * Asks the forge of an integration the next page of what it suggested last for a filter, searched alike, unless
   * a page is being read or the last one was read.
   * @param key The integration.
   * @param field What is suggested.
   */
  readMoreOptions (key: string, field: ForgeOptionField): void {
    const name = `${key}\n${field}`
    const next = this.options.value[name]?.next
    if (next && !this.optionsReading.value[name] && this._optionSearches.has(name)) {
      this.sendOptionsRead(key, field, name, next)
    }
  }

  /**
   * Sends a read of suggestions, numbered so that only the last read of the filter applies.
   * @param key The integration.
   * @param field What is suggested.
   * @param name The filter, `<integration>\n<field>`.
   * @param after Where the page starts, null for the first page.
   */
  private sendOptionsRead (key: string, field: ForgeOptionField, name: string, after: string | null): void {
    const { search, kinds } = this._optionSearches.get(name) ?? { search: '', kinds: null }
    this._lastId += 1
    this._optionReads.set(name, this._lastId)
    this.optionsReading.value = { ...this.optionsReading.value, [name]: true }
    wsStore.send('forgeOptionsRead', { key, id: this._lastId, field, search, after, ...(kinds ? { kinds } : {}) })
  }

  /**
   * Takes what a forge suggests for a filter, a next page added to the pages before it, unless a newer read of the
   * filter replaced the one it answers.
   * @param payload The suggestions.
   */
  loadOptions (payload: ForgeOptionsPayload): void {
    const name = `${payload.key}\n${payload.field}`
    if (this._optionReads.get(name) !== payload.id) {
      return
    }
    const before = this.options.value[name]
    const kept = payload.after !== null && before?.field === payload.field && !payload.error
      ? { ...payload, options: [...before.options, ...payload.options] } as ForgeOptionsPayload
      : payload
    this.options.value = { ...this.options.value, [name]: kept }
    this.optionsReading.value = { ...this.optionsReading.value, [name]: false }
  }

  /**
   * Tells whether suggestions of a filter wait for an answer of the forge.
   * @param key The integration.
   * @param field What is suggested.
   * @returns Whether a read is waiting.
   */
  readingOptions (key: string, field: ForgeOptionField): boolean {
    return this.optionsReading.value[`${key}\n${field}`] === true
  }

  /**
   * Gives what a forge suggested last for a filter.
   * @param key The integration.
   * @param field What is suggested.
   * @returns The suggestions, null before the first answer.
   */
  optionsOf<F extends ForgeOptionField> (key: string, field: F): Extract<ForgeOptionsPayload, { field: F }> | null {
    return (this.options.value[`${key}\n${field}`] as Extract<ForgeOptionsPayload, { field: F }> | undefined) ?? null
  }

  /**
   * Forgets the reads waiting for an answer, which a closed connection will never give.
   */
  disconnected (): void {
    this._pending.clear()
    this._userReads.clear()
    this._optionReads.clear()
    this.optionsReading.value = {}
    const actions = [...this._actions.values()]
    this._actions.clear()
    const held = [...this._held.values()].flat()
    this._held.clear()
    held.forEach(apply => apply())
    actions.forEach(action => action.resolve('The connection to the devtool closed before the forge answered'))
    this._creations.forEach((resolve, id) => resolve({ key: '', id, issue: null, error: 'The connection to the devtool closed before the forge answered' }))
    this._creations.clear()
    this._pullRequestFormReads.forEach((resolve, id) => resolve(unreadPullRequestForm('', id, 'The connection to the devtool closed before the forge answered')))
    this._pullRequestFormReads.clear()
    this._pullRequestCreations.forEach((resolve, id) => resolve({ key: '', id, pullRequest: null, failures: [], error: 'The connection to the devtool closed before the forge answered' }))
    this._pullRequestCreations.clear()
    this._issueBranches.forEach((resolve, id) => resolve({ key: '', id, branch: null, created: false, error: 'The connection to the devtool closed before the forge answered' }))
    this._issueBranches.clear()
    this._artifactReads.forEach((resolve, id) => resolve({ key: '', id, artifacts: [], error: 'The connection to the devtool closed before the forge answered' }))
    this._artifactReads.clear()
    this._workflowReads.forEach((resolve, id) => resolve({ key: '', id, workflows: null, error: 'The connection to the devtool closed before the forge answered' }))
    this._workflowReads.clear()
    this._artifactAddresses.forEach((resolve, id) => resolve({ key: '', id, address: null, error: 'The connection to the devtool closed before the forge answered' }))
    this._artifactAddresses.clear()
    this._testCaseReads.forEach((resolve, id) => resolve({ key: '', id, cases: [], next: null, error: 'The connection to the devtool closed before the forge answered' }))
    this._testCaseReads.clear()
    this._findingReads.forEach((resolve, id) => resolve({ key: '', id, findings: [], next: null, error: 'The connection to the devtool closed before the forge answered' }))
    this._findingReads.clear()
    this._commitReads.forEach((resolve, id) => resolve({ key: '', id, sha: '', numbers: [], error: 'The connection to the devtool closed before the forge answered' }))
    this._commitReads.clear()
    this.issueForms.value = Object.fromEntries(Object.entries(this.issueForms.value).map(([key, form]) => [key, form ?? unreadIssueForm(key, 0, 'The connection to the devtool closed before the forge answered')]))
    this.noteVersions.value = Object.fromEntries(Object.entries(this.noteVersions.value).map(([name, payload]) => {
      const [key, noteId] = name.split('\0')
      return [name, payload ?? { key, noteId, versions: [], error: 'The connection to the devtool closed before the forge answered' }]
    }))
    this._answers.forEach(resolve => resolve({ key: '', id: 0, html: null, media: {}, markdown: null, error: 'The connection to the devtool closed before the forge answered' }))
    this._answers.clear()
    this.views.value = Object.fromEntries(Object.entries(this.views.value).map(([name, view]) => [name, { ...view, loading: false, loadingMore: false }]))
  }

  /**
   * Stops waiting for the read of another list of an integration, which no longer shows.
   * @param key The integration.
   * @param view The list read next.
   */
  private supersede (key: string, view: string): void {
    const pending = this._pending.get(key)
    if (pending && pending.view !== view) {
      const known = this.views.value[pending.view]
      if (known) {
        this.setView(pending.view, { ...known, loading: false, loadingMore: false })
      }
    }
  }

  /**
   * Sends the read of a page of a list, the only one of its integration whose answer is applied.
   * @param key The integration.
   * @param view The list.
   * @param query What its items match.
   * @param after Where the page starts, null for the first page.
   * @param again Whether the first page is read again over the entries shown, the pages read beyond it kept.
   */
  private send (key: string, view: string, query: ForgeListQuery, after: string | null, again = false): void {
    this._lastId += 1
    this._pending.set(key, { id: this._lastId, view, after, again })
    wsStore.send('forgeListRead', { key, id: this._lastId, query, after })
  }

  /**
   * Keeps a list, the lists read longest ago forgotten beyond {@link KEPT_VIEWS}.
   * @param view The name of the list.
   * @param value The list.
   */
  private setView (view: string, value: ForgeListView): void {
    const kept = Object.entries(this.views.value).filter(([name]) => name !== view).slice(-(KEPT_VIEWS - 1))
    this.views.value = { ...Object.fromEntries(kept), [view]: value }
  }
}

export default new ForgeListsStore()

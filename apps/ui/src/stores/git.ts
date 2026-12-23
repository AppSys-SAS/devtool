import { type ShallowRef, shallowRef, watch } from 'vue'
import type {
  ForgeChangesPayload,
  ForgeDiffPayload,
  ForgeKind,
  ForgeTarget,
  GitBranchesPayload,
  GitBranchListPayload,
  GitBranchLostPayload,
  GitAuthorsPayload,
  GitAvatar,
  GitAvatarsPayload,
  GitBlamePayload,
  GitRequestDownloadPayload,
  GitConflictPayload,
  GitConflictPromptPayload,
  GitReflogPayload,
  GitStashFilesPayload,
  GitStashListPayload,
  GitCommitFilesPayload,
  GitDiffPayload,
  GitDiffTarget,
  GitFileHistoryPayload,
  GitRepositoriesPayload,
  GitRepositoryPayload,
  GitResultPayload,
  GitSavedPayload,
  GitSyncPayload,
  GitTreeOrderPayload,
  GitTreePayload
} from '@appsys-sas/devtool-shared'
import { type ForgeChangesTarget, forgeChangesTargetName } from '@appsys-sas/devtool-shared'
import type { GitTreeLoader, KeptTreeGraph } from '@/lib/git-tree'

/**
 * Names the diff of a file.
 * @param target The file.
 * @returns The name.
 */
export function diffKey (target: GitDiffTarget): string {
  if ('worktree' in target) {
    return `${target.repository}\0${target.worktree}\0disk\0${target.commit}\0${target.from}\0${target.path}`
  }
  if ('checkout' in target) {
    return `${target.repository}\0${target.checkout}\0${target.staged}\0${target.path}`
  }
  return 'stash' in target ? `${target.repository}\0stash\0${target.stash}\0${target.path}` : `${target.repository}\0${target.base ?? ''}\0${target.tip}\0${target.path}`
}

/**
 * Names the blame of a file: of a checkout, as on disk, or as a commit holds it.
 * @param checkout The folder of the checkout, null for a file read in a commit.
 * @param commit The commit the file is read in, null for a file of a checkout.
 * @param path The path of the file.
 * @returns The name.
 */
export function blameKey (checkout: string | null, commit: string | null, path: string): string {
  return JSON.stringify([checkout, commit, path])
}

/**
 * Names the files of a range of commits of a repository.
 * @param repository The identifier of the repository.
 * @param base The commit the range starts after, null for the first parent of the tip.
 * @param tip The last commit of the range.
 * @returns The name.
 */
export function commitFilesKey (repository: string, base: string | null, tip: string): string {
  return `${repository}\0${base ?? ''}\0${tip}`
}

/**
 * Names the patch or the diff of a pull request at its last commit.
 * @param repository The identifier of the repository.
 * @param format A patch or a diff.
 * @param head The whole hash of its last commit.
 * @returns The name.
 */
export function requestDownloadKey (repository: string, format: 'patch' | 'diff', head: string): string {
  return `${repository}\0${format}\0${head}`
}

/**
 * Names the changes of a pull request, or of part of it.
 * @param key The integration.
 * @param number The number of the pull request.
 * @param target Which of its changes, null for the whole pull request.
 * @returns The name.
 */
export function forgeChangesKey (key: string, number: number, target: ForgeChangesTarget | null): string {
  return `${key}\0${number}\0${forgeChangesTargetName(target)}`
}

/**
 * Names a checkout of a repository.
 * @param repository The identifier of the repository.
 * @param checkout The folder of the checkout.
 * @returns The name.
 */
export function checkoutKey (repository: string, checkout: string): string {
  return `${repository}\0${checkout}`
}

/**
 * Names local branches of a repository taken together, whatever their order.
 * @param repository The identifier of the repository.
 * @param branches The branches.
 * @returns The name.
 */
export function branchesKey (repository: string, branches: readonly string[]): string {
  return [repository, ...[...branches].sort()].join('\0')
}

/**
 * The most answers kept of each kind, such as diffs or files of commits, of the repositories and of the pull requests,
 * those read least lately dropped first.
 */
const KEPT_READS = 100

/**
 * Adds an entry read last to entries kept, dropping those read least lately past {@link KEPT_READS}.
 * @param entries The entries, by name, those read least lately first.
 * @param key The name of the entry.
 * @param value The entry.
 * @returns The entries kept, the one added last.
 */
function keptLatest<T> (entries: Readonly<Record<string, T>>, key: string, value: T): Record<string, T> {
  const next = { ...entries }
  delete next[key]
  next[key] = value
  for (const old of Object.keys(next).slice(0, -KEPT_READS)) {
    delete next[old]
  }
  return next
}

/**
 * Gives a value kept for the session of the browser tab, so that a reload shows it at once until the server answers;
 * a value the tab cannot keep or read back is left as it starts.
 * @param key The name it is kept under.
 * @param initial The value before any is kept.
 * @param valid Tells whether a value read back has the expected form.
 * @returns The value.
 */
export function keptForSession<T> (key: string, initial: T, valid: (value: unknown) => value is T): ShallowRef<T> {
  let start = initial
  try {
    const read: unknown = JSON.parse(globalThis.sessionStorage?.getItem(key) ?? 'null')
    if (read !== null && valid(read)) {
      start = read
    }
  } catch {
    start = initial
  }
  const value = shallowRef<T>(start)
  watch(value, next => {
    try {
      globalThis.sessionStorage?.setItem(key, JSON.stringify(next))
    } catch {
      globalThis.sessionStorage?.removeItem(key)
    }
  })
  return value
}

/**
 * Gives entries kept across a reload of the browser tab, written as the tab is left and taken back as it starts, so
 * that a reload shows them at once until the server answers; past what the tab can keep, the entries kept first are
 * left out, and entries written by another version of the interface are not taken back. They are taken out of the
 * storage of the tab once read back, leaving its room to the states written while the tab is shown.
 * @param name The name they are kept under.
 * @param version Names the version of the interface writing and reading them.
 * @returns The entries, by name, those kept first first.
 */
export function keptUntilReload<T> (name: string, version: string = import.meta.url): ShallowRef<Record<string, T>> {
  const key = `${name}:${version}`
  let start: Record<string, T> = {}
  try {
    const read: unknown = JSON.parse(globalThis.sessionStorage?.getItem(key) ?? 'null')
    if (isRecord(read)) {
      start = read
    }
  } catch {
    start = {}
  }
  const storage = globalThis.sessionStorage as Storage | undefined
  const stored = storage ? Array.from({ length: storage.length }, (_entry, index) => storage.key(index)) : []
  for (const entry of stored) {
    if (entry?.startsWith(`${name}:`)) {
      storage?.removeItem(entry)
    }
  }
  const value = shallowRef<Record<string, T>>(start)
  globalThis.addEventListener?.('pagehide', () => {
    const entries = Object.entries(value.value)
    for (let count = entries.length; count > 0; count = Math.floor(count / 2)) {
      try {
        globalThis.sessionStorage?.setItem(key, JSON.stringify(Object.fromEntries(entries.slice(-count))))
        return
      } catch {
        globalThis.sessionStorage?.removeItem(key)
      }
    }
  })
  return value
}

/**
 * Tells whether a value is an object of values by key, as kept by {@link keptForSession}.
 * @param value The value.
 * @returns Whether it is.
 */
function isRecord (value: unknown): value is Record<string, never> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The repositories of the Git page as the server read them last, and the answers to what the page asked about them:
 * branches, diffs, files of commits, pushes and pulls, pages of history, refusals, and the changes of pull requests.
 */
class GitStore {
  /** The repositories, kept for the session so that a reload shows them at once. */
  repositories = keptForSession<GitRepositoryPayload[] | null>('devtool-git-repositories', null, (value): value is GitRepositoryPayload[] => Array.isArray(value))
  /** Whether the repositories are being read. */
  reading = shallowRef(false)
  /** The branches each checkout may switch to, kept for the session so that a reload shows them at once. */
  branches = keptForSession<Record<string, GitBranchesPayload>>('devtool-git-branches', {}, isRecord)
  /** The branches of each repository as its Branches tab shows them, kept for the session so that a reload shows them at once. */
  branchLists = keptForSession<Record<string, GitBranchListPayload>>('devtool-git-branch-lists', {}, isRecord)
  /** The commits only a local branch holds, by repository and branch, as `checkoutKey` joins them. */
  branchLost = shallowRef<Record<string, GitBranchLostPayload>>({})
  /** The stashes of each repository, kept for the session so that a reload shows them at once. */
  stashLists = keptForSession<Record<string, GitStashListPayload>>('devtool-git-stashes', {}, isRecord)
  /** The files of each stash, by repository and hash, as `checkoutKey` joins them, kept across a reload. */
  stashFiles = keptUntilReload<GitStashFilesPayload>('devtool-git-stash-files')
  /** The versions of each conflicted file read, by checkout and path, as `checkoutKey` joins them. */
  conflicts = shallowRef<Record<string, GitConflictPayload>>({})
  /** The blame of each file read and still shown, as {@link blameKey} names them. */
  blames = shallowRef<Record<string, GitBlamePayload>>({})
  /** The pages of the history of a file read for the request asked last, the first page first; null for none. */
  fileHistory = shallowRef<{ request: number, pages: GitFileHistoryPayload[] } | null>(null)
  /** The authors of the commits of each repository read, by identifier of the repository, kept for the session. */
  authors = keptForSession<Record<string, GitAuthorsPayload>>('devtool-git-authors', {}, isRecord)
  /**
   * The picture and username of the authors of each repository read, by identifier of the repository then email in
   * lower case, each with when it was read; both null for an author the forge does not know.
   */
  avatars = shallowRef<Record<string, Record<string, GitAvatar & { at: number }>>>({})
  /** The addresses of the patches and diffs of pull requests the server gave, by {@link requestDownloadKey}. */
  requestDownloads = shallowRef<Record<string, GitRequestDownloadPayload>>({})
  /** The positions HEAD of each checkout held, as last read, by folder. */
  reflogs = shallowRef<Record<string, GitReflogPayload>>({})
  /** The prompt read last of an agent resolving the conflicts of each checkout, by folder. */
  conflictPrompts = shallowRef<Record<string, GitConflictPromptPayload>>({})
  /** The files of each commit or range read, as {@link commitFilesKey} names them, kept across a reload. */
  commitFiles = keptUntilReload<GitCommitFilesPayload>('devtool-git-commit-files')
  sync = shallowRef<GitSyncPayload | null>(null)
  /** Why the last change asked in a checkout was refused, by checkout. */
  results = shallowRef<Record<string, string | null>>({})
  /** The answers to writes of files with their edits, not taken yet. */
  saved = shallowRef<GitSavedPayload[]>([])
  /** The changes of each pull request read, by key, number and target, kept across a reload. */
  forgeChanges = keptUntilReload<ForgeChangesPayload>('devtool-forge-changes')
  /** The graph of the top of the history of each repository, by identifier, kept across a reload. */
  treeGraphs = keptUntilReload<KeptTreeGraph>('devtool-git-graphs')
  /**
   * The diffs read, as {@link diffKey} names them, those read least lately first, kept across a reload after the lists
   * of files and the graphs, which take less room.
   */
  diffs = keptUntilReload<GitDiffPayload>('devtool-git-diffs')
  /** The diffs of pull requests read, those read least lately first, kept across a reload. */
  forgeDiffs = keptUntilReload<ForgeDiffPayload>('devtool-forge-diffs')
  /** The history of each repository, by identifier, kept while the page is left so that it shows again at once. */
  readonly treeLoaders = new Map<string, GitTreeLoader>()

  /**
   * Takes the repositories sent by the server.
   * @param payload The repositories.
   */
  loadRepositories (payload: GitRepositoriesPayload): void {
    this.repositories.value = payload.repositories
    this.reading.value = false
    const shown = new Set(payload.repositories.map(repository => repository.id))
    for (const id of this.treeLoaders.keys()) {
      if (!shown.has(id)) {
        this.treeLoaders.delete(id)
      }
    }
  }

  /**
   * Takes the branches of a repository.
   * @param payload The branches.
   */
  loadBranches (payload: GitBranchesPayload): void {
    this.branches.value = { ...this.branches.value, [payload.repository]: payload }
  }

  /**
   * Takes the branches of a repository for its Branches tab.
   * @param payload The branches.
   */
  loadBranchList (payload: GitBranchListPayload): void {
    this.branchLists.value = { ...this.branchLists.value, [payload.repository]: payload }
  }

  /**
   * Takes the versions of a conflicted file.
   * @param payload The versions.
   */
  loadConflict (payload: GitConflictPayload): void {
    this.conflicts.value = { ...this.conflicts.value, [checkoutKey(payload.checkout, payload.path)]: payload }
  }

  /**
   * Takes the blame of a file.
   * @param payload The blame.
   */
  loadBlame (payload: GitBlamePayload): void {
    this.blames.value = { ...this.blames.value, [blameKey(payload.checkout, payload.commit, payload.path)]: payload }
  }

  /**
   * Forgets the blame of a file, before it is read again or once it is no longer shown.
   * @param checkout The folder of the checkout, null for a file read in a commit.
   * @param commit The commit the file is read in, null for a file of a checkout.
   * @param path The path of the file.
   */
  forgetBlame (checkout: string | null, commit: string | null, path: string): void {
    const key = blameKey(checkout, commit, path)
    if (key in this.blames.value) {
      const { [key]: _forgotten, ...rest } = this.blames.value
      this.blames.value = rest
    }
  }

  /**
   * Starts the history of a file asked by a request, the pages read before for another request forgotten.
   * @param request The number of the request, null to forget the history shown.
   */
  askFileHistory (request: number | null): void {
    this.fileHistory.value = request === null ? null : { request, pages: [] }
  }

  /**
   * Takes a page of the history of a file, kept only for the request asked last and when it starts where the pages
   * read end.
   * @param payload The page.
   */
  loadFileHistory (payload: GitFileHistoryPayload): void {
    const shown = this.fileHistory.value
    const last = shown?.pages.at(-1)
    const follows = last ? JSON.stringify(last.next) === JSON.stringify(payload.after) : payload.after === null
    if (shown?.request === payload.request && follows) {
      this.fileHistory.value = { request: shown.request, pages: [...shown.pages, payload] }
    }
  }

  /**
   * Takes the authors of the commits of a repository.
   * @param payload The authors.
   */
  loadAuthors (payload: GitAuthorsPayload): void {
    this.authors.value = { ...this.authors.value, [payload.repository]: payload }
  }

  /**
   * Takes pictures and usernames of authors of a repository, those read before kept.
   * @param payload The authors.
   */
  loadAvatars (payload: GitAvatarsPayload): void {
    const at = Date.now()
    const read = Object.fromEntries(Object.entries(payload.avatars).map(([email, author]) => [email, { url: author?.url ?? null, username: author?.username ?? null, at }]))
    this.avatars.value = { ...this.avatars.value, [payload.repository]: { ...this.avatars.value[payload.repository], ...read } }
  }

  /**
   * Gives the integration whose forge knows the authors of the commits of a repository: its first one.
   * @param id The identifier of the repository.
   * @returns The key of the integration, null when the repository has none or before the repositories are read.
   */
  authorsForge (id: string): string | null {
    return this.repositories.value?.find(repository => repository.id === id)?.integrations[0]?.key ?? null
  }

  /**
   * Gives the repository whose page shows the pull requests or the issues of an integration.
   * @param key The integration.
   * @returns The repository, null when no repository shows them or before the repositories are read.
   */
  repositoryShowing (key: string): GitRepositoryPayload | null {
    return this.repositories.value?.find(repository => repository.integrations.some(integration => integration.key === key)) ?? null
  }

  /**
   * Gives the repository of an integration when git may read and change it.
   * @param key The integration.
   * @returns The repository, null when none shows the integration, when git is off for it or before they are read.
   */
  repositoryWithGit (key: string): GitRepositoryPayload | null {
    const repository = this.repositoryShowing(key)
    return repository?.limited ? null : repository
  }

  /**
   * Gives the integration that reads best the pull requests, the issues or the commits of a repository of a forge: one
   * listing that kind in that repository, else any of that repository, else the integration asking when it is on that
   * forge, else any on that forge.
   * @param repositoryUrl The address of the repository on the forge.
   * @param kind What is read.
   * @param asking The integration asking, preferred to those reading as well, with the address of its repository.
   * @returns The key of the integration and the name of its forge, null when none is on that forge.
   */
  integrationReading (repositoryUrl: string, kind: ForgeTarget['kind'], asking: { key: string, provider: string | null, url: string }): { key: string, provider: string | null } | null {
    const integrations = [asking, ...(this.repositories.value ?? []).flatMap(repository => repository.integrations)
      .map(entry => ({ key: entry.key, provider: entry.integration.provider?.name ?? null, url: entry.integration.url, kind: entry.integration.type }))]
    const { origin } = new URL(repositoryUrl)
    const ofRepository = integrations.filter(entry => entry.url.replace(/\/+$/, '').toLowerCase() === repositoryUrl.toLowerCase())
    const ofKind = ofRepository.filter(entry => 'kind' in entry && entry.kind === kind)
    return ofKind.find(entry => entry.key === asking.key) ?? ofKind[0] ?? ofRepository[0] ?? integrations.find(entry => new URL(entry.url).origin === origin) ?? null
  }

  /**
   * Gives the integration listing the items of a kind in the repository of an integration.
   * @param key The integration.
   * @param kind The kind of the items.
   * @param own The kind the integration itself lists.
   * @returns The integration, itself when it lists that kind, null when the repository lists none of it.
   */
  integrationBeside (key: string, kind: ForgeKind, own: ForgeKind): string | null {
    if (kind === own) {
      return key
    }
    return this.repositoryShowing(key)?.integrations.find(entry => entry.integration.type === kind)?.key ?? null
  }

  /**
   * Takes the address of the patch or the diff of a pull request, or why it was refused.
   * @param payload The address.
   */
  loadRequestDownload (payload: GitRequestDownloadPayload): void {
    this.requestDownloads.value = { ...this.requestDownloads.value, [requestDownloadKey(payload.repository, payload.format, payload.head)]: payload }
  }

  /**
   * Forgets the answer about the patch or the diff of a pull request, so that only the answer asked for next is taken.
   * @param repository The identifier of the repository.
   * @param format A patch or a diff.
   * @param head The whole hash of its last commit.
   */
  forgetRequestDownload (repository: string, format: 'patch' | 'diff', head: string): void {
    const { [requestDownloadKey(repository, format, head)]: forgotten, ...kept } = this.requestDownloads.value
    if (forgotten) {
      this.requestDownloads.value = kept
    }
  }

  /**
   * Takes the positions HEAD of a checkout held.
   * @param payload The positions.
   */
  loadReflog (payload: GitReflogPayload): void {
    this.reflogs.value = { ...this.reflogs.value, [payload.checkout]: payload }
  }

  /**
   * Forgets the versions read of a conflicted file, before reading them again.
   * @param checkout The folder of the checkout.
   * @param path The path of the file.
   */
  forgetConflict (checkout: string, path: string): void {
    const { [checkoutKey(checkout, path)]: _forgotten, ...kept } = this.conflicts.value
    this.conflicts.value = kept
  }

  /**
   * Forgets the prompt read of an agent resolving the conflicts of a checkout, before reading it again.
   * @param checkout The folder of the checkout.
   */
  forgetConflictPrompt (checkout: string): void {
    const { [checkout]: _forgotten, ...kept } = this.conflictPrompts.value
    this.conflictPrompts.value = kept
  }

  /**
   * Takes the prompt of an agent resolving the conflicts of a checkout.
   * @param payload The prompt.
   */
  loadConflictPrompt (payload: GitConflictPromptPayload): void {
    this.conflictPrompts.value = { ...this.conflictPrompts.value, [payload.checkout]: payload }
  }

  /**
   * Takes the stashes of a repository.
   * @param payload The stashes.
   */
  loadStashList (payload: GitStashListPayload): void {
    this.stashLists.value = { ...this.stashLists.value, [payload.repository]: payload }
  }

  /**
   * Takes the files a stash holds.
   * @param payload The files.
   */
  loadStashFiles (payload: GitStashFilesPayload): void {
    this.stashFiles.value = keptLatest(this.stashFiles.value, checkoutKey(payload.repository, payload.stash), payload)
  }

  /**
   * Forgets the count of the commits only local branches hold, before counting them again.
   * @param repository The identifier of the repository.
   * @param branches The local branches.
   */
  forgetBranchLost (repository: string, branches: readonly string[]): void {
    const { [branchesKey(repository, branches)]: _forgotten, ...kept } = this.branchLost.value
    this.branchLost.value = kept
  }

  /**
   * Takes the commits only local branches deleted together hold, kept by repository and branches.
   * @param payload The count.
   */
  loadBranchLost (payload: GitBranchLostPayload): void {
    this.branchLost.value = { ...this.branchLost.value, [branchesKey(payload.repository, payload.branches)]: payload }
  }

  /**
   * Takes the diff of a file.
   * @param payload The diff.
   */
  loadDiff (payload: GitDiffPayload): void {
    this.diffs.value = keptLatest(this.diffs.value, diffKey(payload.target), payload)
  }

  /**
   * Takes the files of a range of commits.
   * @param payload The files.
   */
  loadCommitFiles (payload: GitCommitFilesPayload): void {
    this.commitFiles.value = keptLatest(this.commitFiles.value, commitFilesKey(payload.repository, payload.base, payload.tip), payload)
  }

  /**
   * Forgets the files read of a commit, so that only the answer to the next read gives them.
   * @param repository The repository.
   * @param base The commit the range starts after, null for the first parent of the tip.
   * @param tip The commit.
   */
  forgetCommitFiles (repository: string, base: string | null, tip: string): void {
    const key = commitFilesKey(repository, base, tip)
    this.commitFiles.value = Object.fromEntries(Object.entries(this.commitFiles.value).filter(([kept]) => kept !== key))
  }

  /**
   * Takes what a push or a pull would send or bring.
   * @param payload The commits.
   */
  loadSync (payload: GitSyncPayload): void {
    this.sync.value = payload
  }

  /**
   * Takes a page of history, given to the history being loaded.
   * @param payload The page.
   */
  loadTree (payload: GitTreePayload): void {
    this.treeLoaders.get(payload.repository)?.receive(payload)
  }

  /**
   * Keeps the graph of the top of the history of a repository across a reload.
   * @param repository The identifier of the repository.
   * @param graph The graph.
   */
  keepTreeGraph (repository: string, graph: KeptTreeGraph): void {
    this.treeGraphs.value = { ...this.treeGraphs.value, [repository]: graph }
  }

  /**
   * Takes the order of the whole history of a repository, given to the history being loaded.
   * @param payload The order.
   */
  loadTreeOrder (payload: GitTreeOrderPayload): void {
    this.treeLoaders.get(payload.repository)?.receiveOrder(payload)
  }

  /**
   * Takes why a change of a checkout was refused, or that it was made.
   * @param payload The result.
   */
  loadResult (payload: GitResultPayload): void {
    this.results.value = { ...this.results.value, [checkoutKey(payload.repository, payload.checkout)]: payload.error }
  }

  /**
   * Takes the answer to a write of a file with its edits.
   * @param payload The answer.
   */
  loadSaved (payload: GitSavedPayload): void {
    this.saved.value = [...this.saved.value, payload]
  }

  /**
   * Takes the answers to writes of files not taken yet.
   * @returns The answers, in the order they came.
   */
  takeSaved (): GitSavedPayload[] {
    const answers = this.saved.value
    if (answers.length) {
      this.saved.value = []
    }
    return answers
  }

  /**
   * Forgets why the last change of a checkout was refused, before asking for another one.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   */
  forgetResult (repository: string, checkout: string): void {
    this.results.value = { ...this.results.value, [checkoutKey(repository, checkout)]: null }
  }

  /**
   * Takes the commits and files of a pull request, or of one of its commits, forgetting the diffs read for it before
   * when its last commit changed.
   * @param payload The changes.
   */
  loadForgeChanges (payload: ForgeChangesPayload): void {
    const key = forgeChangesKey(payload.key, payload.number, payload.target)
    if (this.forgeChanges.value[key]?.head !== payload.head) {
      this.forgeDiffs.value = Object.fromEntries(Object.entries(this.forgeDiffs.value).filter(([diff]) => !diff.startsWith(`${key}\0`)))
    }
    this.forgeChanges.value = keptLatest(this.forgeChanges.value, key, payload)
  }

  /**
   * Takes the diff of a file of a pull request, kept while the page is open.
   * @param payload The diff.
   */
  loadForgeDiff (payload: ForgeDiffPayload): void {
    this.forgeDiffs.value = keptLatest(this.forgeDiffs.value, `${forgeChangesKey(payload.key, payload.number, payload.target)}\0${payload.path}`, payload)
  }
}

export default new GitStore()

import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import {
  hasHeadCommit,
  readUpstream,
  writeIndexContent,
  baseOf,
  type CheckoutStatus,
  countCommitsOnlyOn,
  countParents,
  type GitActionOutcome,
  isProtectedBranch,
  listAuthors,
  isStash,
  listTracked,
  MAX_CHANGE_BYTES,
  readConflict,
  readOperation,
  readCommitTemplate,
  readBlame,
  listBranchDetails,
  listStashes,
  listStashFiles,
  readCommitterEmail,
  readDefaultBranch,
  readStashDiff,
  stashSourceOf,
  gitPath,
  type GitWorktree,
  isBranchName,
  isIgnored,
  patternMisses,
  untrackRefusal,
  isTagName,
  listTags,
  listBranches,
  listCommitFiles,
  listGitWorktrees,
  listUntracked,
  readChangeDiff,
  readCheckoutStatus,
  readCommitDiff,
  readGitFolder,
  readLastCommit,
  readPullRange,
  readPushRange,
  readReflog,
  readEntryModes,
  readFileHistory,
  diffOf,
  readIndexCheckedOut,
  readRequestChanges,
  readRevisionSides,
  readWorkingSide,
  readTreeOrder,
  keptRefsVersion,
  onTagsRead,
  readTreePage,
  removeFromIndex,
  repositoryName,
  resolveBase,
  resolveCommit,
  restoreWorkingFiles,
  runGitAction,
  stageChanges,
  unstageChanges,
  worktreeNames
} from '@appsys-sas/devtool-git'
import type {
  GitActionRequest,
  GitOptimizeOption,
  GitActionState,
  GitBranchesPayload,
  GitBranchListPayload,
  GitBranchLostPayload,
  GitConflictPayload,
  GitConflictPromptPayload,
  GitReflogPayload,
  GitStashEntry,
  GitStashFilesPayload,
  GitBlamePayload,
  GitFileHistoryCursor,
  GitFileHistoryPayload,
  GitHistoryStart,
  GitOpenTarget,
  GitStashListPayload,
  GitChange,
  GitCheckoutPayload,
  GitLineChange,
  GitCommitFilesPayload,
  GitDiffPayload,
  GitDiffTarget,
  GitLinesAction,
  GitRepositoriesPayload,
  GitRepositoryIntegration,
  GitRepositoryOwner,
  GitRepositoryPayload,
  GitRepositorySetting,
  GitRequestDownloadPayload,
  GitRequestDownloadRequest,
  GitResultPayload,
  GitRefNames,
  GitSyncPayload,
  GitTreeFilter,
  GitTreeOrderPayload,
  GitTreePayload,
  GitAuthorsPayload,
  GitAvatar,
  GitAvatarAuthor,
  GitAvatarsPayload,
  IntegrationDefinition,
  RuntimeConfig
} from '@appsys-sas/devtool-shared'
import { applyLineChanges, AVATARS_PER_REQUEST, GIT_OPEN_TARGETS, GIT_OPTIMIZE_OPTIONS, gitIntegrationKey, integrationKey, invertLineChange, isConflict, isGitRefName, isGitTreeDate, isNewFile, isStaged, isUnstaged, logger, NO_TREE_FILTER, sortKeys, WORKTREES_FOLDER_NAME } from '@appsys-sas/devtool-shared'
import type { GitMediaShelf } from './git-media.js'
import { GitWatchers } from './git-watch.js'
import { openPlace } from './open-place.js'
import { isInFolder, realPathOf } from './utils.js'

/** What a worktree may be named: one folder of `.worktrees`, never a path. */
const WORKTREE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
/** The reference a forge keeps of the last commit of a pull request: GitLab's, then GitHub's. */
const REQUEST_REF = /^refs\/(?:merge-requests|pull)\/[1-9]\d*\/head$/
/** The whole hash of a commit, SHA-1 or SHA-256. */
const WHOLE_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
/** The integrations a repository shows, by kind. */
const REPOSITORY_KINDS = ['pullRequests', 'issues'] as const

/** What the Git page needs from the server. */
export interface GitPageHost {
  /**
   * Gives the configuration read last.
   * @returns The configuration.
   */
  config: () => RuntimeConfig
  /**
   * Sends the repositories to every page open.
   * @param payload The repositories.
   */
  publish: (payload: GitRepositoriesPayload) => Promise<void>
  /**
   * Reads which branches the forge of an integration protects.
   * @param key The integration.
   * @returns The branch names, or patterns where `*` stands for any characters.
   */
  forgeProtected: (key: string) => Promise<string[]>
  /**
   * Finds the persons of the forge of an integration the authors of commits are.
   * @param key The integration.
   * @param authors The authors, by email and name.
   * @returns The picture and username of each author, by email in lower case, null when the forge does not know them.
   */
  forgeAvatars: (key: string, authors: readonly GitAvatarAuthor[]) => Promise<Record<string, GitAvatar | null>>
  /** Where the versions of the media of the diffs are served. */
  media: Pick<GitMediaShelf, 'publish' | 'address'>
}

/** How long the branches a forge protects are kept before they are read again. */
const FORGE_PROTECTED_TTL_MS = 5 * 60 * 1000
/** How long the pictures of authors a forge shows are kept before they are read again. */
const FORGE_AVATARS_TTL_MS = 60 * 60 * 1000
/** How many pictures of authors are kept for each integration before those read too long ago are forgotten, and beyond which those a forge gave without being asked are not kept. */
const FORGE_AVATARS_KEPT = 5000
/** How many characters of the name of an author are given to the forge to find its picture. */
const AVATAR_NAME_LENGTH = 200
/** The most files a stash of some files of a checkout takes, each given to git as one argument. */
const MAX_STASHED_FILES = 1000

/** An author asked of a forge: when, and who they are there once read, undefined when the read failed. */
interface ForgeAvatar {
  at: number
  person: Promise<GitAvatar | null | undefined>
}

/**
 * Keeps the address of a picture of an author only when the page may load it: over HTTPS, from the forge rather
 * than from Gravatar, which would learn the email of the author.
 * @param url The address the forge gave, null for none.
 * @returns The address, null when it is not kept.
 */
function safeAvatarUrl (url: string | null): string | null {
  try {
    const parsed = url ? new URL(url) : null
    return parsed?.protocol === 'https:' && !/(^|\.)gravatar\.com$/i.test(parsed.hostname) ? parsed.href : null
  } catch {
    return null
  }
}

/**
 * Gives what the page is told of an author: their username, and their picture when the page may load it.
 * @param person What the forge gave, null for an author it does not know.
 * @returns The author, null when nothing is left to tell.
 */
function safeAvatar (person: GitAvatar | null): GitAvatar | null {
  const url = safeAvatarUrl(person?.url ?? null)
  const username = person?.username ?? null
  return url === null && username === null ? null : { url, username }
}

/** The commands changing the branches, tags and their remotes, run from the main working tree one at a time. */
type BranchAction = Extract<GitActionRequest, { action: 'branchCreate' | 'branchRename' | 'branchDelete' | 'branchDeleteRemote' | 'branchUpdate' | 'tagCreate' | 'tagDelete' | 'tagPush' | 'tagDeleteRemote' | 'upstreamSet' | 'optimize' }>
const BRANCH_ACTIONS: ReadonlySet<GitActionRequest['action']> = new Set<BranchAction['action']>(['branchCreate', 'branchRename', 'branchDelete', 'branchDeleteRemote', 'branchUpdate', 'tagCreate', 'tagDelete', 'tagPush', 'tagDeleteRemote', 'upstreamSet', 'optimize'])

/** The git commands of each step of the optimization of a repository, run in its main working tree. */
const OPTIMIZE_COMMANDS: Record<GitOptimizeOption, string[][]> = {
  untrackedCache: [['config', '--local', 'core.untrackedCache', 'true']],
  indexVersion: [['config', '--local', 'index.version', '4'], ['update-index', '--index-version', '4']],
  indexThreads: [['config', '--local', 'index.threads', 'true']],
  changedPaths: [['config', '--local', 'commitGraph.changedPaths', 'true']],
  fsmonitor: [['config', '--local', 'core.fsmonitor', 'true']],
  maintenance: [['maintenance', 'run', '--task=commit-graph', '--task=loose-objects', '--task=incremental-repack', '--task=pack-refs']]
}

/**
 * Gives the git commands of the steps of the optimization of a repository asked for, in the order they run.
 * @param options The steps asked for.
 * @returns The arguments of each git command.
 * @throws {Error} When no step, or a step the optimization does not know, is asked for.
 */
function optimizeCommands (options: unknown): string[][] {
  if (!Array.isArray(options) || !options.length || !options.every((option: unknown) => GIT_OPTIMIZE_OPTIONS.includes(option as GitOptimizeOption))) {
    throw new Error('not steps of the optimization of a repository')
  }
  return GIT_OPTIMIZE_OPTIONS.filter(option => options.includes(option)).flatMap(option => OPTIMIZE_COMMANDS[option])
}

/**
 * Tells whether a request changes the branches, tags or their remotes.
 * @param request The request.
 * @returns True for those.
 */
function isBranchAction (request: GitActionRequest): request is BranchAction {
  return BRANCH_ACTIONS.has(request.action)
}

/** The commands that may stop on conflicts left in their checkout. */
const CONFLICTING_ACTIONS: ReadonlySet<GitActionState['action']> = new Set(['pull', 'stashApply', 'conflictContinue', 'conflictSkip', 'cherryPick', 'revert', 'merge', 'rebase'])

/** A command changing a checkout started from the page, with what stops it while it runs. */
interface CheckoutAction {
  state: GitActionState
  controller: AbortController
}

/** A folder leading to a repository: a project, a section, or a repository of `adt.git.repositories`. */
interface Lead {
  folder: string
  /** The section or project, null for a repository of the configuration. */
  owner: GitRepositoryOwner | null
  /** Whether it asks for its repository to be read with git. */
  git: boolean
  /** Whether it asks for the list of the page to show its repository, null when it says nothing of it. */
  list: boolean | null
  declared: GitRepositorySetting | null
}

/**
 * Keeps the folders whose settings count for the repository they lead to: a section counts only where none of its
 * projects does, their settings being closer.
 * @param leads The folders leading to the repository.
 * @returns Those that count.
 */
function deciding (leads: Lead[]): Lead[] {
  const sections = new Set(leads.flatMap(({ owner }) => (owner && owner.project !== null ? [owner.section] : [])))
  return leads.filter(({ owner }) => owner?.project !== null || !sections.has(owner.section))
}

/** A repository found from the configuration, before its checkouts are read. */
export interface FoundRepository {
  id: string
  /** The folder shared by every worktree, its links resolved, empty for a missing one. */
  commonDir: string
  /** Its main working tree, the configured folder when it is missing or cannot be read. */
  path: string
  owners: GitRepositoryOwner[]
  integrations: GitRepositoryIntegration[]
  /** Whether git is off for it: nothing of it but where it lies is read, and nothing changed. */
  limited: boolean
  /** Whether the list of the page shows it. */
  listed: boolean
  declared: GitRepositorySetting | null
  /** Its worktrees as git lists them, the main one first, empty when it is missing, limited or cannot be read. */
  worktrees: GitWorktree[]
  error: string | null
}

/**
 * Names where the commands started from the Branches tab of a repository are kept, apart from those of its checkouts.
 * @param id The identifier of the repository.
 * @returns The name, which no folder can be.
 */
function branchesSlot (id: string): string {
  return `\0branches\0${id}`
}

/**
 * Names where the commands started from the Stash tab of a repository are kept, apart from those of its checkouts.
 * @param id The identifier of the repository.
 * @returns The name, which no folder can be.
 */
function stashSlot (id: string): string {
  return `\0stash\0${id}`
}

/** The most characters the label of a command shows. */
const LABEL_LENGTH = 100

/**
 * Describes git commands run one after the other as people read them, references shortened to their branch and the
 * text cut when too long.
 * @param commands The arguments of each git command.
 * @returns The label, such as `git push origin --delete feat/login`.
 */
function commandLabel (commands: readonly (readonly string[])[]): string {
  const label = commands.map(args => `git ${args.map(arg => arg.replaceAll(/refs\/(?:heads|remotes)\//g, '')).join(' ')}`).join(' && ')
  return label.length > LABEL_LENGTH ? `${label.slice(0, LABEL_LENGTH - 1)}…` : label
}

/**
 * Tells whether the folder of a worktree is gone while git still lists it.
 * @param worktree The worktree, as git lists it.
 * @returns True when its folder is missing or git marks it prunable.
 */
function isGone (worktree: GitWorktree): boolean {
  return !worktree.bare && (worktree.prunable || !existsSync(worktree.path))
}

/**
 * Replaces the content of a file, or creates it, through a new file written next to it then renamed over it, so a
 * reader never sees half of it and a link in its place is replaced rather than followed; the file is read again once
 * the new one is written, just before the rename, and left as it is when it no longer holds what it was read with. A
 * write by another process between that read and the rename is not seen, the rename then replacing it, the file system
 * offering no rename on a condition.
 * @param file The file.
 * @param content Its new content.
 * @param options The permissions it gets, the bytes it must still hold, null when it must not exist, and its name in
 *   the messages.
 * @throws When the file changed since it was read, or cannot be written or renamed, the new file then removed.
 */
async function replaceFile (file: string, content: string, options: { mode: number, expected: Buffer | null, name: string }): Promise<void> {
  const written = `${file}.devtool-${randomUUID()}`
  let created = false
  try {
    const handle = await fs.open(written, 'wx', options.mode)
    created = true
    try {
      await handle.writeFile(content)
      await handle.chmod(options.mode)
    } finally {
      await handle.close()
    }
    const current = await fs.readFile(file).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null
      }
      throw error
    })
    if (options.expected === null ? current !== null : current?.equals(options.expected) !== true) {
      throw new Error(`${options.name} changed on disk since it was read: read it again`)
    }
    await fs.rename(written, file)
  } catch (error) {
    if (created) {
      await fs.rm(written, { force: true })
    }
    throw error
  }
}

/**
 * Explains why a branch is not pushed to the branch of a remote it follows under another name, as git refuses by default.
 * @param branch The local branch.
 * @param upstream The branch of a remote it follows.
 * @returns The explanation.
 */
function anotherName (branch: string, upstream: string): string {
  return `${branch} follows ${upstream}, a branch of another name: like git by default, the page never pushes there; make it follow a branch of its own name`
}

/**
 * Tells whether bytes are valid UTF-8.
 * @param bytes The bytes.
 * @returns True when they decode as UTF-8 without any invalid sequence.
 */
function isUtf8 (bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

/**
 * Writes a path as a `.gitignore` pattern matching it literally, every character a pattern gives a meaning escaped.
 * @param text The path.
 * @returns The pattern.
 */
function literalPattern (text: string): string {
  return text.replace(/[\\*?[\] !#]/g, '\\$&')
}

/**
 * Gives the git command taking a file, or every file of a folder, out of the index of a checkout, the files kept on disk;
 * git refuses a path it does not track, or one whose staged content would be lost.
 * @param target The path, from the root of the checkout.
 * @returns The arguments of git.
 */
function untrackCommand (target: string): string[] {
  return ['--literal-pathspecs', 'rm', '--cached', '-r', '-q', '--', untrackedPath(target)]
}

/**
 * Checks a path to take out of the index names a file or a folder of a checkout, never the checkout as a whole.
 * @param target The path, from the root of the checkout.
 * @returns The path, normalized.
 * @throws {Error} When it is empty or names the root of the checkout.
 */
function untrackedPath (target: string): string {
  const normal = target ? path.posix.normalize(target) : ''
  if (!normal || normal === '.' || normal === './') {
    throw new Error('the whole checkout cannot stop being tracked: choose a file or a folder')
  }
  return normal
}

/**
 * Tells whether a value is a filter of the history as the pages send it.
 * @param value The value.
 * @returns True for a filter.
 */
function isTreeFilter (value: unknown): value is GitTreeFilter {
  const filter = value as Partial<GitTreeFilter> | null
  const branches = filter?.branches
  return typeof filter === 'object' && filter !== null
    && typeof filter.text === 'string' && typeof filter.path === 'string'
    && Array.isArray(filter.authors) && filter.authors.every(email => typeof email === 'string' && email !== '' && !/[<>\n\0]/.test(email))
    && typeof filter.noMerges === 'boolean' && typeof filter.firstParent === 'boolean'
    && (filter.order === 'topo' || filter.order === 'date')
    && (filter.since === null || isGitTreeDate(filter.since)) && (filter.until === null || isGitTreeDate(filter.until))
    && (branches === 'all' || branches === 'head') && (filter.checkout === null || typeof filter.checkout === 'string')
    && isRefNames(filter.hidden, true) && isRefNames(filter.solo, false) && typeof filter.soloOwn === 'boolean'
}

/**
 * Tells whether a value names references by kind, each a name git may give a reference and never taken for an option:
 * with patterns, also `*` for a whole kind and `<remote>/*` for the branches of a remote.
 * @param value The value.
 * @param patterns Whether patterns are allowed.
 * @returns Whether it does.
 */
function isRefNames (value: unknown, patterns: boolean): value is GitRefNames {
  const names = value as Partial<GitRefNames> | null
  return typeof names === 'object' && names !== null
    && (['local', 'remote', 'tag'] as const).every(kind => Array.isArray(names[kind]) && names[kind].every(name => isGitRefName(kind, name, patterns)))
}

/**
 * Gives the fingerprint of a text, telling whether a file changed since it was read.
 * @param text The text.
 * @returns Its SHA-256, in hexadecimal.
 */
export function fingerprint (text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * Gives the message of a failure.
 * @param error The failure.
 * @returns Its message.
 */
function messageOf (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Finds the integration of a kind among integrations, with the key of its items and where its agents work.
 * @param integrations The integrations.
 * @param kind The kind.
 * @param key Gives the key of the items of an integration from its slug.
 * @param place Where its agents work.
 * @returns The integration, null when none lists that kind.
 */
function integrationOf (integrations: IntegrationDefinition[], kind: string, key: (slug: string) => string, place: GitRepositoryIntegration['place']): GitRepositoryIntegration | null {
  const integration = integrations.find(candidate => candidate.type === kind)
  return integration ? { key: key(integration.slug), integration, place } : null
}

/**
 * The repositories of the Git page: those the projects lead to and those of `adt.git.repositories`, less those of
 * `adt.git.ignore`, each read from scratch whenever it is asked for, a checkout or a file being always found again in
 * what git tells at that moment, never taken from the interface as given.
 */
export class DevtoolGitPage {
  /** The repositories as read last, null before the first read. */
  private _read: GitRepositoryPayload[] | null = null
  /** The read of the repositories started after giving those read last, null when none runs. */
  private _readingBehind: Promise<void> | null = null
  /** Whether a read asked by {@link refreshShown} waits for its turn, a later ask then served by it. */
  private _refreshQueued = false
  /** The last command changing each checkout started from the page, by folder of the checkout. */
  private readonly _actions = new Map<string, CheckoutAction>()
  /** The status of each checkout the page read last, by folder, as its page shows it. */
  private readonly _statuses = new Map<string, CheckoutStatus>()
  /** The last change asked in each checkout, by its folder as the page shows it, the next one waiting for it. */
  private readonly _changes = new Map<string, Promise<GitResultPayload>>()
  /** The checkouts whose files the page is staging or throwing away, by folder. */
  private readonly _changing = new Set<string>()
  /** The search of the repositories running, shared by the calls made meanwhile. */
  private _finding: Promise<FoundRepository[]> | null = null
  /** The repositories found last, with the folders of the configuration they were found from. */
  private _found: { leads: string, repositories: FoundRepository[] } | null = null
  /** The watching of the repositories found, each read again and published once it changes on disk. */
  private readonly _watchers = new GitWatchers(id => this.refreshRepository(id))
  /** Stops telling the page once the tags of a repository are read. */
  private readonly _stopTags: () => void
  /** The reads of the repositories, one at a time so that a read never replaces a later one with older data. */
  private _reads: Promise<unknown> = Promise.resolve()
  /** The branches the forge of each integration protects, with when they were read, by integration. */
  private readonly _forgeProtected = new Map<string, { at: number, names: Promise<string[]> }>()
  /** The authors read from each forge integration, by email in lower case. */
  private readonly _forgeAvatars = new Map<string, Map<string, ForgeAvatar>>()

  /**
   * Publishes a repository read again once its tags are read after its branches, its references then naming another
   * version, after the reads running, a repository found but not read yet included.
   * @param _host What the Git page needs from the server.
   */
  constructor (private readonly _host: GitPageHost) {
    this._stopTags = onTagsRead(folder => {
      const repository = this._found?.repositories.find(candidate => candidate.path === folder || candidate.worktrees.some(worktree => worktree.path === folder))
      if (repository) {
        void this.publishChange(repository.id)
      }
    })
  }

  /**
   * Lists the folders leading to repositories: the repositories of the configuration, the sections and their projects,
   * git being off for all of them while `adt.sidebar.git` is; copies of sections and missing folders of projects and
   * sections are left out.
   * @returns The folders, in the order of the configuration, those of `adt.git.repositories` first.
   */
  private leads (): Lead[] {
    const { adt, projects } = this._host.config()
    const { git } = adt.sidebar
    const { repositories, list } = adt.git
    const leads: Lead[] = repositories.map(declared => ({ folder: declared.path, owner: null, git, list, declared }))
    for (const section of Object.values(projects).filter(project => !project.worktree && !project.missing)) {
      leads.push({ folder: section.path, owner: { section: section.slug, project: null, name: section.name }, git: git && section.git, list: section.gitList ?? list, declared: null })
      for (const directory of Object.values(section.directories).filter(candidate => !candidate.missing)) {
        leads.push({ folder: directory.path, owner: { section: section.slug, project: directory.slug, name: directory.name }, git: git && directory.git, list: directory.gitList ?? list, declared: null })
      }
    }
    return leads
  }

  /**
   * Finds the repositories of the page, the calls made while a search runs sharing it.
   * @returns The repositories, in the order of the configuration.
   */
  async find (): Promise<FoundRepository[]> {
    this._finding ??= this.findNow().finally(() => {
      this._finding = null
    })
    return this._finding
  }

  /**
   * Finds the repositories of the page from the configuration read last, each named by the folder shared by its
   * worktrees: a missing repository of the configuration is kept, a folder git cannot read shows its error, a folder
   * outside git is left out.
   * @returns The repositories, in the order of the configuration.
   */
  private async findNow (): Promise<FoundRepository[]> {
    const leads = JSON.stringify(this.leads())
    const repositories = await this.findFrom(this.leads())
    this._found = { leads, repositories }
    this._watchers.watch(repositories.filter(repository => !repository.limited && repository.error === null && repository.commonDir !== '').map(repository => ({
      id: repository.id,
      gitFolder: repository.commonDir,
      folders: [repository.commonDir, ...repository.worktrees.filter(worktree => !worktree.bare && !worktree.prunable).map(worktree => worktree.path)]
    })))
    return repositories
  }

  /**
   * Stops watching the repositories and their tags read, for good.
   */
  async close (): Promise<void> {
    this._stopTags()
    await this._watchers.close()
  }

  /**
   * Reads a repository changed on disk again, after the reads running, and publishes the repositories when the pages
   * show something else, once a page read them.
   * @param id The identifier of the repository.
   */
  private refreshRepository (id: string): void {
    if (this._read === null) {
      return
    }
    this.inTurn(async () => {
      const before = JSON.stringify(this._read)
      const read = await this.readRepositoryAgain(id)
      if (JSON.stringify(read.repositories) !== before) {
        await this._host.publish(read)
      }
    }).catch((error: unknown) => {
      logger.warn('Git', 'repositories', messageOf(error))
    })
  }

  /**
   * Finds the repositories some folders lead to, as {@link findNow} tells it, each named after its folder: those git is
   * on for that a project or the configuration leads to are named first, the others never changing their names.
   * @param leads The folders.
   * @returns The repositories, in the order of the folders.
   */
  private async findFrom (leads: Lead[]): Promise<FoundRepository[]> {
    const ignored = new Set(await Promise.all(this._host.config().adt.git.ignore.map(async folder => {
      const found = await readGitFolder(folder).catch(() => null)
      return found ? realPathOf(found.commonDir) : ''
    })))
    ignored.delete('')
    const resolved = await Promise.all(leads.map(async lead => {
      if (lead.declared && !existsSync(lead.folder)) {
        return { lead, commonDir: null, error: null }
      }
      try {
        const found = await readGitFolder(lead.folder)
        return { lead, commonDir: found ? realPathOf(found.commonDir) : '', error: null }
      } catch (error) {
        return { lead, commonDir: '', error: messageOf(error) }
      }
    }))
    const groups = new Map<string, Lead[]>()
    const failures: FoundRepository[] = []
    const counted = new Set(deciding(leads))
    for (const { lead, commonDir, error: failure } of resolved) {
      const error = failure ?? (commonDir === '' && lead.declared ? `${lead.folder} is not in a git repository` : null)
      if (commonDir === null || error !== null) {
        if (lead.git && counted.has(lead)) {
          failures.push({ id: '', commonDir: '', path: lead.folder, owners: lead.owner ? [lead.owner] : [], integrations: [], limited: false, listed: lead.list ?? true, declared: lead.declared, worktrees: [], error })
        }
      } else if (commonDir !== '' && !ignored.has(commonDir)) {
        groups.set(commonDir, [...groups.get(commonDir) ?? [], lead])
      }
    }
    const found = await Promise.all([...groups].map(async ([commonDir, members]) => this.describe(commonDir, members)))
    const repositories = [...found.filter(repository => repository !== null), ...failures]
    const primary = repositories.filter(repository => !repository.limited && (repository.declared !== null || repository.owners.some(owner => owner.project !== null)))
    const ids = new Map([...worktreeNames(repositories.map(repository => repository.path)), ...worktreeNames(primary.map(repository => repository.path))])
    return repositories.map(repository => ({ ...repository, id: ids.get(repository.path) ?? repository.path }))
  }

  /**
   * Describes a repository from the folders leading to it: its worktrees, the sections and projects leading to it,
   * and one integration per kind, the one of `adt.git.repositories` replacing those of its projects and sections. It is
   * limited to its integrations when none of the folders that count asks for git, and listed when one asks for it, or
   * asks for git without a word on the list.
   * @param commonDir The folder shared by its worktrees.
   * @param members The folders leading to it.
   * @returns The repository, null for a limited one without integration, which has nothing to show.
   */
  private async describe (commonDir: string, members: Lead[]): Promise<FoundRepository | null> {
    const declared = members.find(member => member.declared)?.declared ?? null
    const counted = deciding(members)
    const limited = !counted.some(member => member.git)
    const listed = counted.some(member => member.list ?? member.git)
    const owners = counted.filter(member => limited || member.git).flatMap(member => member.owner ?? [])
    const integrations = REPOSITORY_KINDS.flatMap(kind => {
      const own = declared ? integrationOf(declared.integrations, kind, slug => gitIntegrationKey(declared.path, slug), { projectSlug: null, directorySlug: null, path: declared.path }) : null
      return own ? [own] : members.flatMap(member => this.ownerIntegration(member.owner, kind)).slice(0, 1)
    })
    if (limited && !integrations.length) {
      return null
    }
    const repository = { id: '', commonDir, path: members[0].folder, owners, integrations, limited, listed, declared, worktrees: [], error: null }
    try {
      const worktrees = await listGitWorktrees(members[0].folder)
      return { ...repository, path: worktrees[0]?.path ?? repository.path, worktrees: limited ? [] : worktrees }
    } catch (error) {
      return { ...repository, error: messageOf(error) }
    }
  }

  /**
   * Gives the integration of a kind of a section or a project.
   * @param owner The section or project, null for none.
   * @param kind The kind.
   * @returns The integration, none when it declares none of that kind.
   */
  private ownerIntegration (owner: GitRepositoryOwner | null, kind: string): GitRepositoryIntegration[] {
    const section = owner ? this._host.config().projects[owner.section] : undefined
    if (!owner || !section) {
      return []
    }
    const directory = owner.project === null ? null : section.directories[owner.project]
    const found = integrationOf(directory?.integrations ?? section.integrations, kind, slug => integrationKey(section.slug, owner.project, slug), {
      projectSlug: section.slug,
      directorySlug: owner.project,
      path: directory?.path ?? section.path
    })
    return found ? [found] : []
  }

  /**
   * Runs a read of the repositories once the reads asked before it ended, whatever their outcome.
   * @param read The read.
   * @returns What the read gives.
   */
  private async inTurn<T> (read: () => Promise<T>): Promise<T> {
    const next = this._reads.then(read, read)
    this._reads = next.catch(() => undefined)
    return next
  }

  /**
   * Reads every repository of the page and each of its checkouts, a failing repository or checkout carrying its error
   * while the others are read, after the reads asked before.
   * @returns The repositories.
   */
  async repositories (): Promise<GitRepositoriesPayload> {
    return this.inTurn(async () => this.readAll())
  }

  /**
   * Reads every repository, then the top of the history and the branches of each one git is on for, ahead of the first
   * opening of the page, so that it shows at once; a failure is left to the reads asked later, which tell it.
   */
  async preload (): Promise<void> {
    await this.repositories()
    const found = (await this.find()).filter(repository => !repository.limited && repository.error === null && repository.commonDir !== '')
    for (const repository of found) {
      await readTreePage(repository.path, 0, null).catch(() => undefined)
    }
    for (const repository of found) {
      await this.branchList(repository.id)
    }
  }

  /**
   * Reads the repositories again behind and publishes them when they changed, once a page read them: the checkouts a
   * change of the configuration added or took away then show without waiting for the page to ask. The read waits for
   * those running, so it starts after the change; asks made while it waits are served by it.
   */
  refreshShown (): void {
    if (this._read === null || this._refreshQueued) {
      return
    }
    this._refreshQueued = true
    this.inTurn(async () => {
      this._refreshQueued = false
      const before = JSON.stringify(this._read)
      const read = await this.readAll()
      if (JSON.stringify(read.repositories) !== before) {
        await this._host.publish(read)
      }
    }).catch((error: unknown) => {
      this._refreshQueued = false
      logger.warn('Git', 'repositories', messageOf(error))
    })
  }

  /**
   * Gives the repositories as read last at once, as a client keeping their state does, read again right after and
   * published when they changed; read now when none were read yet.
   * @returns The repositories.
   */
  async keptRepositories (): Promise<GitRepositoriesPayload> {
    if (this._read === null) {
      return this.repositories()
    }
    this._readingBehind ??= this.inTurn(async () => {
      const before = JSON.stringify(this._read)
      const read = await this.readAll()
      if (JSON.stringify(read.repositories) !== before) {
        await this._host.publish(read)
      }
    }).catch((error: unknown) => {
      logger.warn('Git', 'repositories', messageOf(error))
    }).finally(() => {
      this._readingBehind = null
    })
    return { repositories: this._read }
  }

  /**
   * Puts the repositories in the order of the list: those of no group first, then each group of `adt.git.groups` in
   * its order, the repositories of each ordered as `adt.git.sort` and `adt.git.order` ask.
   * @param repositories The repositories, in the order they were found.
   * @returns The repositories in the order of the list.
   */
  private arrange (repositories: GitRepositoryPayload[]): GitRepositoryPayload[] {
    const { sort, order, groups } = this._host.config().adt.git
    const keys = sortKeys(repositories.map(repository => ({ key: repository.id, name: repository.name })), sort, order)
    const byId = new Map(repositories.map(repository => [repository.id, repository]))
    const sorted = keys.flatMap(key => byId.get(key) ?? [])
    return [null, ...groups.map(group => group.name)].flatMap(group => sorted.filter(repository => repository.group === group))
  }

  /**
   * Reads every repository of the page and each of its checkouts, forgetting the commands of the checkouts gone.
   * @returns The repositories.
   */
  private async readAll (): Promise<GitRepositoriesPayload> {
    const found = await this.find()
    this._read = this.arrange(await Promise.all(found.map(async repository => this.read(repository))))
    const shown = new Set(this._read.flatMap(repository => [branchesSlot(repository.id), stashSlot(repository.id), ...repository.checkouts.map(checkout => checkout.path)]))
    for (const [slot, action] of this._actions) {
      if (!shown.has(slot) && action.state.status !== 'running') {
        this._actions.delete(slot)
      }
    }
    return { repositories: this._read }
  }

  /**
   * Reads one repository of the page again after a change made in it, after the reads asked before, the others kept as
   * read last; every repository is read when none was read yet or the page no longer shows the same ones.
   * @param id The identifier of the repository.
   * @returns The repositories.
   */
  async repositoryChanged (id: string): Promise<GitRepositoriesPayload> {
    return this.inTurn(async () => this.readRepositoryAgain(id))
  }

  /**
   * Reads one checkout of a repository again after a change made in it, after the reads asked before, the other
   * checkouts kept as read last and the commands of the repository given as they are now; its whole repository is read
   * when the page did not show that checkout yet.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @returns The repositories.
   */
  async checkoutChanged (id: string, folder: string): Promise<GitRepositoriesPayload> {
    return this.inTurn(async () => {
      const kept = this._read?.find(candidate => candidate.id === id)
      const index = kept?.checkouts.findIndex(checkout => checkout.path === folder) ?? -1
      if (!kept || index === -1) {
        return this.readRepositoryAgain(id)
      }
      const { worktree, main } = await this.checkout(id, folder)
      const readFrom = Date.now()
      const [checkout] = this.settleActions([await this.readCheckout(worktree, main)], readFrom)
      const repository = {
        ...kept,
        checkouts: kept.checkouts.map((entry, position) => (position === index ? checkout : entry)),
        branchAction: this._actions.get(branchesSlot(id))?.state ?? null,
        stashAction: this._actions.get(stashSlot(id))?.state ?? null
      }
      this._read = (this._read ?? []).map(candidate => (candidate.id === id ? repository : candidate))
      return { repositories: this._read }
    })
  }

  /**
   * Reads one repository of the page again, the others kept as read last; every repository is read when none was read
   * yet or the page no longer shows the same ones.
   * @param id The identifier of the repository.
   * @returns The repositories.
   */
  private async readRepositoryAgain (id: string): Promise<GitRepositoriesPayload> {
    const found = await this.find()
    const repository = found.find(candidate => candidate.id === id)
    const kept = this._read
    const keptIds = new Set(kept?.map(candidate => candidate.id))
    if (!repository || kept?.length !== found.length || found.some(candidate => !keptIds.has(candidate.id))) {
      return this.readAll()
    }
    const read = await this.read(repository)
    this._read = kept.map(candidate => (candidate.id === id ? read : candidate))
    return { repositories: this._read }
  }

  /**
   * Tells a command stopped on conflicts in a checkout resolved once a status read after it ended shows no file of it
   * in conflict, and gives each checkout the state of the command running in it.
   * @param checkouts The checkouts, as read.
   * @param readFrom When their reading started.
   * @returns The checkouts, each with its command.
   */
  private settleActions (checkouts: GitCheckoutPayload[], readFrom: number): GitCheckoutPayload[] {
    for (const action of this._actions.values()) {
      const checkout = checkouts.find(entry => entry.path === action.state.folder)
      const readAfter = action.state.endedAt !== null && action.state.endedAt < readFrom
      if (action.state.status === 'conflicts' && readAfter && checkout?.error === null && !checkout.changes.some(isConflict)) {
        action.state = { ...action.state, status: 'resolved' }
      }
    }
    return checkouts.map(checkout => ({ ...checkout, action: this._actions.get(checkout.path)?.state ?? null }))
  }

  /**
   * Reads a repository: its name, and each of its checkouts unless it is limited, a command stopped on conflicts in a
   * checkout told resolved once no file of it conflicts any more.
   * @param repository The repository.
   * @returns What the page shows of it.
   */
  private async read (repository: FoundRepository): Promise<GitRepositoryPayload> {
    const missing = repository.commonDir === '' && repository.error === null && repository.declared !== null
    const payload: GitRepositoryPayload = {
      id: repository.id,
      name: path.basename(repository.path),
      path: repository.path,
      owners: repository.owners,
      integrations: repository.integrations,
      limited: repository.limited,
      listed: repository.listed,
      checkouts: [],
      declared: repository.declared?.path ?? null,
      group: this._host.config().adt.git.groups.find(group => group.repositories.includes(repository.id))?.name ?? null,
      missing,
      restore: repository.declared?.restore ?? null,
      branchAction: this._actions.get(branchesSlot(repository.id))?.state ?? null,
      stashAction: this._actions.get(stashSlot(repository.id))?.state ?? null,
      me: null,
      refs: null,
      error: repository.error
    }
    if (missing || repository.error !== null) {
      return payload
    }
    if (repository.limited) {
      return { ...payload, name: await repositoryName(repository.path).catch(() => payload.name) }
    }
    try {
      [payload.name, payload.me, payload.refs] = await Promise.all([repositoryName(repository.path), readCommitterEmail(repository.path), keptRefsVersion(repository.path).catch(() => null)])
    } catch (error) {
      payload.error = messageOf(error)
    }
    const readFrom = Date.now()
    payload.checkouts = this.settleActions(await Promise.all(repository.worktrees.filter(worktree => !worktree.bare).map(async (worktree, index) => this.readCheckout(worktree, index === 0 && worktree.path === repository.path))), readFrom)
    payload.branchAction = this._actions.get(branchesSlot(repository.id))?.state ?? null
    payload.stashAction = this._actions.get(stashSlot(repository.id))?.state ?? null
    return payload
  }

  /**
   * Reads a checkout: what it has checked out, its last commit and its changes.
   * @param worktree The checkout, as git lists it.
   * @param main Whether it is the main working tree.
   * @returns What the page shows of it, with its error when it cannot be read.
   */
  private async readCheckout (worktree: GitWorktree, main: boolean): Promise<GitCheckoutPayload> {
    const real = realPathOf(worktree.path)
    const sections = Object.values(this._host.config().projects).filter(project => project.worktree && realPathOf(project.worktree.path) === real).map(project => project.slug)
    const action = this._actions.get(worktree.path)?.state ?? null
    const checkout: GitCheckoutPayload = { path: worktree.path, main, head: '', branch: worktree.branch, upstream: null, ahead: null, behind: null, lastCommit: null, changes: [], sections, action, gone: false, operation: null, commitTemplate: null, error: null }
    this._statuses.delete(worktree.path)
    if (!main && isGone(worktree)) {
      return { ...checkout, gone: true, error: 'Its folder is gone: git still lists this worktree.' }
    }
    if (worktree.prunable || !existsSync(worktree.path)) {
      return { ...checkout, error: `${worktree.path} is gone` }
    }
    try {
      const status = await readCheckoutStatus(worktree.path)
      this._statuses.set(worktree.path, status)
      const { changes, ...state } = status
      const [lastCommit, operation, commitTemplate] = await Promise.all([readLastCommit(worktree.path), readOperation(worktree.path), readCommitTemplate(worktree.path)])
      return { ...checkout, ...state, changes, lastCommit, operation, commitTemplate }
    } catch (error) {
      return { ...checkout, error: messageOf(error) }
    }
  }

  /**
   * Finds a repository of the page by its identifier, as the configuration and git tell it now, or, for a read that
   * needs only where it lies, as found last while the configuration leads to the same folders and its folder is there.
   * @param id The identifier.
   * @param known Whether the repository found last does, for a read that needs only where it lies.
   * @returns The repository.
   * @throws {Error} When the page shows no such repository, git is off for it, or it cannot be read.
   */
  private async repository (id: string, known = false): Promise<FoundRepository> {
    const found = this._found
    const kept = known && found?.leads === JSON.stringify(this.leads()) ? found.repositories.find(candidate => candidate.id === id) : undefined
    const repository = kept?.error === null && kept.commonDir !== '' && existsSync(kept.path) ? kept : (await this.find()).find(candidate => candidate.id === id)
    if (!repository) {
      throw new Error(`no repository ${id}`)
    }
    if (repository.limited) {
      throw new Error(`the configuration turns git off for ${id}`)
    }
    if (repository.error !== null || repository.commonDir === '') {
      throw new Error(repository.error ?? `${repository.path} is missing`)
    }
    return repository
  }

  /**
   * Finds a checkout of a repository of the page by its folder, among the worktrees git lists now, or, for a read that
   * needs only its folder, among the worktrees found last while its folder is there, else among those git lists now.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout, as the page shows it.
   * @param known Whether the worktrees found last do, for a read that needs only the folder of the checkout.
   * @returns The repository and the checkout.
   * @throws {Error} When the repository has no such checkout, or its folder is gone.
   */
  private async checkout (id: string, folder: string, known = false): Promise<{ repository: FoundRepository, worktree: GitWorktree, main: boolean }> {
    for (const kept of known ? [true, false] : [false]) {
      const repository = await this.repository(id, kept)
      const index = repository.worktrees.findIndex(candidate => !candidate.bare && candidate.path === folder)
      const worktree = repository.worktrees[index] as GitWorktree | undefined
      if (worktree && !worktree.prunable && existsSync(worktree.path)) {
        return { repository, worktree, main: index === 0 && worktree.path === repository.path }
      }
    }
    throw new Error(`${folder} is not a checkout of ${id}`)
  }

  /**
   * Gives the change of the working tree of a file of a checkout to read or write: the change its status lists, or, for
   * a file the index holds as a file without such a change, such as a file staged whole, the file against the index.
   * @param folder The folder of the checkout.
   * @param status The status of the checkout.
   * @param file The path of the file.
   * @param keep Tells whether a change the status lists is one to take.
   * @returns The change.
   * @throws When the status lists no such change and the index does not hold the file as a file out of conflict.
   */
  private async workingChange (folder: string, status: CheckoutStatus, file: string, keep: (change: GitChange) => boolean): Promise<GitChange> {
    const listed = status.changes.find(candidate => candidate.path === file && keep(candidate))
    if (listed) {
      return listed
    }
    this.checkInside(folder, file)
    const conflict = status.changes.some(candidate => candidate.path === file && isConflict(candidate))
    const mode = conflict ? null : (await readEntryModes(folder, file)).index
    if (mode === null || mode === '160000') {
      throw new Error(`${file} is not among the changes shown, read the checkout again`)
    }
    return { status: '  ', path: file, from: null, folder: false }
  }

  /**
   * Finds the changes of a checkout among those its status lists now, each in the group asked for.
   * @param status The status of the checkout, read now.
   * @param paths The paths, as the page shows them.
   * @param keep Tells whether a change belongs to the group asked for.
   * @returns The changes.
   * @throws {Error} When a path is not among them.
   */
  private changesOf (status: CheckoutStatus, paths: readonly string[], keep: (change: GitChange) => boolean): GitChange[] {
    return paths.map(file => {
      const change = status.changes.find(candidate => candidate.path === file && keep(candidate))
      if (!change) {
        throw new Error(`${file} is not among the changes shown, read the checkout again`)
      }
      return change
    })
  }

  /**
   * Lists the branches of a repository a checkout may switch to, with its remotes and its default branch.
   * @param id The identifier of the repository.
   * @returns The branches, or why they cannot be read.
   */
  async branches (id: string): Promise<GitBranchesPayload> {
    try {
      const repository = await this.repository(id)
      const [{ local, remote, remotes }, base] = await Promise.all([listBranches(repository.path), readDefaultBranch(repository.path)])
      return { repository: id, local, remote, remotes, base, error: null }
    } catch (error) {
      return { repository: id, local: [], remote: [], remotes: [], base: null, error: messageOf(error) }
    }
  }

  /**
   * Reads the diff of a file: a change of a checkout, found in the group asked for of the status the page shows, or of
   * its status read now when that one does not list it, the working tree of a file the index holds without a change
   * there being read against the index, a file
   * a range of commits changes, found among the files it changes, a file of a stash of the repository, or a file of a
   * checkout as on disk against its version in a commit; a file of a checkout is read only inside it, whatever links
   * lead elsewhere.
   * @param target The file.
   * @returns The diff, or why it cannot be read.
   */
  async diff (target: GitDiffTarget): Promise<GitDiffPayload> {
    try {
      if ('worktree' in target) {
        if (typeof target.commit !== 'string' || typeof target.from !== 'string' || !target.from) {
          throw new Error('not a version of a file to compare with the disk')
        }
        const { worktree } = await this.checkout(target.repository, target.worktree, true)
        this.checkInside(worktree.path, target.path)
        const commit = await resolveCommit(worktree.path, target.commit)
        if (!commit) {
          throw new Error(`${target.commit} is not a commit of the repository`)
        }
        const [before] = await readRevisionSides(worktree.path, [`${commit}:${target.from}`])
        const after = await readWorkingSide(path.join(worktree.path, target.path))
        return { target, content: diffOf(before, after), seen: null, error: null }
      }
      if ('checkout' in target) {
        const { worktree } = await this.checkout(target.repository, target.checkout, true)
        const keep = target.staged ? isStaged : isUnstaged
        const shown = this._statuses.get(worktree.path)
        const listed = shown?.changes.some(candidate => candidate.path === target.path && keep(candidate))
        const status = listed && shown ? shown : await readCheckoutStatus(worktree.path)
        const change = target.staged ? this.changesOf(status, [target.path], keep)[0] : await this.workingChange(worktree.path, status, target.path, keep)
        this.checkInside(worktree.path, change.path)
        const content = this._host.media.publish(await readChangeDiff(worktree.path, change, target.staged))
        const onDisk = !target.staged && content.kind === 'text' && (await fs.lstat(path.join(worktree.path, change.path)).catch(() => null))?.isFile() === true
        const written = onDisk && content.kind === 'text' && !content.after.includes(String.fromCharCode(0xfffd)) ? fingerprint(content.after) : null
        return { target, content, seen: fingerprint(JSON.stringify(content)), written, error: null }
      }
      const repository = await this.repository(target.repository, true)
      if ('stash' in target) {
        await this.stashOf(repository.path, target.stash)
        return { target, content: this._host.media.publish(await readStashDiff(repository.path, target.stash, target.path)), seen: null, error: null }
      }
      const { base, tip } = await this.range(repository.path, target.base, target.tip)
      const file = (await listCommitFiles(repository.path, base, tip)).find(candidate => candidate.path === target.path)
      if (!file) {
        throw new Error(`${target.path} is not changed by ${target.tip}`)
      }
      return { target, content: this._host.media.publish(await readCommitDiff(repository.path, base, tip, file)), seen: null, error: null }
    } catch (error) {
      return { target, content: null, seen: null, error: messageOf(error) }
    }
  }

  /**
   * Checks files of a checkout can be stashed apart from its other changes: not too many, inside the checkout, among its
   * changes, none whose rename, copy, deletion or addition then deletion is in the index nor with a conflict, which git
   * stashes then fails to take away, no file of the checkout added with intent to add, which keeps git from stashing, and
   * no untracked file when the index is kept, which git stashes then fails to put back.
   * @param folder The folder of the checkout.
   * @param files The paths of the files, from the root of the checkout.
   * @param keepIndex Whether the changes of the index stay in the checkout once stashed.
   * @returns The paths, each once.
   * @throws When the files are not paths, or one lies outside the checkout, is not among its changes or cannot be stashed apart.
   */
  private async stashedPaths (folder: string, files: unknown, keepIndex: boolean): Promise<string[]> {
    if (!Array.isArray(files) || !files.length || !files.every(file => typeof file === 'string' && file.length > 0)) {
      throw new Error('not files to stash')
    }
    const paths = [...new Set(files as string[])]
    if (paths.length > MAX_STASHED_FILES) {
      throw new Error(`${paths.length} files are more than a stash of some files takes (${MAX_STASHED_FILES}): stash the whole checkout`)
    }
    paths.forEach(file => this.checkInside(folder, file))
    const status = await readCheckoutStatus(folder)
    const intended = status.changes.find(change => change.status === ' A')
    if (intended) {
      throw new Error(`${intended.path} is added with intent to add, which keeps git from stashing: stage it or unstage it first`)
    }
    for (const change of this.changesOf(status, paths, () => true)) {
      const reason = change.status.includes('U') || change.status === 'AA' || change.status === 'DD'
        ? 'has a conflict'
        : /^[RC]/.test(change.status)
          ? 'is renamed or copied in the index'
          : change.status.startsWith('D')
            ? 'is deleted in the index'
            : change.status === 'AD' ? 'is added in the index then deleted' : null
      if (keepIndex && change.status === '??') {
        throw new Error(`${change.path} is not tracked: git cannot stash it while keeping the index, leave it out or do not keep the index`)
      }
      if (reason) {
        throw new Error(`${change.path} ${reason}: git cannot stash it apart from the other changes, stash the whole checkout or unstage it first`)
      }
    }
    return paths
  }

  /**
   * Gives the command putting files of a checkout in its index again as they are on disk before a commit or a stash, as
   * VS Code does with the files of the index it saved: only files the index holds changes of, inside the checkout.
   * @param folder The folder of the checkout.
   * @param files The paths of the files, from the root of the checkout, none for the index as it is.
   * @returns The command, none for no file.
   * @throws When the files are not paths, or one lies outside the checkout or is not among the changes of the index.
   */
  private async includedIn (folder: string, files: unknown): Promise<string[][]> {
    if (files === undefined) {
      return []
    }
    if (!Array.isArray(files) || !files.every(file => typeof file === 'string' && file.length > 0)) {
      throw new Error('not files to commit')
    }
    const paths = [...new Set(files as string[])]
    if (!paths.length) {
      return []
    }
    paths.forEach(file => this.checkInside(folder, file))
    this.changesOf(await readCheckoutStatus(folder), paths, change => isStaged(change) && !change.folder)
    return [['--literal-pathspecs', 'add', '--', ...paths]]
  }

  /**
   * Checks that a file of a checkout lies inside it once the links of its folders are followed.
   * @param folder The folder of the checkout.
   * @param file The path of the file, from the root of the checkout.
   * @throws {Error} When it lies outside.
   */
  private checkInside (folder: string, file: string): void {
    const target = path.resolve(folder, file)
    if (!isInFolder(folder, target) || !isInFolder(realPathOf(folder), realPathOf(path.dirname(target)))) {
      throw new Error(`${file} lies outside ${folder}`)
    }
  }

  /**
   * Finds the commits of a range of a repository from their hashes.
   * @param folder A folder of the repository.
   * @param base The commit, or empty tree, the range starts after, null for the first parent of the tip.
   * @param tip The last commit of the range.
   * @returns Their whole hashes.
   * @throws {Error} When either names nothing of the repository.
   */
  private async range (folder: string, base: string | null, tip: string): Promise<{ base: string, tip: string }> {
    const last = await resolveCommit(folder, tip)
    if (!last) {
      throw new Error(`${tip} is not a commit of the repository`)
    }
    const first = base === null ? await baseOf(folder, last) : await resolveBase(folder, base)
    if (!first) {
      throw new Error(`${base} is not a commit of the repository`)
    }
    return { base: first, tip: last }
  }

  /**
   * Lists the files a commit, or a range of commits, changes.
   * @param id The identifier of the repository.
   * @param base The commit the range starts after, null for the first parent of the tip.
   * @param tip The last commit of the range.
   * @returns The files, or why they cannot be read.
   */
  async commitFiles (id: string, base: string | null, tip: string): Promise<GitCommitFilesPayload> {
    try {
      const repository = await this.repository(id, true)
      const range = await this.range(repository.path, base, tip)
      return { repository: id, base, tip, files: await listCommitFiles(repository.path, range.base, range.tip), error: null }
    } catch (error) {
      return { repository: id, base, tip, files: [], error: messageOf(error) }
    }
  }

  /**
   * Finds the remote and the branch on it a branch of a remote names, the longest remote name matching.
   * @param folder A folder of the repository.
   * @param upstream The branch of a remote, such as `origin/main`.
   * @returns The remote and the name of the branch on it, null when no remote matches.
   */
  private async upstreamOf (folder: string, upstream: string): Promise<{ owner: string, name: string } | null> {
    const owner = (await listBranches(folder)).remotes.filter(remote => upstream.startsWith(`${remote}/`)).sort((a, b) => b.length - a.length)[0]
    return owner ? { owner, name: upstream.slice(owner.length + 1) } : null
  }

  /**
   * Tells what a push or a pull of a checkout would send or bring, as git tells it now: a push sends what its branch
   * has that the branch it follows has not, or, without one, what no branch of a remote has, then follows the branch
   * of `origin` of the same name, never to a branch it follows under another name; a pull brings what the branch it
   * follows has, by fast-forward only.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @param direction Whether it is a push or a pull.
   * @returns The commits and whether the command can run, or why they cannot be read.
   */
  async sync (id: string, folder: string, direction: 'push' | 'pull'): Promise<GitSyncPayload> {
    const empty: GitSyncPayload = { repository: id, checkout: folder, direction, commits: [], more: false, base: null, tip: null, upstream: null, branch: '', canRun: false, fastForward: true, error: null }
    try {
      const { repository, worktree } = await this.checkout(id, folder)
      const status = await readCheckoutStatus(worktree.path)
      const tracked = status.upstream !== null && status.ahead !== null
      const range = direction === 'push' ? await readPushRange(worktree.path, tracked) : tracked ? await readPullRange(worktree.path) : { commits: [], more: false, base: null, tip: null }
      const target = status.upstream === null ? null : await this.upstreamOf(repository.path, status.upstream)
      if (direction === 'push' && status.upstream !== null && target && target.name !== status.branch) {
        return { ...empty, ...range, upstream: status.upstream, branch: status.branch, error: anotherName(status.branch, status.upstream) }
      }
      const canPush = status.branch !== '' && (status.upstream !== null || (await listBranches(repository.path)).remotes.includes('origin')) && (range.commits.length > 0 || !tracked)
      return { ...empty, ...range, upstream: status.upstream, branch: status.branch, canRun: direction === 'push' ? canPush : range.commits.length > 0, fastForward: !status.ahead }
    } catch (error) {
      return { ...empty, error: messageOf(error) }
    }
  }

  /**
   * Reads a page of the history of a repository, the commits a filter keeps, the branch of one of its checkouts read
   * from that checkout.
   * @param id The identifier of the repository.
   * @param request The number of the request, given back with the page.
   * @param skip How many commits come before the page.
   * @param after The last commit read before the page, null for the first page.
   * @param filter Which commits are read.
   * @returns The page, or why it cannot be read.
   */
  async tree (id: string, request: number, skip: number, after: string | null, filter: GitTreeFilter = NO_TREE_FILTER): Promise<GitTreePayload> {
    const empty: GitTreePayload = { repository: id, request, filter, skip, commits: [], restart: false, end: true, version: null, error: null }
    try {
      if (!Number.isInteger(skip) || skip < 0 || (after !== null && !/^[0-9a-f]{4,64}$/.test(after))) {
        throw new Error('not a page of the history')
      }
      if (!isTreeFilter(filter)) {
        throw new Error('not a filter of the history')
      }
      return { ...empty, ...(await readTreePage(await this.treeFolder(id, filter), skip, after, filter)) }
    } catch (error) {
      return { ...empty, error: messageOf(error) }
    }
  }

  /**
   * Reads the order of the whole history of a repository, as its pages list it, for the graph of the commits shown to
   * be placed from the whole history.
   * @param id The identifier of the repository.
   * @param request The number of the request, given back.
   * @param filter Which commits are read.
   * @returns The order, or why it cannot be read.
   */
  async treeOrder (id: string, request: number, filter: GitTreeFilter = NO_TREE_FILTER): Promise<GitTreeOrderPayload> {
    const empty: GitTreeOrderPayload = { repository: id, request, filter, hashes: [], version: null, error: null }
    try {
      if (!isTreeFilter(filter)) {
        throw new Error('not a filter of the history')
      }
      return { ...empty, ...(await readTreeOrder(await this.treeFolder(id, filter), filter)) }
    } catch (error) {
      return { ...empty, error: messageOf(error) }
    }
  }

  /**
   * Gives the folder the history of a repository is read in: the checkout whose branch alone is read, else the
   * repository.
   * @param id The identifier of the repository.
   * @param filter Which commits are read.
   * @returns The folder.
   * @throws When the repository or the checkout is not known.
   */
  private async treeFolder (id: string, filter: GitTreeFilter): Promise<string> {
    if (filter.branches !== 'head' || filter.checkout === null) {
      return (await this.repository(id, true)).path
    }
    return (await this.checkout(id, filter.checkout, true)).worktree.path
  }

  /**
   * Gives the address the patch or the diff of a pull request is served at, git making it from the repository once
   * first, so that a refusal is told here, then again each time the address is opened, nothing kept in between.
   * @param request The pull request and the format.
   * @returns The address, or why it was refused.
   */
  async requestDownload (request: GitRequestDownloadRequest): Promise<GitRequestDownloadPayload> {
    const { repository: id, format, ref, base, head } = request
    const answer = { repository: id, format, head }
    try {
      if (format !== 'patch' && format !== 'diff') {
        throw new Error(`${String(format)} is neither a patch nor a diff`)
      }
      if (!REQUEST_REF.test(ref)) {
        throw new Error(`${ref} is not the reference a forge keeps of a pull request`)
      }
      if (!WHOLE_HASH.test(base) || !WHOLE_HASH.test(head)) {
        throw new Error('the commits of the pull request are not whole hashes')
      }
      const repository = await this.repository(id)
      await readRequestChanges(repository.path, format, ref, base, head)
      const address = this._host.media.address({
        kind: 'stream',
        identity: `request-${format}:${repository.id}:${base}:${head}`,
        size: null,
        open: async () => Readable.from([await readRequestChanges(repository.path, format, ref, base, head)])
      }, format === 'patch' ? 'text/x-patch' : 'text/x-diff')
      return { ...answer, address, error: null }
    } catch (error) {
      return { ...answer, address: null, error: messageOf(error) }
    }
  }

  /**
   * Gives the persons the authors of the commits of a repository are on its forge, each read once an hour at most:
   * none for a repository without a forge, no picture the page could not load, those a failing forge could not read
   * left out to be asked again.
   * @param id The identifier of the repository.
   * @param authors The authors, by email and name, {@link AVATARS_PER_REQUEST} at most.
   * @returns The picture and username of each author, by email in lower case, null for one the forge does not know.
   */
  async avatars (id: string, authors: unknown): Promise<GitAvatarsPayload> {
    const listed = Array.isArray(authors) && authors.length <= AVATARS_PER_REQUEST
      ? authors.filter((author): author is GitAvatarAuthor => typeof (author as Partial<GitAvatarAuthor> | null)?.email === 'string' && typeof (author as Partial<GitAvatarAuthor>).name === 'string')
      : []
    const names = new Map(listed.map(author => [author.email.toLowerCase(), author.name.slice(0, AVATAR_NAME_LENGTH)]))
    const invalid = new Set([...names.keys()].filter(email => !/^[^\s<>\0]+$/.test(email)))
    const wanted = [...names.keys()].filter(email => !invalid.has(email))
    const none = (asked: Iterable<string>): GitAvatarsPayload => ({ repository: id, avatars: Object.fromEntries([...asked].map(email => [email, null])) })
    let key: string | undefined
    try {
      key = (await this.repository(id, true)).integrations[0]?.key
    } catch {
      return none(invalid)
    }
    if (!key || !wanted.length) {
      return none([...invalid, ...wanted])
    }
    const kept = this._forgeAvatars.get(key) ?? new Map<string, ForgeAvatar>()
    this._forgeAvatars.set(key, kept)
    const now = Date.now()
    if (kept.size >= FORGE_AVATARS_KEPT) {
      for (const [email, entry] of kept) {
        if (now - entry.at >= FORGE_AVATARS_TTL_MS) {
          kept.delete(email)
        }
      }
    }
    const missing = wanted.filter(email => now - (kept.get(email)?.at ?? -Infinity) >= FORGE_AVATARS_TTL_MS)
    if (missing.length) {
      const read = this._host.forgeAvatars(key, missing.map(email => ({ email, name: names.get(email) ?? '' }))).then(
        found => new Map(Object.entries(found)),
        (error: unknown) => {
          logger.warn('Server', 'Git', `Pictures of authors of ${key} not read: ${messageOf(error)}`)
          return null
        }
      )
      const asked = new Map(missing.map(email => [email, { at: now, person: read.then(found => (found ? safeAvatar(found.get(email) ?? null) : undefined)) }]))
      for (const [email, entry] of asked) {
        kept.set(email, entry)
      }
      void read.then(found => {
        for (const [email, entry] of asked) {
          if (!found && kept.get(email) === entry) {
            kept.delete(email)
          }
        }
        for (const [email, person] of found ?? []) {
          if (!kept.has(email) && kept.size < FORGE_AVATARS_KEPT) {
            kept.set(email, { at: now, person: Promise.resolve(safeAvatar(person)) })
          }
        }
      })
    }
    const answered = await Promise.all(wanted.map(async email => [email, await kept.get(email)?.person] as const))
    return { repository: id, avatars: { ...none(invalid).avatars, ...Object.fromEntries(answered.filter((entry): entry is readonly [string, GitAvatar | null] => entry[1] !== undefined)) } }
  }

  /**
   * Lists the authors of the commits of a repository and the email it commits as, for the filters of its history.
   * @param id The identifier of the repository.
   * @returns The authors, or why they cannot be read.
   */
  async authors (id: string): Promise<GitAuthorsPayload> {
    try {
      const repository = await this.repository(id, true)
      return { repository: id, ...(await listAuthors(repository.path)), error: null }
    } catch (error) {
      return { repository: id, authors: [], me: null, error: messageOf(error) }
    }
  }

  /**
   * Reads the positions HEAD of a checkout held, the latest first.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @returns The positions, or why they cannot be read.
   */
  async reflog (id: string, folder: string): Promise<GitReflogPayload> {
    try {
      const { worktree } = await this.checkout(id, folder, true)
      return { repository: id, checkout: folder, entries: await readReflog(worktree.path), error: null }
    } catch (error) {
      return { repository: id, checkout: folder, entries: [], error: messageOf(error) }
    }
  }

  /**
   * Puts files of a checkout in its index, or takes them out of it, as VS Code does, with git alone: a file already where
   * it is asked to go is left as it is, a renamed file taken out of the index with its old path.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @param paths The paths of the changes, as the page shows them.
   * @param staged Whether they go in the index, else out of it.
   * @returns Why it was refused, null once done.
   */
  async stage (id: string, folder: string, paths: readonly string[], staged: boolean): Promise<GitResultPayload> {
    return this.result(id, folder, async worktree => {
      const given: unknown = paths
      if (!Array.isArray(given) || !given.every((file: unknown) => typeof file === 'string' && file.length > 0)) {
        throw new Error('not files to stage')
      }
      const files = [...new Set(given as string[])]
      files.forEach(file => this.checkInside(worktree.path, file))
      if (!files.length) {
        return
      }
      if (staged) {
        await stageChanges(worktree.path, files)
        return
      }
      const status = this._statuses.get(worktree.path) ?? await readCheckoutStatus(worktree.path)
      const renamed = status.changes.flatMap(change => (change.from && files.includes(change.path) ? [change.from] : []))
      await unstageChanges(worktree.path, [...files, ...renamed], !(await hasHeadCommit(worktree.path)))
    })
  }

  /**
   * Writes a file of a checkout changed in its working tree, or held by its index without a change there, with the text
   * edited in its diff, only while the file on disk still holds the text the edit started from; the file is replaced as
   * a whole, its mode kept.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @param file The path of the file, from the root of the checkout.
   * @param content The text to write.
   * @param written The fingerprint of the text of the file the edit started from.
   * @returns Why it was refused, null once done.
   */
  async saveFile (id: string, folder: string, file: string, content: unknown, written: unknown): Promise<GitResultPayload> {
    return this.result(id, folder, async worktree => {
      if (typeof content !== 'string' || typeof written !== 'string') {
        throw new Error('not a text to write')
      }
      if (Buffer.byteLength(content) > MAX_CHANGE_BYTES) {
        throw new Error(`the content is larger than ${MAX_CHANGE_BYTES / 1024 / 1024} MB`)
      }
      const change = await this.workingChange(worktree.path, await readCheckoutStatus(worktree.path), file, candidate => isUnstaged(candidate) && !isConflict(candidate))
      this.checkInside(worktree.path, change.path)
      const target = path.join(worktree.path, change.path)
      const stats = await fs.lstat(target).catch(() => null)
      if (!stats?.isFile()) {
        throw new Error(`${change.path} is not a file on disk`)
      }
      const bytes = await fs.readFile(target)
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      } catch {
        throw new Error(`${change.path} is not UTF-8 text`)
      }
      if (fingerprint(text) !== written) {
        throw new Error(`${change.path} changed on disk since it was read: read it again`)
      }
      await replaceFile(target, content, { mode: stats.mode & 0o7777, expected: bytes, name: change.path })
    })
  }

  /**
   * Stages, unstages or throws away changes of the diff of a tracked text file of a checkout, as VS Code does with
   * selected ranges, only while the diff is still the one they were chosen in: the whole content is built again from
   * the two versions of the diff, the changes made or undone, then written to the index, or to the file to throw them
   * away, the file read again just before. A file not tracked, renamed, binary, in conflict, not UTF-8, a link, or one
   * git converts between its index and its folder (line endings, filters) changes as a whole only, and a deleted file
   * is brought back whole. Changes are staged from the file as edited in the diff, not written yet, when its text is
   * given, the changes then chosen against it.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @param file The path of the file.
   * @param action Stage changes of the working tree, unstage changes of the index, or throw away changes of the working
   * tree.
   * @param changes The changes, as the diff gives them, in the order of the file.
   * @param seen The fingerprint of the diff they were chosen in.
   * @param edited The text of the file as edited in the diff, to stage from, null for the file on disk.
   * @returns Why it was refused, null once done.
   */
  async stageLines (id: string, folder: string, file: string, action: GitLinesAction, changes: GitLineChange[], seen: string, edited: unknown = null): Promise<GitResultPayload> {
    return this.result(id, folder, async worktree => {
      if (!['stage', 'unstage', 'discard'].includes(action)) {
        throw new Error(`${String(action)} is not a change of lines`)
      }
      if (!Array.isArray(changes) || !changes.length) {
        throw new Error('no change is chosen')
      }
      if (edited !== null && (typeof edited !== 'string' || action !== 'stage')) {
        throw new Error('only changes to stage are chosen in an edited file')
      }
      const text = typeof edited === 'string' ? edited : null
      if (text !== null && Buffer.byteLength(text) > MAX_CHANGE_BYTES) {
        throw new Error(`the content is larger than ${MAX_CHANGE_BYTES / 1024 / 1024} MB`)
      }
      const staged = action === 'unstage'
      const [change] = this.changesOf(await readCheckoutStatus(worktree.path), [file], candidate => (staged ? isStaged(candidate) : isUnstaged(candidate)) && !isConflict(candidate))
      if (change.status === '??' || change.folder || change.from !== null) {
        throw new Error(`${change.path} changes as a whole only`)
      }
      this.checkInside(worktree.path, change.path)
      const modes = await readEntryModes(worktree.path, change.path)
      if ([modes.index, modes.head].some(mode => mode !== null && mode !== '100644' && mode !== '100755')) {
        throw new Error(`${change.path} is not a file: it changes as a whole only`)
      }
      const content = await readChangeDiff(worktree.path, change, staged)
      if (content.kind !== 'text') {
        throw new Error(`${change.path} is not text: it changes as a whole only`)
      }
      if (fingerprint(JSON.stringify(content)) !== seen) {
        throw new Error(`${change.path} changed since its diff was read: choose the lines again`)
      }
      const target = path.join(worktree.path, change.path)
      const stats = staged
        ? null
        : await fs.lstat(target).catch((error: unknown) => {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
              return null
            }
            throw error
          })
      if (stats && !stats.isFile()) {
        throw new Error(`${change.path} is not a file: it changes as a whole only`)
      }
      if (!stats && action === 'discard') {
        throw new Error(`${change.path} is deleted: bring it back whole`)
      }
      const workingBytes = async (): Promise<Buffer> => {
        const side = await readWorkingSide(target)
        return side.kind === 'bytes' ? side.bytes : Buffer.alloc(0)
      }
      const revisions = staged ? [`HEAD:${change.path}`, `:0:${change.path}`] : [`:0:${change.path}`]
      const sides = await readRevisionSides(worktree.path, revisions)
      const stored = sides.map(side => (side.kind === 'bytes' ? side.bytes : Buffer.alloc(0)))
      const working = staged ? null : await workingBytes()
      if (![...stored, ...(working ? [working] : [])].every(isUtf8)) {
        throw new Error(`${change.path} is not UTF-8 text: it changes as a whole only`)
      }
      if (working && working.toString('utf8') !== content.after) {
        throw new Error(`${change.path} changed since its diff was read: choose the lines again`)
      }
      if (!staged && !stored[0].equals(await readIndexCheckedOut(worktree.path, change.path))) {
        throw new Error(`git converts ${change.path} between its index and its folder (line endings or filters): it changes as a whole only`)
      }
      if (action === 'stage') {
        await writeIndexContent(worktree.path, change.path, applyLineChanges(content.before, text ?? content.after, changes))
        return
      }
      const undone = applyLineChanges(content.after, content.before, changes.map(invertLineChange))
      if (action === 'unstage') {
        await writeIndexContent(worktree.path, change.path, undone, false)
        return
      }
      await replaceFile(target, undone, { mode: stats!.mode & 0o7777, expected: working, name: change.path })
    })
  }

  /**
   * Throws away changes of the working tree of a checkout someone confirmed, each found now among its changes not in
   * the index and outside a conflict, nothing thrown away when one is not: a tracked file is brought back to its index,
   * a file not tracked, or only announced to the index, is removed, a folder not tracked loses the files not tracked it holds, never its ignored files,
   * and is refused when it holds a repository of its own; links are removed, never followed.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @param paths The paths of the changes, as the page showed them when they were confirmed.
   * @returns Why it was refused, null once done.
   */
  async discard (id: string, folder: string, paths: readonly string[]): Promise<GitResultPayload> {
    return this.result(id, folder, async worktree => {
      const changes = this.changesOf(await readCheckoutStatus(worktree.path), paths, change => isUnstaged(change) && !isConflict(change))
      const newFiles = changes.filter(isNewFile)
      const files: string[] = []
      for (const change of newFiles) {
        const listed = change.folder ? await listUntracked(worktree.path, change.path) : [change.path]
        const repository = listed.find(file => file.endsWith('/'))
        if (repository) {
          throw new Error(`${repository} holds a repository of its own, remove it by hand`)
        }
        files.push(...listed)
      }
      for (const file of files) {
        this.checkInside(worktree.path, file)
      }
      const tracked = changes.filter(change => !isNewFile(change)).map(change => change.path)
      if (tracked.length) {
        await restoreWorkingFiles(worktree.path, tracked)
      }
      const announced = newFiles.filter(change => change.status !== '??').map(change => change.path)
      if (announced.length) {
        await removeFromIndex(worktree.path, announced)
      }
      for (const file of files) {
        await fs.unlink(path.join(worktree.path, file))
      }
      for (const change of newFiles.filter(entry => entry.folder)) {
        await this.removeEmptyFolders(path.join(worktree.path, change.path))
      }
    })
  }

  /**
   * Removes a folder and the folders under it once they are empty, a folder still holding something kept.
   * @param folder The folder.
   */
  private async removeEmptyFolders (folder: string): Promise<void> {
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => null)
    for (const entry of entries?.filter(candidate => candidate.isDirectory()) ?? []) {
      await this.removeEmptyFolders(path.join(folder, entry.name))
    }
    await fs.rmdir(folder).catch(() => undefined)
  }

  /**
   * Starts a command changing a checkout, refused while anything else started from the page runs in the same
   * checkout, whatever tab started it: fetch every remote, forgetting the branches gone from them, pull by
   * fast-forward, rebase or merge, push HEAD to the branch it follows on its remote, or to `origin` under its own name
   * when it follows none, switch to a branch the repository has, commit, add a worktree of the main working tree in
   * `.worktrees/<name>` on a new branch following nothing, from a branch the repository has, `.worktrees/` being added
   * once to the local exclusions of the repository when git does not ignore it yet, forget a worktree whose folder is
   * gone, its branch kept, change a branch from the main working tree, change the stashes, or resolve, continue, skip
   * or abort an operation in conflict. Commands that throw work away (a hard reset, a dropped stash, a deleted branch,
   * files brought back over changes) run once the page confirmed them; git refuses the others when they would lose work.
   * The checkout the command runs in, or the Branches or Stash tab, carries it while it runs and its outcome once it
   * ends, the pages being told at both moments.
   * @param request The command.
   * @returns Why it was refused, null once started.
   */
  async run (request: GitActionRequest): Promise<GitResultPayload> {
    try {
      const target = await this.actionTarget(request)
      const previous = this._actions.get(target.slot)
      if (previous?.state.status === 'running') {
        throw new Error('a git command started from here is already running')
      }
      this.checkFree(target.folder)
      const action: CheckoutAction = {
        state: { action: request.action, label: `git ${request.action}`, folder: target.folder, status: 'running', output: '', startedAt: Date.now(), endedAt: null },
        controller: new AbortController()
      }
      this._actions.set(target.slot, action)
      let commands: string[][]
      try {
        commands = await target.commands()
      } catch (error) {
        if (this._actions.get(target.slot) === action && previous) {
          this._actions.set(target.slot, previous)
        } else if (this._actions.get(target.slot) === action) {
          this._actions.delete(target.slot)
        }
        throw error
      }
      action.state = { ...action.state, label: commandLabel(commands) }
      void this.follow(request.repository, { folder: target.folder, commands, action })
      return { repository: request.repository, checkout: request.checkout, error: null }
    } catch (error) {
      return { repository: request.repository, checkout: request.checkout, error: messageOf(error) }
    }
  }

  /**
   * Shows on a checkout a step that changes it apart from the git commands of the page, such as the removal of its
   * worktree: running while it goes on, then failed with its error, or forgotten once done; refused while a command
   * started from the page runs there.
   * @param folder The folder of the checkout.
   * @param label What the step does, as the checkout shows it.
   * @param step The step, giving why it failed, null once done.
   * @returns Why the step failed or was refused, null once done, and whether a checkout of the page showed it.
   */
  async track (folder: string, label: string, step: () => Promise<string | null>): Promise<{ error: string | null, shown: boolean }> {
    const real = realPathOf(folder)
    const repository = this._read?.find(candidate => candidate.checkouts.some(checkout => checkout.path === folder || realPathOf(checkout.path) === real))
    const slot = repository?.checkouts.find(checkout => checkout.path === folder || realPathOf(checkout.path) === real)?.path ?? folder
    const running = this._actions.get(slot)?.state
    if (running?.status === 'running') {
      return { error: running.action === 'worktreeRemove' ? 'Its worktree is already being removed' : 'A git command started from the Git page is running in it', shown: repository !== undefined }
    }
    const action: CheckoutAction = {
      state: { action: 'worktreeRemove', label, folder: slot, status: 'running', output: '', startedAt: Date.now(), endedAt: null },
      controller: new AbortController()
    }
    this._actions.set(slot, action)
    if (repository) {
      await this.publishActions(repository.id)
    }
    const error = await step().catch((failure: unknown) => messageOf(failure))
    if (this._actions.get(slot) === action) {
      if (error === null) {
        this._actions.delete(slot)
      } else {
        action.state = { ...action.state, status: 'failed', output: error, endedAt: Date.now() }
      }
    }
    if (repository) {
      await this.publishChange(repository.id)
    }
    return { error, shown: repository !== undefined }
  }

  /**
   * Finds where a command changing a checkout runs and where it shows, as git lists the checkouts now: in the checkout
   * itself; in the main working tree to forget a worktree whose folder is gone, shown on it; in the main working tree to
   * change a branch, shown on the Branches tab.
   * @param request The command.
   * @returns The folder it runs in, where it shows, and what gives its git commands, run one after the other, once
   * nothing else runs there.
   * @throws {Error} When the repository has no such checkout, or no such worktree whose folder is gone.
   */
  private async actionTarget (request: GitActionRequest): Promise<{ folder: string, slot: string, commands: () => Promise<string[][]> }> {
    if (isBranchAction(request)) {
      const repository = await this.repository(request.repository)
      const main = repository.worktrees[0] as GitWorktree | undefined
      if (!main || main.bare || !existsSync(main.path)) {
        throw new Error(`${repository.path} has no main working tree to change branches from`)
      }
      return {
        folder: main.path,
        slot: branchesSlot(request.repository),
        commands: async () => (request.action === 'optimize' ? optimizeCommands(request.options) : [await this.branchCommand(request, main.path, await this.forgeProtected(repository))])
      }
    }
    if (request.action === 'stashPush' || request.action === 'stashApply' || request.action === 'stashDrop' || request.action === 'stashRestoreFiles') {
      const { worktree } = await this.checkout(request.repository, request.checkout)
      return { folder: worktree.path, slot: stashSlot(request.repository), commands: async () => this.stashCommands(request, worktree.path) }
    }
    if (request.action === 'conflictResolve') {
      const { worktree } = await this.checkout(request.repository, request.checkout)
      return { folder: worktree.path, slot: worktree.path, commands: async () => this.resolveCommands(request, worktree.path) }
    }
    if (request.action === 'ignore') {
      const { worktree } = await this.checkout(request.repository, request.checkout)
      return { folder: worktree.path, slot: worktree.path, commands: async () => this.ignoreCommands(request, worktree.path) }
    }
    if (request.action !== 'worktreeForget') {
      const { repository, worktree, main } = await this.checkout(request.repository, request.checkout)
      return {
        folder: worktree.path,
        slot: worktree.path,
        commands: async () => {
          if (request.action === 'requestCheckout') {
            return this.requestCheckoutCommands(request, main, repository)
          }
          const command = await this.command(request, worktree, main, repository)
          if (request.action !== 'commit') {
            return [command]
          }
          const push = request.push === true ? [await this.command({ repository: request.repository, checkout: request.checkout, action: 'push' }, worktree, main, repository)] : []
          const everything = request.all === 'everything' ? [['add', '--all']] : []
          return [...await this.includedIn(worktree.path, request.include), ...everything, command, ...push]
        }
      }
    }
    const repository = await this.repository(request.repository)
    const [main, ...others] = repository.worktrees
    const gone = others.find(candidate => candidate.path === request.checkout && isGone(candidate))
    if (!gone || !main || main.bare || !existsSync(main.path)) {
      throw new Error(`${request.checkout} is not a worktree of ${request.repository} whose folder is gone`)
    }
    return {
      folder: main.path,
      slot: main.path,
      commands: async () => {
        if (existsSync(gone.path)) {
          throw new Error(`${gone.path} is back: remove the worktree from its own card`)
        }
        return Promise.resolve([['worktree', 'remove', gone.path]])
      }
    }
  }

  /**
   * Runs the git commands of a command started from the page one after the other, at once after their checks, the
   * first that does not succeed ending it and a stop asked before one runs ending it as stopped, keeping its outcome
   * where it shows unless another command replaced it, a command git could not even start ending as failed and one
   * leaving conflicts in its checkout ending on them; sends the commands to the pages when it starts, without reading
   * git, and the repositories read again when it ends.
   * @param id The identifier of the repository.
   * @param started The checkout, the git commands and the command.
   * @param started.folder The folder the commands run in.
   * @param started.commands The arguments of each git command.
   * @param started.action The command.
   */
  private async follow (id: string, started: { folder: string, commands: string[][], action: CheckoutAction }): Promise<void> {
    await this.publishActions(id)
    const outputs: string[] = []
    let status: GitActionOutcome['status'] = 'succeeded'
    for (const args of started.commands) {
      if (started.action.controller.signal.aborted) {
        outputs.push('Stopped.')
        status = 'stopped'
        break
      }
      const outcome = await runGitAction(started.folder, args, started.action.controller.signal).catch((error: unknown) => ({ status: 'failed' as const, output: `git could not run: ${messageOf(error)}` }))
      outputs.push(outcome.output)
      status = outcome.status
      if (status !== 'succeeded') {
        break
      }
    }
    const conflicted = status === 'failed' && CONFLICTING_ACTIONS.has(started.action.state.action)
      && (await readCheckoutStatus(started.folder).catch(() => null))?.changes.some(isConflict) === true
    started.action.state = { ...started.action.state, status: conflicted ? 'conflicts' : status, output: outputs.filter(Boolean).join('\n'), endedAt: Date.now() }
    await this.publishChange(id)
  }

  /**
   * Sends the repositories as read last to the pages, the commands started from the page in one of them as they are
   * now, without reading git, or reads them first when they were never read; a failure is logged.
   * @param id The identifier of the repository.
   */
  private async publishActions (id: string): Promise<void> {
    if (!this._read) {
      await this.publishChange(id)
      return
    }
    const stateOf = (slot: string): GitActionState | null => this._actions.get(slot)?.state ?? null
    this._read = this._read.map(repository => (repository.id !== id
      ? repository
      : {
          ...repository,
          branchAction: stateOf(branchesSlot(id)),
          stashAction: stateOf(stashSlot(id)),
          checkouts: repository.checkouts.map(checkout => ({ ...checkout, action: stateOf(checkout.path) }))
        }))
    try {
      await this._host.publish({ repositories: this._read })
    } catch (error) {
      logger.warn('Server', 'Git', `Repositories not sent: ${messageOf(error)}`)
    }
  }

  /**
   * Sends the repositories to the pages after a change in one of them, a failure being logged.
   * @param id The identifier of the repository changed.
   */
  private async publishChange (id: string): Promise<void> {
    try {
      await this._host.publish(await this.repositoryChanged(id))
    } catch (error) {
      logger.warn('Server', 'Git', `Repositories not sent: ${messageOf(error)}`)
    }
  }

  /**
   * Stops the command running in a checkout or on a tab, or forgets the last one once it ended; nothing changes when
   * there is none.
   * @param id The identifier of the repository.
   * @param place The folder of the checkout, or `branches` or `stash` for those tabs.
   * @param stop Whether to stop it, else to forget it.
   */
  async action (id: string, place: string, stop: boolean): Promise<void> {
    const slot = place === 'branches' ? branchesSlot(id) : place === 'stash' ? stashSlot(id) : place
    const action = this._actions.get(slot)
    if (!action) {
      return
    }
    if (stop) {
      action.controller.abort()
      return
    }
    if (action.state.status !== 'running') {
      this._actions.delete(slot)
      await this.publishChange(id)
    }
  }

  /**
   * Refuses to rewrite the last commits of a checkout unless HEAD is still the commit shown and no operation runs in it.
   * @param folder The folder of the checkout.
   * @param expected The commit HEAD was shown at, null when none was given.
   * @returns The commit HEAD is at.
   * @throws {Error} When the branch has no commit, HEAD moved, or a merge, rebase, cherry-pick, revert, `git am` or a
   * series of cherry-picks or reverts runs.
   */
  private async checkHead (folder: string, expected: string | null): Promise<string> {
    const head = await readLastCommit(folder)
    if (!head) {
      throw new Error('the branch has no commit yet')
    }
    if (expected === null || head.hash !== expected) {
      throw new Error('HEAD moved since it was shown: read the checkout again')
    }
    const operation = await readOperation(folder)
    if (operation) {
      throw new Error(`a ${operation} runs in this checkout: continue or abort it first`)
    }
    for (const mark of ['rebase-apply', 'sequencer']) {
      if (existsSync(await gitPath(folder, mark))) {
        throw new Error('git am, or a series of cherry-picks or reverts, runs in this checkout: finish or abort it first')
      }
    }
    return head.hash
  }

  /**
   * Gives the arguments of git for a change of a checkout, its values checked against the repository as git tells it
   * now, each value given to git as one argument.
   * @param request The change.
   * @param worktree The checkout.
   * @param main Whether it is the main working tree.
   * @param repository The repository.
   * @returns The arguments of git.
   * @throws {Error} When a value is refused.
   */
  private async command (request: GitActionRequest, worktree: GitWorktree, main: boolean, repository: FoundRepository): Promise<string[]> {
    switch (request.action) {
      case 'fetch':
        if (!main) {
          throw new Error('fetch runs from the main working tree')
        }
        return ['fetch', '--all', '--prune']
      case 'pull':
        return ['pull', ...(request.mode === 'rebase' ? ['--rebase'] : request.mode === 'merge' ? ['--no-rebase', '--no-edit'] : ['--ff-only'])]
      case 'conflictAbort': {
        const operation = await readOperation(worktree.path)
        if (!operation) {
          throw new Error('no merge, rebase, cherry-pick or revert runs in this checkout: the conflicts of a stash are resolved, not aborted')
        }
        return [operation, '--abort']
      }
      case 'conflictContinue': {
        const operation = await readOperation(worktree.path)
        if (!operation) {
          throw new Error('no merge, rebase, cherry-pick or revert runs in this checkout')
        }
        if ((await readCheckoutStatus(worktree.path)).changes.some(isConflict)) {
          throw new Error('files still conflict: resolve them first')
        }
        return operation === 'merge' ? ['commit', '--no-edit'] : [operation, '--continue']
      }
      case 'conflictSkip': {
        const operation = await readOperation(worktree.path)
        if (!operation || operation === 'merge') {
          throw new Error('no rebase, cherry-pick or revert runs in this checkout: a merge cannot skip a commit')
        }
        return [operation, '--skip']
      }
      case 'push': {
        const status = await readCheckoutStatus(worktree.path)
        if (!status.branch) {
          throw new Error('HEAD is detached: switch to a branch to push it')
        }
        if (status.upstream !== null) {
          const upstream = status.upstream
          const target = await this.upstreamOf(repository.path, upstream)
          if (!target) {
            throw new Error(`${status.branch} follows the local branch ${upstream}: there is no remote to push to`)
          }
          const { owner, name } = target
          const remoteBranch = `refs/heads/${name}`
          if (name !== status.branch) {
            throw new Error(anotherName(status.branch, upstream))
          }
          if (request.force && isProtectedBranch(name, await readDefaultBranch(repository.path), await this.forgeProtected(repository))) {
            throw new Error(`${upstream} is protected: it is never replaced by a force push`)
          }
          const lease = request.force ? [`--force-with-lease=${remoteBranch}:refs/remotes/${upstream}`, '--force-if-includes'] : []
          return ['push', ...lease, owner, `HEAD:${remoteBranch}`]
        }
        const branch = `refs/heads/${status.branch}`
        return ['push', '-u', 'origin', `${branch}:${branch}`]
      }
      case 'switch': {
        const { local, remote } = await listBranches(repository.path)
        if (local.includes(request.branch)) {
          return ['switch', request.branch]
        }
        if (remote.includes(request.branch)) {
          return ['switch', '--track', request.branch]
        }
        throw new Error(`${request.branch} is not a branch of the repository`)
      }
      case 'merge':
      case 'rebase': {
        const { local, remote } = await listBranches(repository.path)
        const ref = local.includes(request.branch) ? `refs/heads/${request.branch}` : remote.includes(request.branch) ? `refs/remotes/${request.branch}` : null
        if (!ref) {
          throw new Error(`${request.branch} is not a branch of the repository`)
        }
        if (!(await readCheckoutStatus(worktree.path)).branch) {
          throw new Error(`HEAD is detached: switch to a branch to ${request.action} ${request.action === 'merge' ? 'into it' : 'it'}`)
        }
        return request.action === 'merge' ? ['merge', '--no-edit', ref] : ['rebase', ref]
      }
      case 'commit':
        if (!request.message.trim()) {
          throw new Error('the message of the commit is empty')
        }
        if (request.all !== undefined && (request.amend === true || (request.all !== 'everything' && request.all !== 'tracked'))) {
          throw new Error('every change is committed only in a new commit, of every file or of the tracked ones')
        }
        if (request.all !== undefined) {
          const [status, operation] = await Promise.all([readCheckoutStatus(worktree.path), readOperation(worktree.path)])
          const conflict = status.changes.find(isConflict)
          if (conflict) {
            throw new Error(`${conflict.path} has a conflict: resolve it before committing every change`)
          }
          if (operation || status.changes.some(isStaged)) {
            throw new Error('every change is committed only when nothing is staged and no merge, rebase or pick goes on')
          }
        }
        if (request.amend) {
          await this.checkHead(worktree.path, request.head ?? null)
        }
        return ['commit', ...(request.amend ? ['--amend'] : []), ...(request.all === 'tracked' ? ['--all'] : []), ...(request.signOff === true ? ['--signoff'] : []), ...(request.noVerify === true ? ['--no-verify'] : []), '-m', request.message]
      case 'untrack': {
        const target = untrackedPath(typeof request.path === 'string' ? request.path.replace(/\/+$/, '') : '')
        this.checkInside(worktree.path, target)
        return untrackCommand(target)
      }
      case 'restoreFile': {
        const target = typeof request.path === 'string' ? request.path.replace(/\/+$/, '') : ''
        if (!target) {
          throw new Error('no file to bring back')
        }
        this.checkInside(worktree.path, target)
        const commit = await resolveCommit(worktree.path, request.commit)
        if (!commit) {
          throw new Error(`${request.commit} is not a commit of the repository`)
        }
        if (request.overwrite !== true && (await readCheckoutStatus(worktree.path)).changes.some(change => change.path === target)) {
          throw new Error(`${target} has changes in this checkout: confirm losing them`)
        }
        return ['--literal-pathspecs', 'restore', `--source=${commit}`, '--worktree', '--', target]
      }
      case 'cherryPick':
      case 'revert':
      case 'checkoutCommit':
      case 'reset': {
        const commit = await resolveCommit(worktree.path, request.commit)
        if (!commit) {
          throw new Error(`${request.commit} is not a commit of the repository`)
        }
        if (request.action === 'checkoutCommit') {
          return ['switch', '--detach', commit]
        }
        if (request.action === 'reset') {
          if (!['soft', 'mixed', 'hard'].includes(request.mode)) {
            throw new Error(`${String(request.mode)} is not a way to reset`)
          }
          await this.checkHead(worktree.path, request.head)
          return ['reset', `--${request.mode}`, commit]
        }
        const mainline = (await countParents(worktree.path, commit)) > 1 ? ['-m', '1'] : []
        return request.action === 'revert' ? ['revert', '--no-edit', ...mainline, commit] : ['cherry-pick', ...mainline, commit]
      }
      case 'undoCommit': {
        const head = await this.checkHead(worktree.path, request.head)
        if ((await countParents(worktree.path, head)) === 0) {
          throw new Error('the first commit of the branch has no commit before it to go back to')
        }
        return ['reset', '--soft', 'HEAD~1']
      }
      case 'worktreeAdd':
        return this.worktreeCommand(request, main, repository)
      case 'worktreeForget':
        throw new Error('a worktree whose folder is gone is forgotten from the main working tree')
      default:
        throw new Error(`${request.action} runs from the main working tree`)
    }
  }

  /**
   * Gives the arguments of git changing a branch, its names checked against the branches of the repository as git
   * lists them now: create a local branch with a name git accepts from a branch or a commit the repository has, or
   * from HEAD;
   * rename a local branch but a protected one; delete local branches in one command once, for each, the commits only it holds once all of
   * them are gone are no more than those someone accepted to lose, nothing deleted otherwise, git deleting the others
   * and failing on a branch checked out; delete a branch of a remote on that remote; bring a local branch to the branch
   * of a remote it follows, git refusing anything but a fast-forward and a branch checked out; make a local branch
   * follow a branch of a remote, or none; create a tag with a name git accepts on a commit of the repository, annotated when
   * given a message; delete a tag; push a tag to the remote tags go to, or delete it there.
   * @param request The change.
   * @param folder The main working tree.
   * @param forge The branches the forge protects, never deleted either.
   * @returns The arguments of git.
   * @throws {Error} When a name is refused, or the branch holds more commits only it holds than accepted.
   */
  private async branchCommand (request: Exclude<BranchAction, { action: 'optimize' }>, folder: string, forge: readonly string[]): Promise<string[]> {
    const { local, remote, remotes } = await listBranches(folder)
    const tagRemote = (): string => {
      const chosen = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : null
      if (chosen === null) {
        throw new Error(remotes.length ? `the repository has several remotes and no origin: push the tag from a terminal` : 'the repository has no remote')
      }
      return chosen
    }
    const tag = async (name: string): Promise<string> => {
      if (!(await listTags(folder)).some(entry => entry.name === name)) {
        throw new Error(`${name} is not a tag of the repository`)
      }
      return name
    }
    const newName = async (name: string): Promise<string> => {
      if (!(await isBranchName(folder, name)) || local.includes(name)) {
        throw new Error(`${name} is not a new branch name git accepts`)
      }
      return name
    }
    const localBranch = (branch: string): string => {
      if (!local.includes(branch)) {
        throw new Error(`${branch} is not a local branch of the repository`)
      }
      return branch
    }
    const base = request.action === 'branchDelete' || request.action === 'branchDeleteRemote' || request.action === 'branchRename' ? await readDefaultBranch(folder) : null
    const deletable = (name: string, shown: string): void => {
      if (isProtectedBranch(name, base, forge)) {
        throw new Error(`${shown} is a protected branch: the page never deletes or renames it`)
      }
    }
    switch (request.action) {
      case 'branchCreate': {
        const base = request.base
        let start = 'HEAD'
        if (base !== null && (local.includes(base) || remote.includes(base))) {
          start = `${local.includes(base) ? 'refs/heads/' : 'refs/remotes/'}${base}`
        } else if (base !== null) {
          const commit = await resolveCommit(folder, base)
          if (!commit) {
            throw new Error(`${base} is not a branch or a commit of the repository`)
          }
          start = commit
        }
        return ['branch', '--no-track', await newName(request.name), start]
      }
      case 'branchRename':
        deletable(localBranch(request.branch), request.branch)
        return ['branch', '-m', request.branch, await newName(request.name)]
      case 'branchDelete': {
        const names = [...new Set(request.branches.map(entry => localBranch(entry.branch)))]
        if (!names.length) {
          throw new Error('no branch to delete')
        }
        names.forEach(name => deletable(name, name))
        const { each } = await countCommitsOnlyOn(folder, names)
        names.forEach((name, index) => {
          const accepted = request.branches.find(entry => entry.branch === name)?.lost
          if (accepted === undefined || !Number.isInteger(accepted) || each[index] > accepted) {
            throw new Error(`${name} now holds ${each[index]} commits no other branch holds: confirm again`)
          }
        })
        return ['branch', '-D', ...names]
      }
      case 'branchDeleteRemote': {
        const owner = remotes.filter(candidate => request.branch.startsWith(`${candidate}/`)).sort((a, b) => b.length - a.length)[0]
        if (!owner || !remote.includes(request.branch)) {
          throw new Error(`${request.branch} is not a branch of a remote of the repository`)
        }
        deletable(request.branch.slice(owner.length + 1), request.branch)
        return ['push', owner, '--delete', `refs/heads/${request.branch.slice(owner.length + 1)}`]
      }
      case 'branchUpdate': {
        const branch = localBranch(request.branch)
        const upstream = await readUpstream(folder, branch)
        if (!upstream) {
          throw new Error(`${branch} follows no branch of a remote`)
        }
        return ['fetch', upstream.remote, `${upstream.ref}:refs/heads/${branch}`]
      }
      case 'upstreamSet':
        if (request.upstream === null) {
          return ['branch', '--unset-upstream', localBranch(request.branch)]
        }
        if (!remote.includes(request.upstream)) {
          throw new Error(`${request.upstream} is not a branch of a remote of the repository`)
        }
        return ['branch', `--set-upstream-to=refs/remotes/${request.upstream}`, localBranch(request.branch)]
      case 'tagCreate': {
        if (!(await isTagName(folder, request.name)) || (await listTags(folder)).some(entry => entry.name === request.name)) {
          throw new Error(`${request.name} is not a new tag name git accepts`)
        }
        const commit = await resolveCommit(folder, request.commit)
        if (!commit) {
          throw new Error(`${request.commit} is not a commit of the repository`)
        }
        const message = request.message.trim()
        return ['tag', ...(message ? ['-a', '-m', message] : []), request.name, commit]
      }
      case 'tagDelete':
        return ['tag', '-d', '--', await tag(request.tag)]
      case 'tagPush':
        return ['push', tagRemote(), `refs/tags/${await tag(request.tag)}:refs/tags/${request.tag}`]
      case 'tagDeleteRemote':
        return ['push', tagRemote(), '--delete', `refs/tags/${await tag(request.tag)}`]
    }
  }

  /**
   * Gives the branches the forge of a repository protects, read through its first integration and kept a few
   * minutes; none when it has no integration or its forge cannot tell, the protections of the page still holding.
   * @param repository The repository.
   * @returns The branch names, or patterns where `*` stands for any characters.
   */
  private async forgeProtected (repository: FoundRepository): Promise<string[]> {
    const key = repository.integrations[0]?.key
    if (!key) {
      return []
    }
    const kept = this._forgeProtected.get(key)
    if (kept && Date.now() - kept.at < FORGE_PROTECTED_TTL_MS) {
      return kept.names
    }
    const names = this._host.forgeProtected(key).catch((error: unknown) => {
      logger.warn('Server', 'Git', `Protected branches of ${key} not read: ${messageOf(error)}`)
      this._forgeProtected.delete(key)
      return []
    })
    this._forgeProtected.set(key, { at: Date.now(), names })
    return names
  }

  /**
   * Gives the git commands resolving a conflicted file of a checkout, found among the files its status says conflict:
   * the content given written in its place, the side checked out or the side brought taken as it is, the file deleted
   * when that side deleted it or when asked; the file is then marked resolved, only while it is still the file read
   * when a fingerprint is given. A content is written next to the file and renamed over it, never through a link, and
   * never larger than {@link MAX_CHANGE_BYTES}.
   * @param request The resolution.
   * @param folder The folder of the checkout.
   * @returns The arguments of each git command.
   * @throws {Error} When the file does not conflict, lies outside the checkout, or the content is too large.
   */
  private async resolveCommands (request: Extract<GitActionRequest, { action: 'conflictResolve' }>, folder: string): Promise<string[][]> {
    const [change] = this.changesOf(await readCheckoutStatus(folder), [request.path], isConflict)
    this.checkInside(folder, change.path)
    const remove = [['--literal-pathspecs', 'rm', '-q', '--', change.path]]
    const add = ['--literal-pathspecs', 'add', '--', change.path]
    if (request.take !== 'content' && request.seen !== null) {
      const text = await fs.readFile(path.join(folder, change.path), 'utf8').catch(() => null)
      if (text === null || fingerprint(text) !== request.seen) {
        throw new Error(`${change.path} changed since it was read: read it again`)
      }
    }
    if (request.take === 'delete') {
      return remove
    }
    if (request.take === 'content') {
      if (Buffer.byteLength(request.content) > MAX_CHANGE_BYTES) {
        throw new Error(`the content is larger than ${MAX_CHANGE_BYTES / 1024 / 1024} MB`)
      }
      const file = path.join(folder, change.path)
      const stats = await fs.lstat(file)
      if (!stats.isFile()) {
        throw new Error(`${change.path} is not a file: take one side`)
      }
      const bytes = await fs.readFile(file)
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      } catch {
        throw new Error(`${change.path} is not UTF-8 text: take one side`)
      }
      if (request.seen === null || fingerprint(text) !== request.seen) {
        throw new Error(`${change.path} changed since it was read: read it again`)
      }
      await replaceFile(file, request.content, { mode: stats.mode & 0o7777, expected: bytes, name: change.path })
      return [add]
    }
    const side = (await readConflict(folder, change.path))[request.take]
    return side.kind === 'absent' ? remove : [['--literal-pathspecs', 'checkout', `--${request.take}`, '--', change.path], add]
  }

  /**
   * Adds to an ignore file of a checkout, its `.gitignore` at the root or `.git/info/exclude`, a line leaving out a file
   * or a folder of it: the file itself or its folder, from the root, every file of its extension, anywhere, or a pattern
   * given, checked to leave it out before it is written. The path is an untracked one of the status read now, or a
   * tracked one taken out of the index first when asked. The line is added once, the file replaced as a whole. Gives the
   * git commands taking the path out of the index when asked, then telling whether git now ignores it.
   * @param request The path, what is left out, where, and whether the path stops being tracked.
   * @param folder The folder of the checkout.
   * @returns The arguments of each git command.
   * @throws {Error} When the path is not untracked, or not tracked when it is to stop being tracked or git would refuse
   * to take it out of the index, nothing then written; when it has no extension or a name a pattern cannot hold, the
   * pattern given does not leave it out, or the ignore file is not a file.
   */
  private async ignoreCommands (request: Extract<GitActionRequest, { action: 'ignore' }>, folder: string): Promise<string[][]> {
    const isFolder = request.kind === 'folder' || request.path.endsWith('/')
    const trimmed = request.path.replace(/\/+$/, '')
    const wanted = trimmed ? path.posix.normalize(trimmed) : ''
    const untrack = request.untrack === true
    if (untrack) {
      untrackedPath(wanted)
      this.checkInside(folder, wanted)
    }
    const under = (candidate: string): boolean => (isFolder ? candidate.startsWith(`${wanted}/`) : candidate === wanted)
    const files = !wanted
      ? []
      : untrack
        ? [...await listTracked(folder, [wanted])].filter(under)
        : (await readCheckoutStatus(folder)).changes.filter(change => change.status === '??').map(change => change.path).filter(under)
    const [file] = files
    if (file === undefined) {
      throw new Error(`${request.path} is not ${untrack ? 'tracked' : isFolder ? 'a folder holding untracked files' : 'an untracked file'} of the checkout`)
    }
    files.forEach(candidate => this.checkInside(folder, candidate))
    const refusal = untrack ? await untrackRefusal(folder, wanted) : null
    if (refusal) {
      throw new Error(refusal)
    }
    if (/[\r\n]/.test(wanted)) {
      throw new Error(`${wanted} has a line break an ignore file cannot hold`)
    }
    const name = path.posix.basename(wanted)
    const extension = name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.') + 1) : ''
    if (request.kind === 'extension' && !extension) {
      throw new Error(`${wanted} has no extension`)
    }
    const line = await this.ignoreLine(request, wanted, isFolder, extension, files)
    const into = request.into === 'exclude' ? 'exclude' : 'gitignore'
    const ignore = into === 'exclude' ? await gitPath(folder, 'info/exclude') : path.join(folder, '.gitignore')
    const label = into === 'exclude' ? '.git/info/exclude' : '.gitignore'
    const stats = await fs.lstat(ignore).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null
      }
      throw error
    })
    if (stats && !stats.isFile()) {
      throw new Error(`${label} is not a file`)
    }
    const bytes = stats ? await fs.readFile(ignore) : null
    const text = bytes?.toString('utf8') ?? ''
    if (!text.split(/\r?\n/).includes(line)) {
      await fs.mkdir(path.dirname(ignore), { recursive: true })
      await replaceFile(ignore, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`, { mode: stats ? stats.mode & 0o7777 : 0o644, expected: bytes, name: label })
    }
    return [...(untrack ? [untrackCommand(wanted)] : []), ['check-ignore', '-q', '--', file]]
  }

  /**
   * Gives the line of an ignore file leaving out a path: the path itself or its folder, from the root, every file of its
   * extension, or the pattern given once git tells it leaves out every file of the path.
   * @param request The path and what is left out.
   * @param wanted The path, from the root of the checkout, without a trailing `/`.
   * @param isFolder Whether the path is a folder.
   * @param extension The extension of its name, empty for none.
   * @param files The files of the path, or its untracked folders, that the line must leave out.
   * @returns The line.
   * @throws {Error} When the pattern is empty, holds a line break, or does not leave out every file of the path.
   */
  private async ignoreLine (request: Extract<GitActionRequest, { action: 'ignore' }>, wanted: string, isFolder: boolean, extension: string, files: string[]): Promise<string> {
    if (request.kind === 'extension') {
      return `*.${literalPattern(extension)}`
    }
    if (request.kind !== 'pattern') {
      return `/${literalPattern(wanted)}${isFolder ? '/' : ''}`
    }
    const pattern = typeof request.pattern === 'string' ? request.pattern : ''
    if (!pattern.trim() || /[\r\n]/.test(pattern)) {
      throw new Error('the pattern is empty or holds a line break')
    }
    const missed = await patternMisses(pattern, files)
    if (missed.length) {
      throw new Error(`the pattern ${pattern} does not leave out ${request.path}${missed.length < files.length || isFolder ? `: ${missed.slice(0, 3).join(', ')}${missed.length > 3 ? ` and ${missed.length - 3} more` : ''} stay` : ''}`)
    }
    return pattern
  }

  /**
   * Gives the prompt of an agent resolving the conflicts of a checkout: the one of the configuration, its operation,
   * branch and files in conflict filled in.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @returns The prompt, or why it cannot be given.
   */
  async conflictPrompt (id: string, folder: string): Promise<GitConflictPromptPayload> {
    try {
      const { worktree } = await this.checkout(id, folder)
      const status = await readCheckoutStatus(worktree.path)
      const files = status.changes.filter(isConflict).map(change => change.path)
      if (!files.length) {
        throw new Error('no file conflicts in this checkout')
      }
      const values: Record<string, string> = {
        OPERATION: (await readOperation(worktree.path)) ?? 'stash',
        BRANCH: status.branch || 'detached HEAD',
        FILES: files.map(file => `- ${file}`).join('\n')
      }
      const prompt = this._host.config().adt.git.conflictPrompt.replaceAll(/%\{ADT:(OPERATION|BRANCH|FILES)\}/g, (_, name: string) => values[name])
      return { repository: id, checkout: folder, prompt, error: null }
    } catch (error) {
      return { repository: id, checkout: folder, prompt: null, error: messageOf(error) }
    }
  }

  /**
   * Reads the versions of a conflicted file of a checkout, found among the files its status says conflict.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @param file The path of the file.
   * @returns The versions, or why they cannot be read.
   */
  async conflict (id: string, folder: string, file: string): Promise<GitConflictPayload> {
    const absent = { kind: 'absent' } as const
    const empty = { repository: id, checkout: folder, path: file, base: absent, ours: absent, theirs: absent, current: absent, seen: null }
    try {
      const { worktree } = await this.checkout(id, folder)
      const [change] = this.changesOf(await readCheckoutStatus(worktree.path), [file], isConflict)
      this.checkInside(worktree.path, change.path)
      const sides = await readConflict(worktree.path, change.path)
      return { ...empty, ...sides, seen: sides.current.kind === 'text' ? fingerprint(sides.current.text) : null, error: null }
    } catch (error) {
      return { ...empty, error: messageOf(error) }
    }
  }

  /**
   * Gives the git commands of a change of the stashes, run in a checkout: stash its changes, its untracked files too
   * when asked; apply or pop a stash in it; drop stashes, the last first so that each keeps its place until it is
   * dropped; bring back files of a stash in it, one command for its
   * tracked files and one for its untracked files, refused when one of them has changes there, or is there without
   * the index holding it, ignored or not, unless someone accepted to lose them. A stash must still be at the place it
   * was seen.
   * @param request The change.
   * @param folder The folder of the checkout.
   * @returns The arguments of each git command.
   * @throws {Error} When the stash moved or is gone, the stash holds no such file, or changes would be lost unasked.
   */
  private async stashCommands (request: Extract<GitActionRequest, { action: 'stashPush' | 'stashApply' | 'stashDrop' | 'stashRestoreFiles' }>, folder: string): Promise<string[][]> {
    if (request.action === 'stashPush' && request.paths !== undefined) {
      if (request.staged === true || request.include !== undefined) {
        throw new Error('files are stashed with their whole changes, nothing else asked')
      }
      const keepIndex = request.keepIndex === true
      return [['--literal-pathspecs', 'stash', 'push', '--include-untracked', ...(keepIndex ? ['--keep-index'] : []), ...(request.message.trim() ? ['-m', request.message.trim()] : []), '--', ...await this.stashedPaths(folder, request.paths, keepIndex)]]
    }
    if (request.action === 'stashPush') {
      if (request.include !== undefined && request.staged !== true) {
        throw new Error('files are put in the index again only for a stash of the index')
      }
      return [...await this.includedIn(folder, request.include), ['stash', 'push', ...(request.untracked ? ['--include-untracked'] : []), ...(request.staged === true ? ['--staged'] : []), ...(request.keepIndex === true ? ['--keep-index'] : []), ...(request.message.trim() ? ['-m', request.message.trim()] : [])]]
    }
    if (request.action === 'stashDrop') {
      const given: unknown = request.stashes
      if (!Array.isArray(given) || !given.length || !given.every((entry: { stash?: unknown, index?: unknown } | null) => typeof entry?.stash === 'string' && Number.isInteger(entry.index) && (entry.index as number) >= 0)) {
        throw new Error('no stash to drop')
      }
      const stashes = given as { stash: string, index: number }[]
      if (new Set(stashes.map(entry => entry.index)).size !== stashes.length) {
        throw new Error('a stash is asked to be dropped twice')
      }
      for (const entry of stashes) {
        if (!(await isStash(folder, entry.index, entry.stash))) {
          throw new Error('the stashes changed since they were read, read them again')
        }
      }
      return [...stashes].sort((first, second) => second.index - first.index).map(entry => ['stash', 'drop', `stash@{${entry.index}}`])
    }
    if (!(await isStash(folder, request.index, request.stash))) {
      throw new Error('the stashes changed since they were read, read them again')
    }
    const ref = `stash@{${request.index}}`
    switch (request.action) {
      case 'stashApply':
        return [['stash', request.pop ? 'pop' : 'apply', ref]]
      case 'stashRestoreFiles': {
        const paths = [...new Set(request.paths)]
        if (!paths.length) {
          throw new Error('no file to bring back')
        }
        const sources = new Map<string, string[]>()
        for (const file of paths) {
          const source = await stashSourceOf(folder, request.stash, file)
          if (!source) {
            throw new Error(`the stash holds no file ${file}`)
          }
          sources.set(source, [...sources.get(source) ?? [], file])
        }
        const changed = new Set((await readCheckoutStatus(folder)).changes.map(change => change.path))
        const tracked = await listTracked(folder, paths)
        const lost: string[] = []
        for (const file of paths) {
          if (changed.has(file) || (!tracked.has(file) && (await fs.lstat(path.join(folder, file)).catch(() => null)))) {
            lost.push(file)
          }
        }
        if (!request.overwrite && lost.length) {
          throw new Error(`${lost.join(', ')} ${lost.length === 1 ? 'has' : 'have'} changes in this checkout: confirm losing them`)
        }
        return [...sources].map(([source, files]) => ['--literal-pathspecs', 'restore', `--source=${source}`, '--worktree', '--', ...files])
      }
    }
  }

  /**
   * Lists the branches of a repository for its Branches tab.
   * @param id The identifier of the repository.
   * @returns The branches, or why they cannot be read.
   */
  async branchList (id: string): Promise<GitBranchListPayload> {
    try {
      const repository = await this.repository(id, true)
      return { repository: id, ...(await listBranchDetails(repository.path, await this.forgeProtected(repository))), error: null }
    } catch (error) {
      return { repository: id, base: null, local: [], remote: [], tags: [], error: messageOf(error) }
    }
  }

  /**
   * Counts the commits local branches deleted together hold that no other branch, branch of a remote or tag holds.
   * @param id The identifier of the repository.
   * @param branches The local branches.
   * @returns How many for each and for all of them, or why they cannot be counted.
   */
  async branchLost (id: string, branches: string[]): Promise<GitBranchLostPayload> {
    try {
      const repository = await this.repository(id, true)
      const { local } = await listBranches(repository.path)
      const unknown = branches.find(branch => !local.includes(branch))
      if (unknown !== undefined) {
        throw new Error(`${unknown} is not a local branch of the repository`)
      }
      const { each, total } = await countCommitsOnlyOn(repository.path, branches)
      return { repository: id, branches, lost: each, total, error: null }
    } catch (error) {
      return { repository: id, branches, lost: null, total: null, error: messageOf(error) }
    }
  }

  /**
   * Lists the stashes of a repository for its Stash tab.
   * @param id The identifier of the repository.
   * @returns The stashes, the last one first, or why they cannot be read.
   */
  async stashList (id: string): Promise<GitStashListPayload> {
    try {
      const repository = await this.repository(id, true)
      return { repository: id, stashes: await listStashes(repository.path), error: null }
    } catch (error) {
      return { repository: id, stashes: [], error: messageOf(error) }
    }
  }

  /**
   * Opens a file of a checkout in the file manager or VS Code, as the system offers it.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout.
   * @param file The path of the file, from the root of the checkout.
   * @param target Where it is opened.
   * @returns Why it could not be opened, null when it was.
   */
  async open (id: string, folder: string, file: string, target: GitOpenTarget): Promise<GitResultPayload> {
    try {
      const { worktree } = await this.checkout(id, folder)
      if (!GIT_OPEN_TARGETS.includes(target)) {
        throw new Error('not a place to open a file in')
      }
      if (typeof file !== 'string' || !file) {
        throw new Error('no file to open')
      }
      this.checkInside(worktree.path, file)
      const full = path.join(worktree.path, file)
      if (!isInFolder(realPathOf(worktree.path), realPathOf(full))) {
        throw new Error(`${file} leads outside ${worktree.path}`)
      }
      await openPlace(target, full, worktree.path)
      return { repository: id, checkout: folder, error: null }
    } catch (error) {
      return { repository: id, checkout: folder, error: messageOf(error) }
    }
  }

  /**
   * Reads which commit last changed each line of a file: of a checkout, as it is on disk, or as a commit of the
   * repository holds it.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout, null for a file read in a commit.
   * @param file The path of the file, from the root of the checkout or of the commit.
   * @param commit The commit the file is read in, null for the file of the checkout.
   * @returns The lines and their commits, or why they cannot be read.
   */
  async blame (id: string, folder: string | null, file: string, commit: string | null = null): Promise<GitBlamePayload> {
    const told = { repository: id, checkout: folder, commit, path: file }
    try {
      if (typeof file !== 'string' || !file) {
        throw new Error('no file to blame')
      }
      if (commit !== null) {
        const repository = await this.repository(id, true)
        const hash = typeof commit === 'string' ? await resolveCommit(repository.path, commit) : null
        if (!hash) {
          throw new Error(`${String(commit)} is not a commit of the repository`)
        }
        return { ...told, ...await readBlame(repository.path, file, hash), error: null }
      }
      if (typeof folder !== 'string') {
        throw new Error('no checkout to blame the file in')
      }
      const { worktree } = await this.checkout(id, folder, true)
      this.checkInside(worktree.path, file)
      return { ...told, ...await readBlame(worktree.path, file), error: null }
    } catch (error) {
      return { ...told, lines: [], commits: {}, error: messageOf(error) }
    }
  }

  /**
   * Reads a page of the history of a file, renames followed, the newest commit first: the first page from the commit a
   * checkout has checked out, or from a commit of the repository, the commit the main working tree has checked out
   * standing for one the repository does not hold; the next pages from where the page before ended.
   * @param id The identifier of the repository.
   * @param request The number of the request, given back with the page.
   * @param start Where the first page is read from.
   * @param file The path of the file, from the root of the repository.
   * @param after Where the page starts, as the page before told it, null for the first page.
   * @returns The page, or why it cannot be read.
   */
  async fileHistory (id: string, request: number, start: GitHistoryStart, file: string, after: GitFileHistoryCursor | null): Promise<GitFileHistoryPayload> {
    const empty: GitFileHistoryPayload = { repository: id, request, path: typeof file === 'string' ? file : '', after, next: null, fallback: false, commits: [], error: null }
    try {
      if (typeof file !== 'string' || !file) {
        throw new Error('not a history of a file to read')
      }
      const repository = await this.repository(id, true)
      const checkout = typeof start === 'object' && start !== null && 'checkout' in start && typeof start.checkout === 'string' ? start.checkout : null
      const commit = typeof start === 'object' && start !== null && 'commit' in start && typeof start.commit === 'string' ? start.commit : null
      if (checkout === null && commit === null) {
        throw new Error('not a place to read the history of a file from')
      }
      const folder = checkout === null ? repository.path : (await this.checkout(id, checkout, true)).worktree.path
      if (after !== null) {
        return { ...empty, ...await readFileHistory(folder, await this.historyCursor(folder, after)) }
      }
      let head = commit === null ? (await readLastCommit(folder))?.hash ?? null : await resolveCommit(folder, commit)
      const fallback = commit !== null && head === null
      if (fallback) {
        head = (await readLastCommit(folder))?.hash ?? null
      }
      return head ? { ...empty, fallback, ...await readFileHistory(folder, { revisions: [head], path: file, skip: 0 }) } : { ...empty, fallback }
    } catch (error) {
      return { ...empty, error: messageOf(error) }
    }
  }

  /**
   * Checks where a page of the history of a file starts, as the client gives it back: commits of the repository by
   * their hash, a path and a count.
   * @param folder A folder of the repository.
   * @param cursor Where the page starts.
   * @returns The same place, its commits by whole hash.
   * @throws {Error} When it is not such a place or names a commit the repository does not hold.
   */
  private async historyCursor (folder: string, cursor: unknown): Promise<GitFileHistoryCursor> {
    const { revisions, path: file, skip } = (typeof cursor === 'object' && cursor !== null ? cursor : {}) as Partial<Record<keyof GitFileHistoryCursor, unknown>>
    if (!Array.isArray(revisions) || !revisions.length || typeof file !== 'string' || !file || typeof skip !== 'number' || !Number.isInteger(skip) || skip < 0) {
      throw new Error('not a place of the history of a file')
    }
    const hashes: string[] = []
    for (const revision of revisions) {
      const hash = typeof revision === 'string' ? await resolveCommit(folder, revision) : null
      if (!hash) {
        throw new Error(`${String(revision)} is not a commit of the repository`)
      }
      hashes.push(hash)
    }
    return { revisions: hashes, path: file, skip }
  }

  /**
   * Lists the files a stash of a repository holds.
   * @param id The identifier of the repository.
   * @param hash The whole hash of the stash.
   * @returns The files, or why they cannot be read.
   */
  async stashFiles (id: string, hash: string): Promise<GitStashFilesPayload> {
    try {
      const repository = await this.repository(id, true)
      await this.stashOf(repository.path, hash)
      return { repository: id, stash: hash, files: await listStashFiles(repository.path, hash), error: null }
    } catch (error) {
      return { repository: id, stash: hash, files: [], error: messageOf(error) }
    }
  }

  /**
   * Finds a stash of a repository by its hash, among those git lists now.
   * @param folder A folder of the repository.
   * @param hash The whole hash of the stash.
   * @returns The stash.
   * @throws {Error} When the repository has no such stash.
   */
  private async stashOf (folder: string, hash: string): Promise<GitStashEntry> {
    const stash = (await listStashes(folder)).find(candidate => candidate.hash === hash)
    if (!stash) {
      throw new Error(`${hash} is not a stash of the repository, read the stashes again`)
    }
    return stash
  }

  /**
   * Gives the arguments of git adding a worktree on a new branch following nothing, from a branch or a commit, once its
   * name, branch and starting point are checked and `.worktrees/` is ignored by the repository.
   * @param request The worktree asked for.
   * @param main Whether it is asked from the main working tree.
   * @param repository The repository.
   * @returns The arguments of git.
   * @throws {Error} When a value is refused.
   */
  private async worktreeCommand (request: Extract<GitActionRequest, { action: 'worktreeAdd' }>, main: boolean, repository: FoundRepository): Promise<string[]> {
    if (!main) {
      throw new Error('worktrees are added from the main working tree')
    }
    const folder = this.newWorktreeFolder(repository, request.name)
    const { local, remote } = await listBranches(repository.path)
    if (!(await isBranchName(repository.path, request.branch)) || local.includes(request.branch)) {
      throw new Error(`${request.branch} is not a new branch name git accepts`)
    }
    let start: string | null = request.base === null ? null : local.includes(request.base) ? `refs/heads/${request.base}` : remote.includes(request.base) ? `refs/remotes/${request.base}` : request.base
    if (request.base !== null && !local.includes(request.base) && !remote.includes(request.base)) {
      start = await resolveCommit(repository.path, request.base)
      if (!start) {
        throw new Error(`${request.base} is not a branch or a commit of the repository`)
      }
    }
    await this.excludeWorktrees(repository.path)
    return ['worktree', 'add', '--no-track', '-b', request.branch, folder, ...(start === null ? [] : [start])]
  }

  /**
   * Checks the name of a new worktree of a repository.
   * @param repository The repository.
   * @param name The name.
   * @returns The folder of the worktree, relative to the main working tree.
   * @throws {Error} When git would refuse the name, or the folder exists.
   */
  private newWorktreeFolder (repository: FoundRepository, name: string): string {
    if (!WORKTREE_NAME.test(name) || name.includes('..')) {
      throw new Error(`${name} is not a name of a worktree: letters, digits, dots, dashes and underscores`)
    }
    if (existsSync(path.join(repository.path, WORKTREES_FOLDER_NAME, name))) {
      throw new Error(`${WORKTREES_FOLDER_NAME}/${name} already exists`)
    }
    return `${WORKTREES_FOLDER_NAME}/${name}`
  }

  /**
   * Gives the arguments of each git command checking out the last commit of a pull request from the main working tree:
   * fetch it from the reference the forge keeps of it, then create its branch on it, there or in a new worktree, the
   * branch following its branch of `origin` unless it comes from a fork, or, when the branch exists and is not one a
   * fork would take over, check it out and move it forward to that commit, git refusing when the branch holds commits
   * the pull request does not.
   * @param request The checkout asked for.
   * @param main Whether the command starts from the main working tree.
   * @param repository The repository.
   * @returns The arguments of each git command, in order.
   * @throws {Error} When a value is refused.
   */
  private async requestCheckoutCommands (request: Extract<GitActionRequest, { action: 'requestCheckout' }>, main: boolean, repository: FoundRepository): Promise<string[][]> {
    if (!main) {
      throw new Error('a pull request is checked out from the main working tree')
    }
    if (!REQUEST_REF.test(request.ref)) {
      throw new Error(`${request.ref} is not the reference a forge keeps of a pull request`)
    }
    if (!WHOLE_HASH.test(request.head)) {
      throw new Error(`${request.head} is not the whole hash of a commit`)
    }
    if (!(await isBranchName(repository.path, request.branch))) {
      throw new Error(`${request.branch} is not a branch name git accepts`)
    }
    const folder = request.worktree === null ? null : this.newWorktreeFolder(repository, request.worktree)
    const { local } = await listBranches(repository.path)
    const fetch = ['fetch', 'origin', request.ref]
    if (local.includes(request.branch) && request.fork) {
      throw new Error(`${request.branch} already exists: check the branch of the fork out under a name of its own`)
    }
    if (local.includes(request.branch)) {
      return folder === null
        ? [fetch, ['switch', request.branch], ['merge', '--ff-only', request.head]]
        : [fetch, ['worktree', 'add', folder, request.branch], ['-C', folder, 'merge', '--ff-only', request.head]]
    }
    const upstream = request.fork ? [] : [['config', `branch.${request.branch}.remote`, 'origin'], ['config', `branch.${request.branch}.merge`, `refs/heads/${request.branch}`]]
    if (folder === null) {
      return [fetch, ['switch', '-c', request.branch, request.head], ...upstream]
    }
    await this.excludeWorktrees(repository.path)
    return [fetch, ['worktree', 'add', '-b', request.branch, folder, request.head], ...upstream]
  }

  /**
   * Adds `.worktrees/` to the local exclusions of a repository, `info/exclude`, unless git already ignores it.
   * @param folder The main working tree of the repository.
   */
  async excludeWorktrees (folder: string): Promise<void> {
    if (await isIgnored(folder, `${WORKTREES_FOLDER_NAME}/`)) {
      return
    }
    const exclude = await gitPath(folder, 'info/exclude')
    await fs.mkdir(path.dirname(exclude), { recursive: true })
    const current = await fs.readFile(exclude, 'utf8').catch(() => '')
    await fs.appendFile(exclude, `${current && !current.endsWith('\n') ? '\n' : ''}${WORKTREES_FOLDER_NAME}/\n`)
  }

  /**
   * Runs a change of a checkout once the changes asked before in the same checkout ended, as VS Code runs its changes
   * one after the other, each bounded by the time git is given; a command running there still refuses it.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout, as the page shows it.
   * @param change The change.
   * @returns Why it was refused, null once done.
   */
  private async result (id: string, folder: string, change: (worktree: GitWorktree, main: boolean, repository: FoundRepository) => Promise<void>): Promise<GitResultPayload> {
    const turn = (this._changes.get(folder) ?? Promise.resolve()).then(async () => this.changeNow(id, folder, change))
    this._changes.set(folder, turn)
    try {
      return await turn
    } finally {
      if (this._changes.get(folder) === turn) {
        this._changes.delete(folder)
      }
    }
  }

  /**
   * Runs a change of a checkout found again among those git lists now, telling why it was refused.
   * @param id The identifier of the repository.
   * @param folder The folder of the checkout, as the page shows it.
   * @param change The change.
   * @returns Why it was refused, null once done.
   */
  private async changeNow (id: string, folder: string, change: (worktree: GitWorktree, main: boolean, repository: FoundRepository) => Promise<void>): Promise<GitResultPayload> {
    let held: string | null = null
    try {
      const { repository, worktree, main } = await this.checkout(id, folder)
      this.checkFree(worktree.path)
      this._changing.add(worktree.path)
      held = worktree.path
      await change(worktree, main, repository)
      return { repository: id, checkout: folder, error: null }
    } catch (error) {
      return { repository: id, checkout: folder, error: messageOf(error) }
    } finally {
      if (held !== null) {
        this._changing.delete(held)
        this._statuses.delete(held)
      }
    }
  }

  /**
   * Refuses to change a checkout while a command or another change started from the page runs in it.
   * @param folder The folder of the checkout.
   * @throws {Error} When something started from the page already changes the checkout.
   */
  private checkFree (folder: string): void {
    const running = [...this._actions.values()].some(action => action.state.status === 'running' && action.state.folder === folder)
    if (running || this._changing.has(folder)) {
      throw new Error('a git command started from here is already running in this checkout')
    }
  }
}

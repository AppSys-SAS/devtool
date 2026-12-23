import type {
  ForgeAction,
  ForgeArtifact,
  ForgeReports,
  ForgeSavedReply,
  ForgeSecurityFinding,
  ForgeTestCase,
  ForgeChangesTarget,
  ForgeCommit,
  ForgeCommentLines,
  ForgeFileChange,
  ForgeItemBase,
  ForgeItemDetail,
  ForgeItemState,
  ForgeJobLogSection,
  ForgeKind,
  ForgeChoice,
  ForgeChoiceField,
  ForgeIssueForm,
  ForgeIssueInput,
  ForgeLabel,
  ForgeListQuery,
  ForgeNoteVersion,
  ForgeOptionField,
  ForgePipelineAction,
  ForgePipelineList,
  ForgePipelineTarget,
  ForgePullRequestForm,
  ForgePullRequestInput,
  ForgeReference,
  ForgeTimelinePage,
  ForgeTimelinePart,
  ForgeUser,
  ForgeUserCard,
  ForgeWorkflow,
  GitAvatar,
  GitAvatarAuthor,
  GitFileChange,
  IssuePayload,
  PullRequestPayload
} from '@appsys-sas/devtool-shared'
import { createHash } from 'node:crypto'
import type { ForgeRepository } from '../repository.js'
import { type ChangeSide, MAX_CHANGE_BYTES } from '../status.js'

const REQUEST_TIMEOUT = 15_000

/** The most items of each state a list reads. */
export const LIST_SIZE = 50

export { LIST_PAGE_SIZE } from '@appsys-sas/devtool-shared'

/** The states an issue may be in. */
export type IssueState = Exclude<ForgeItemState, 'merged'>

/** Items of a repository, as the owner of a token sees them. */
export interface ForgeItems<T> {
  /** The username the token belongs to, null without token. */
  viewer: string | null
  items: T[]
}

/** A page of a list of the items of a repository, as the owner of a token sees them. */
export interface ForgeList<T> extends ForgeItems<T> {
  /** Where the next page starts, null after the last page. */
  next: string | null
}

/** A page of what a forge suggests for a filter of a list, with where the next page starts, null after the last. */
export type ForgeOptions = { next: string | null } & ({ field: 'users', options: ForgeUser[] } | { field: 'labels', options: ForgeLabel[] } | { field: 'milestones', options: string[] } | { field: 'branches', options: string[] } | { field: 'savedReplies', options: ForgeSavedReply[] } | { field: ForgeChoiceField, options: ForgeChoice[] })

/** How many saved replies are read of each place a forge keeps them. */
export const SAVED_REPLIES = 100

/**
 * Keeps the saved replies whose name holds the words searched, case ignored.
 * @param replies The saved replies.
 * @param search The words searched, empty for all.
 * @returns The saved replies kept, by name.
 */
export function savedRepliesMatching (replies: ForgeSavedReply[], search: string): ForgeSavedReply[] {
  const words = search.trim().toLowerCase()
  return replies.filter(reply => reply.name.toLowerCase().includes(words)).sort((first, second) => first.name.localeCompare(second.name))
}

/**
 * Reads the color of a label, `#rrggbb` with or without its `#`.
 * @param color The color the forge gives.
 * @returns The color as `#rrggbb` in lower case, null for any other form.
 */
export function labelColor (color: string | null | undefined): string | null {
  const found = /^#?([\da-f]{6})$/i.exec(color ?? '')
  return found ? `#${found[1].toLowerCase()}` : null
}

/**
 * Makes an address a forge gives absolute, an address on the forge itself resolved from its origin.
 * @param address The address, absolute or from the root of the forge.
 * @param origin The origin of the forge.
 * @returns The absolute address, null when there is none or when it is not a web address.
 */
export function absoluteUrl (address: string | null | undefined, origin: string): string | null {
  if (!address) {
    return null
  }
  try {
    const url = new URL(address, origin)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

/** The log of a job of a pipeline, as a forge gives it. */
export interface ForgeJobLogRead {
  /** Its text with its terminal colors, by step or section. */
  sections: ForgeJobLogSection[]
  /** Whether only its end is kept, the log being too long. */
  truncated: boolean
  /** Whether the forge gives the log only once the job ends, the sections holding its steps alone until then. */
  later: boolean
}

/** A service hosting git repositories, their pull requests and their issues. */
export interface GitForge {
  /** Its name in the configuration. */
  name: string
  /** The name shown to people. */
  label: string
  /** Iconify name of its icon. */
  icon: string
  /**
   * Tells whether a host is one of the forge when the configuration does not name it.
   * @param host The host, with its port.
   * @returns Whether the host belongs to the forge.
   */
  matches(host: string): boolean
  /**
   * Reads the pull requests of a repository, the {@link LIST_SIZE} last changed of each state asked for.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param states The states read.
   * @returns The pull requests, the last changed first.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  pullRequests(repository: ForgeRepository, token: string | null, states: readonly ForgeItemState[]): Promise<ForgeItems<PullRequestPayload>>
  /**
   * Reads the issues of a repository, the {@link LIST_SIZE} last changed of each state asked for.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param states The states read.
   * @returns The issues, the last changed first.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  issues(repository: ForgeRepository, token: string | null, states: readonly IssueState[]): Promise<ForgeItems<IssuePayload>>
  /**
   * Reads a page of the pull requests of a repository matching a query.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param query What the pull requests match, and their order.
   * @param after Where the page starts, as the page before gave it, null for the first page.
   * @returns The page.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  pullRequestList(repository: ForgeRepository, token: string | null, query: ForgeListQuery, after: string | null): Promise<ForgeList<PullRequestPayload>>
  /**
   * Reads a page of the issues of a repository matching a query.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param query What the issues match, and their order; a query for merged items reads the open ones.
   * @param after Where the page starts, as the page before gave it, null for the first page.
   * @returns The page.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  issueList(repository: ForgeRepository, token: string | null, query: ForgeListQuery, after: string | null): Promise<ForgeList<IssuePayload>>
  /**
   * Reads what the page of a pull request or an issue shows besides its row.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param kind What the item is.
   * @param number Its number.
   * @returns What its page shows, the files its description holds aside, null when the repository has no such item.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  detail(repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number): Promise<Omit<ForgeItemDetail, 'media'> | null>
  /**
   * Opens a file uploaded to the repository and linked from the text of its items, its body read as it arrives.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param upload The path of the file among the uploads, `<secret>/<name>`.
   * @returns The answer of the forge, null when it holds no such file or keeps no uploads apart.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  upload(repository: ForgeRepository, token: string | null, upload: string): Promise<Response | null>
  /**
   * Does something to an item of a repository, or to one of its comments, discussions or checks.
   * @param repository The repository.
   * @param token The access token.
   * @param kind What the item is.
   * @param number Its number.
   * @param detail What its page shows, as read before the action: its identifier for the forge and its last commit.
   * @param action What is done.
   * @throws {ForgeError} When the forge refuses or fails, or the action does not apply to the item.
   */
  act(repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number, detail: Pick<ForgeItemDetail, 'id' | 'pullRequest'>, action: ForgeAction): Promise<void>
  /**
   * Reads the last pipelines of a pull request, of a branch or of the whole repository, the last first, with their jobs.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param target Whose pipelines are read.
   * @param count The most pipelines read.
   * @returns The pipelines, none when the forge holds none for it, and whether older ones follow.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  pipelines(repository: ForgeRepository, token: string | null, target: ForgePipelineTarget, count: number): Promise<ForgePipelineList>
  /**
   * Lists the workflows a person may start on a branch.
   * @param repository The repository.
   * @param token The access token.
   * @param branch The branch.
   * @returns The workflows, null on a forge running the one pipeline of the branch.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  workflows(repository: ForgeRepository, token: string | null, branch: string): Promise<ForgeWorkflow[] | null>
  /**
   * Does something to a pipeline or to one of its jobs, or starts a new pipeline of a branch.
   * @param repository The repository.
   * @param token The access token.
   * @param action What is done.
   * @throws {ForgeError} When the forge refuses or fails, or cannot do it.
   */
  actOnPipelines(repository: ForgeRepository, token: string | null, action: ForgePipelineAction): Promise<void>
  /**
   * Lists the files a pipeline kept: the archives of the jobs of GitLab, the artifacts of a workflow run of GitHub.
   * @param repository The repository.
   * @param token The access token.
   * @param pipelineId The identifier of the pipeline.
   * @returns The files.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  pipelineArtifacts(repository: ForgeRepository, token: string | null, pipelineId: string): Promise<ForgeArtifact[]>
  /**
   * Reads the reports a pipeline of a pull request made, those of the last one compared with its target branch.
   * @param repository The repository.
   * @param token The access token.
   * @param number The number of the pull request.
   * @param pipelineId The identifier of the pipeline, null for the last one.
   * @returns The reports, null when the forge keeps none.
   * @throws {ForgeError} When the forge refuses or fails, or keeps no such pipeline.
   */
  pullRequestReports(repository: ForgeRepository, token: string | null, number: number, pipelineId: string | null): Promise<ForgeReports | null>
  /**
   * Reads a page of the tests of a suite of a pipeline, those that failed first.
   * @param repository The repository.
   * @param token The access token.
   * @param pipelineId The identifier of the pipeline.
   * @param jobs The jobs whose results the suite gathers.
   * @param after Where the page starts, null for the first one.
   * @returns The tests, with where the next page starts, null after the last one.
   * @throws {ForgeError} When the forge refuses or fails, or keeps no such suite.
   */
  testCases(repository: ForgeRepository, token: string | null, pipelineId: string, jobs: string[], after: string | null): Promise<{ cases: ForgeTestCase[], next: string | null }>
  /**
   * Reads a page of all the findings of the security scans of a pipeline, new or not, the most severe first.
   * @param repository The repository.
   * @param token The access token.
   * @param pipelineId The identifier of the pipeline.
   * @param after Where the page starts, null for the first one.
   * @returns The findings, with where the next page starts, null after the last one.
   * @throws {ForgeError} When the forge refuses or fails, or keeps no such pipeline.
   */
  pipelineFindings(repository: ForgeRepository, token: string | null, pipelineId: string, after: string | null): Promise<{ findings: ForgeSecurityFinding[], next: string | null }>
  /**
   * Opens a file a pipeline kept, its body read as long as it takes.
   * @param repository The repository.
   * @param token The access token.
   * @param artifact The file, as the forge listed it.
   * @returns The answer of the forge, null when it no longer holds the file.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  artifactFile(repository: ForgeRepository, token: string | null, artifact: ForgeArtifact): Promise<Response | null>
  /**
   * Reads the end of the log of a job of a pipeline.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param job The identifier of the job, as its pipeline gives it.
   * @returns The end of its log, with its terminal colors, by step or section.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  jobLog(repository: ForgeRepository, token: string | null, job: string): Promise<ForgeJobLogRead>
  /**
   * Renders a text as the forge shows it in the repository: its references, mentions and labels as links.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param text The text, in Markdown.
   * @returns The HTML.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  renderMarkdown(repository: ForgeRepository, token: string | null, text: string): Promise<string>
  /**
   * Sends a file to attach to a text of the repository.
   * @param repository The repository.
   * @param token The access token.
   * @param name The name of the file.
   * @param mime Its media type.
   * @param bytes Its content.
   * @returns The Markdown linking the file.
   * @throws {ForgeError} When the forge takes no files from its API, refuses the file or fails.
   */
  uploadFile(repository: ForgeRepository, token: string | null, name: string, mime: string, bytes: Uint8Array): Promise<string>
  /**
   * Counts the items of a kind each query keeps, in one request.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param kind What is counted.
   * @param queries What the items counted match, their order ignored.
   * @returns How many items each query keeps, in the order of the queries.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  count(repository: ForgeRepository, token: string | null, kind: ForgeKind, queries: readonly ForgeListQuery[]): Promise<number[]>
  /**
   * Reads a pull request of a repository.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param number Its number.
   * @returns The username the token belongs to and the pull request, null when the repository has none of that number.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  pullRequest(repository: ForgeRepository, token: string | null, number: number): Promise<{ viewer: string | null, item: PullRequestPayload | null }>
  /**
   * Reads an issue of a repository.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param number Its number.
   * @returns The username the token belongs to and the issue, null when the repository has none of that number.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  issue(repository: ForgeRepository, token: string | null, number: number): Promise<{ viewer: string | null, item: IssuePayload | null }>
  /**
   * Reads a commit of a repository.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param sha The hash of the commit, whole or its start.
   * @returns The commit, its checks unknown.
   * @throws {ForgeError} When the repository holds no such commit, or when the forge refuses or fails.
   */
  commit(repository: ForgeRepository, token: string | null, sha: string): Promise<ForgeCommit>
  /**
   * Reads what the forge suggests for a filter of the lists of a repository, or for a branch to choose.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param field What is suggested: people, labels, milestones or branches, the last updated branches first.
   * @param search Words the suggestions hold, empty for any.
   * @param after Where the page starts, as the page before it gave it, null for the first page.
   * @returns A page of the suggestions, the most relevant first.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  options(repository: ForgeRepository, token: string | null, field: Exclude<ForgeOptionField, 'references'>, search: string, after: string | null): Promise<ForgeOptions>
  /**
   * Reads a page of the pull requests and issues of a repository a text may refer to: those whose number starts with
   * the digits searched, the last first, or those whose title holds the words searched.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param kinds The kinds of items read.
   * @param search The digits or the words searched, empty for the last items.
   * @param after Where the page starts, as the page before it gave it, null for the first page.
   * @returns The items of the page, and where the next page starts, null after the last.
   * @throws {ForgeError} When the start of the page is not one a page gave, or when the forge refuses or fails.
   */
  references(repository: ForgeRepository, token: string | null, kinds: ForgeKind[], search: string, after: string | null): Promise<{ options: ForgeReference[], next: string | null }>
  /**
   * Reads a part of the timeline of a pull request or of an issue: comments, reviews, commits and changes.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param kind Whether the item is a pull request or an issue.
   * @param number The number of the item.
   * @param page The last events, or every event before a place a previous part gave.
   * @returns What happened, the oldest first, and what comes before.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  timeline(repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number, page: ForgeTimelinePage): Promise<ForgeTimelinePart>
  /**
   * Reads the commits of a pull request and the files it changes, or those changed in part of it.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param number The number of the pull request.
   * @param target Which of its changes are read, null for the whole pull request.
   * @returns Its commits, the oldest first, and the files.
   * @throws {ForgeError} When the forge refuses or fails, or when it keeps no such changes.
   */
  pullRequestChanges(repository: ForgeRepository, token: string | null, number: number, target: ForgeChangesTarget | null): Promise<ForgeChanges>
  /**
   * Reads a file of a commit as the forge holds it, without reading a file larger than {@link MAX_CHANGE_BYTES}.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param commit The whole hash of the commit.
   * @param file The path of the file.
   * @returns The file, absent when the commit does not hold it, a folder for a folder or a submodule.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  fileSide(repository: ForgeRepository, token: string | null, commit: string, file: string): Promise<ChangeSide>
  /**
   * Opens a file of a commit as the forge holds it, its body read as it arrives.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param commit The whole hash of the commit.
   * @param file The path of the file.
   * @returns The answer of the forge, null when the commit does not hold the file.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  fileStream(repository: ForgeRepository, token: string | null, commit: string, file: string): Promise<Response | null>
  /**
   * Reads which branches the forge protects: branch names, or patterns where `*` stands for any characters.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @returns The names and patterns.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  protectedBranches(repository: ForgeRepository, token: string | null): Promise<string[]>
  /**
   * Finds the persons of the forge the authors of commits are.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param authors The authors, by email and name.
   * @returns The picture and username of each author, by email in lower case, null when the forge does not know them;
   * and those of other authors the forge gave on the way.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  avatars(repository: ForgeRepository, token: string | null, authors: readonly GitAvatarAuthor[]): Promise<Record<string, GitAvatar | null>>
  /**
   * Reads what the forge tells of a person.
   * @param repository The repository, which gives the forge.
   * @param token The access token, null to read as an anonymous person.
   * @param username The username of the person.
   * @returns The person, null when the forge knows no such person.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  user(repository: ForgeRepository, token: string | null, username: string): Promise<ForgeUserCard | null>
  /**
   * Reads the versions the forge keeps of a comment.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param noteId The identifier of the comment.
   * @returns The versions, the last first.
   * @throws {ForgeError} When the forge keeps no versions of comments, refuses or fails.
   */
  noteVersions(repository: ForgeRepository, token: string | null, noteId: string): Promise<ForgeNoteVersion[]>
  /**
   * Reads what the form opening an issue offers: its templates, types, statuses, custom fields, and the fields the
   * forge, its plan and the rights of the person allow.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @returns The form, without its integration.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  issueForm(repository: ForgeRepository, token: string | null): Promise<Omit<ForgeIssueForm, 'key' | 'error'>>
  /**
   * Opens an issue in the repository.
   * @param repository The repository.
   * @param token The access token.
   * @param input What the issue is opened with.
   * @returns The number of the issue and its address.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  createIssue(repository: ForgeRepository, token: string | null, input: ForgeIssueInput): Promise<{ number: number, url: string }>
  /**
   * Reads what the form opening a pull request offers: the branches compared, the pull request already open between
   * them, the templates, the title and description the forge starts with, and the fields the person may set.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param source The source branch, null before one is chosen.
   * @param target The target branch, null for the default branch.
   * @returns The form.
   * @throws {ForgeError} When a branch is not on the forge, or when the forge refuses or fails.
   */
  pullRequestForm(repository: ForgeRepository, token: string | null, source: string | null, target: string | null): Promise<ForgePullRequestForm>
  /**
   * Opens a pull request, or sets the fields of one opened before that the forge refused then.
   * @param repository The repository.
   * @param token The access token.
   * @param input What the pull request is opened with.
   * @param number The pull request opened before whose fields are set again, null to open one.
   * @returns The number of the pull request, its address, and the fields the forge refused to set.
   * @throws {ForgeError} When the forge refuses to open it, or fails.
   */
  createPullRequest(repository: ForgeRepository, token: string | null, input: ForgePullRequestInput, number: number | null): Promise<{ number: number, url: string, failures: string[] }>
  /**
   * Gives the branch a pull request resolving an issue is opened from: the one already made for the issue, else one
   * created from the default branch and named as the forge names it.
   * @param repository The repository.
   * @param token The access token.
   * @param number The number of the issue.
   * @returns The name of the branch, and whether it was created now.
   * @throws {ForgeError} When the forge holds no such issue, refuses or fails.
   */
  createIssueBranch(repository: ForgeRepository, token: string | null, number: number): Promise<{ branch: string, created: boolean }>
  /**
   * Finds the pull requests holding a commit.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param sha The hash of the commit, whole or its start.
   * @returns Their numbers, the open ones first, then the merged ones, then the closed ones.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  commitRequests(repository: ForgeRepository, token: string | null, sha: string): Promise<number[]>
}

/** How early a pull request comes when several hold a commit, by its state; the lowest first. */
export const REQUEST_STATE_RANK: Record<string, number> = { open: 0, opened: 0, merged: 1, closed: 2 }

/**
 * Gives a file a pull request changes its fingerprint, whether the person viewed it and the lines it takes comments on.
 * @param change The file.
 * @param patch Its patch as the forge gives it, null or empty when the forge leaves it out.
 * @param viewed Whether the person viewed it, as the forge tells it, null when it does not.
 * @param commentLines The lines of each version the forge takes comments on, null for any line.
 * @returns The file, its fingerprint changing with its patch, or with its counts of lines when the patch is left out.
 */
export function forgeFile (change: GitFileChange, patch: string | null | undefined, viewed: ForgeFileChange['viewed'], commentLines: ForgeCommentLines | null): ForgeFileChange {
  const changes = patch || `${change.status}\0${change.additions ?? ''}\0${change.deletions ?? ''}`
  return { ...change, fingerprint: createHash('sha1').update(`${change.from ?? ''}\0${change.path}\0${changes}`).digest('hex'), viewed, commentLines }
}

/**
 * Gives the lines of each version a unified patch shows, from the header of each of its blocks: the lines of a diff a
 * forge resolves a comment on.
 * @param patch The patch, null or empty when the forge leaves it out.
 * @returns The ranges of lines of each version, none when there is no patch.
 */
export function patchLines (patch: string | null | undefined): ForgeCommentLines {
  const lines: ForgeCommentLines = { old: [], new: [] }
  for (const header of (patch ?? '').matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const ranges: [keyof ForgeCommentLines, string, string | undefined][] = [['old', header[1], header[2]], ['new', header[3], header[4]]]
    for (const [side, start, count] of ranges) {
      const first = Number(start)
      const length = count === undefined ? 1 : Number(count)
      if (length > 0) {
        lines[side].push([first, first + length - 1])
      }
    }
  }
  return lines
}

/**
 * Escapes text for HTML.
 * @param text The text.
 * @returns The text, its special characters escaped.
 */
export function escapeHtml (text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/**
 * Gives the message of a commit after its first line, without the blank lines around it.
 * @param message The whole message.
 * @returns The rest of the message, empty for none.
 */
export function commitBody (message: string): string {
  return message.split('\n').slice(1).join('\n').replace(/^\s*\n|\s+$/g, '')
}

/** The commits of a pull request and the files it, or one of its commits, changes. */
export interface ForgeChanges {
  /** The commits, the oldest first; their signatures and checks are told only for the whole pull request. */
  commits: ForgeCommit[]
  /** The commit the files are compared with: the common ancestor of the pull request with its target, or the first parent of the commit. */
  base: string | null
  /** The commit holding the files as changed. */
  head: string | null
  files: ForgeFileChange[]
  /** Whether the forge gave only part of the files, from its own limit. */
  truncated: boolean
}

/**
 * Reads the body of an answer of a forge holding a file, never more than {@link MAX_CHANGE_BYTES} and one byte.
 * @param response The answer.
 * @returns The file, too large when the body holds more than the limit.
 */
export async function readBodySide (response: Response): Promise<ChangeSide> {
  const chunks: Buffer[] = []
  let size = 0
  const reader = response.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    chunks.push(Buffer.from(value))
    size += value.length
    if (size > MAX_CHANGE_BYTES) {
      await reader.cancel()
      return { kind: 'tooLarge', size }
    }
  }
  return { kind: 'bytes', bytes: Buffer.concat(chunks) }
}

/**
 * Asks a forge for a file, a missing file being told rather than refused.
 * @param label The name of the forge, in the messages.
 * @param url The address called.
 * @param init The other request options.
 * @returns The answer, null when the forge holds no such file.
 * @throws {ForgeError} When the forge cannot be reached or answers another error.
 */
export async function requestFile (label: string, url: string, init: RequestInit): Promise<Response | null> {
  return fileAnswer(label, url, init, AbortSignal.timeout(REQUEST_TIMEOUT))
}

/** The most redirects followed for a file. */
const MAX_REDIRECTS = 5

/** The statuses of a redirect. */
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])

/**
 * Asks a forge for a file, following its redirects, the headers of the request, its credentials among them, sent only
 * to the origin of the forge, never to the storage it may redirect to.
 * @param label The name of the forge, in the messages.
 * @param url The address called.
 * @param init The other request options.
 * @param signal Stops the request.
 * @returns The answer, null when the forge holds no such file.
 * @throws {ForgeError} When the forge cannot be reached, redirects too often, or answers another error.
 */
async function fileAnswer (label: string, url: string, init: RequestInit, signal: AbortSignal): Promise<Response | null> {
  const origin = new URL(url).origin
  let address = url
  let request = init
  let onForge = true
  let response: Response
  for (let redirects = 0; ; redirects += 1) {
    try {
      response = await fetch(address, { ...request, redirect: 'manual', signal })
    } catch (error) {
      throw new ForgeError(0, `${label} unreachable: ${error instanceof Error ? error.message : String(error)}`)
    }
    const location = REDIRECTS.has(response.status) ? response.headers.get('location') : null
    if (location === null) {
      break
    }
    await response.body?.cancel()
    if (redirects === MAX_REDIRECTS) {
      throw new ForgeError(508, `${label}: more than ${MAX_REDIRECTS} redirects`)
    }
    try {
      address = new URL(location, address).href
    } catch {
      throw new ForgeError(502, `${label}: a redirect to an invalid address`)
    }
    const toGet = response.status === 303 && !['GET', 'HEAD'].includes(request.method ?? 'GET')
    const method = toGet ? 'GET' : request.method
    onForge = onForge && new URL(address).origin === origin
    request = onForge ? { ...init, method, ...(toGet ? { body: undefined } : {}) } : { method }
  }
  if (response.status === 404) {
    await response.body?.cancel()
    return null
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new ForgeError(response.status, `${label} ${response.status}: ${response.statusText}`)
  }
  return response
}

/**
 * Asks a forge for a file of any size: its answer must start within the time a request is given, its body is then
 * read as long as it takes.
 * @param label The name of the forge, in errors.
 * @param url The address of the file.
 * @param init The request options.
 * @returns The answer, its body not read yet, null when the forge holds no such file.
 * @throws {ForgeError} When the forge cannot be reached in time, refuses or fails.
 */
export async function requestStream (label: string, url: string, init: RequestInit): Promise<Response | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`no answer within ${REQUEST_TIMEOUT / 1000} seconds`)), REQUEST_TIMEOUT)
  try {
    return await fileAnswer(label, url, init, controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

/** The most bytes of the log of a job kept, its end. */
export const MAX_LOG_BYTES = 2 * 1024 * 1024

/** How many numbers of items are looked up at once when references are searched by the start of their number. */
export const REFERENCE_NUMBERS = 50

/** How many references are read at once when they are searched by words. */
export const REFERENCE_PAGE = 20

/** How many branches a page of the suggestions holds. */
export const BRANCH_PAGE = 30

/**
 * Gives the numbers of items starting with some digits, the biggest first: those of as many digits as the last item,
 * then of fewer digits, down to the digits themselves.
 * @param digits The digits the numbers start with.
 * @param last The number of the last item, none being bigger.
 * @param offset How many numbers of the run are skipped.
 * @param count How many numbers are given at most.
 * @returns The numbers.
 */
export function numbersStartingWith (digits: string, last: number, offset: number, count: number): number[] {
  if (!/^[1-9]\d*$/.test(digits)) {
    return []
  }
  const numbers: number[] = []
  let skipped = offset
  for (let length = String(last).length; length >= digits.length && numbers.length < count; length -= 1) {
    const scale = 10 ** (length - digits.length)
    const high = Math.min(last, (Number(digits) + 1) * scale - 1)
    const low = Number(digits) * scale
    const size = Math.max(0, high - low + 1)
    if (skipped >= size) {
      skipped -= size
      continue
    }
    for (let number = high - skipped; number >= low && numbers.length < count; number -= 1) {
      numbers.push(number)
    }
    skipped = 0
  }
  return numbers
}

/**
 * Reads where the next page of references starts, as a page of them gave it.
 * @param after The start given by the page before, null for the first page.
 * @returns The start of the page, null for the first page.
 * @throws {ForgeError} When it is not a start a page of references gave.
 */
export function referencePage (after: string | null): Record<string, unknown> | null {
  if (after === null) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(after)
  } catch {
    parsed = null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ForgeError(400, 'Not the start of a page of references')
  }
  return parsed as Record<string, unknown>
}

/**
 * Reads the end of a log as it arrives, without holding more than {@link MAX_LOG_BYTES} of it, a log cut starting at
 * its first whole line kept.
 * @param response The answer of the forge holding the log.
 * @returns The text kept, and whether the log was cut.
 */
export async function readLogTail (response: Response): Promise<{ log: string, truncated: boolean }> {
  const chunks: Uint8Array[] = []
  let size = 0
  let truncated = false
  for await (const chunk of response.body ?? []) {
    chunks.push(chunk)
    size += chunk.byteLength
    while (size - (chunks[0]?.byteLength ?? 0) >= MAX_LOG_BYTES) {
      size -= chunks.shift()?.byteLength ?? 0
      truncated = true
    }
  }
  const bytes = Buffer.concat(chunks)
  const kept = size > MAX_LOG_BYTES ? bytes.subarray(size - MAX_LOG_BYTES) : bytes
  truncated ||= kept.byteLength < bytes.byteLength
  const start = truncated ? kept.indexOf(0x0a) + 1 : 0
  return { log: kept.subarray(start).toString('utf8'), truncated }
}

/** The most pages of a list read from a forge, by kind of list. */
export const CHANGE_PAGES = { files: 30, commits: 10 }
/** How many entries a page of a list read from a forge holds. */
export const CHANGE_PAGE_SIZE = 100

/**
 * Reads the pages of a list of a forge, until one holds fewer entries than a page holds or the most pages are read.
 * @param read Reads a page, from 1.
 * @param pages The most pages read.
 * @returns The entries, and whether the last page read was full, more entries then possibly left unread.
 */
export async function readPages<T> (read: (page: number) => Promise<T[]>, pages: number): Promise<{ entries: T[], full: boolean }> {
  const entries: T[] = []
  for (let page = 1; page <= pages; page += 1) {
    const answer = await read(page)
    entries.push(...answer)
    if (answer.length < CHANGE_PAGE_SIZE) {
      return { entries, full: false }
    }
  }
  return { entries, full: true }
}

/**
 * Counts the lines a patch in the unified format adds and removes.
 * @param patch The patch.
 * @returns The lines added and removed.
 */
export function countPatchLines (patch: string): { additions: number, deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++ ')) {
      additions += 1
    } else if (line.startsWith('-') && !line.startsWith('--- ')) {
      deletions += 1
    }
  }
  return { additions, deletions }
}

/** A refusal or a failure of a forge. */
export class ForgeError extends Error {
  /**
   * @param status The HTTP status of the answer, 0 when the forge was not reached.
   * @param message Why the request failed.
   */
  constructor (
    readonly status: number,
    message: string
  ) {
    super(message)
    this.name = 'ForgeError'
  }
}

/**
 * Joins the items read for each state into one list, the last changed first, an item read twice kept as
 * last changed.
 * @param lists The items of each state, in the order of the states.
 * @returns The items.
 */
export function joinStates<T extends ForgeItemBase> (lists: T[][]): T[] {
  const numbers = new Set<number>()
  return lists
    .flat()
    .sort((first, second) => Date.parse(second.updatedAt) - Date.parse(first.updatedAt))
    .filter(item => !numbers.has(item.number) && numbers.add(item.number))
}

/**
 * Calls a JSON API of a forge.
 * @param label The name of the forge, in the messages.
 * @param url The address called.
 * @param init The other request options.
 * @returns The decoded answer.
 * @throws {ForgeError} When the forge cannot be reached or answers an error.
 */
export async function requestJson<T> (label: string, url: string, init: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT) })
  } catch (error) {
    throw new ForgeError(0, `${label} unreachable: ${error instanceof Error ? error.message : String(error)}`)
  }

  const body = (await response.json().catch(() => null)) as { message?: unknown, error?: unknown, errors?: { message?: unknown }[] } | null
  if (!response.ok) {
    const graphql = Array.isArray(body?.errors) ? body.errors[0]?.message : undefined
    const message = reasonOf(body?.message) ?? (typeof body?.error === 'string' ? body.error : typeof graphql === 'string' ? graphql : response.statusText)
    throw new ForgeError(response.status, `${label} ${response.status}: ${message}`)
  }
  return body as T
}

/**
 * Turns the name of a branch into the title the forges give a pull request from it: dashes and underscores become
 * spaces, then only the first letter is upper case.
 * @param branch The name of the branch.
 * @returns The title.
 */
export function branchTitle (branch: string): string {
  const words = branch.replace(/[-_]/g, ' ').trimStart().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Reads the reason a forge gives for a refusal: a text, a list of texts, or texts by the field they are about.
 * @param message The reason as the forge gives it.
 * @returns The reason as one text, null when the forge gave none.
 */
function reasonOf (message: unknown): string | null {
  if (typeof message === 'string') {
    return message
  }
  if (Array.isArray(message)) {
    return message.filter(entry => typeof entry === 'string').join(', ') || null
  }
  if (message && typeof message === 'object') {
    return Object.entries(message).map(([field, reasons]) => `${field} ${Array.isArray(reasons) ? reasons.join(', ') : String(reasons)}`).join('; ') || null
  }
  return null
}

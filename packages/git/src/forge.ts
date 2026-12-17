import type { ForgeItemBase, ForgeItemState, ForgeKind, ForgeTimelinePage, ForgeTimelinePart, GitAvatarAuthor, GitCommit, GitFileChange, IssuePayload, PullRequestPayload } from '@appsys-sas/devtool-shared'
import type { ForgeRepository } from './repository.js'
import { type ChangeSide, MAX_CHANGE_BYTES } from './status.js'

const REQUEST_TIMEOUT = 15_000

/** The most items of each state a list reads. */
export const LIST_SIZE = 50

/** The states an issue may be in. */
export type IssueState = Exclude<ForgeItemState, 'merged'>

/** Items of a repository, as the owner of a token sees them. */
export interface ForgeItems<T> {
  /** The username the token belongs to, null without token. */
  viewer: string | null
  items: T[]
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
   * Reads the commits of a pull request and the files it changes, or those one of its commits changes.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param number The number of the pull request.
   * @param commit The whole hash of one of its commits, null for the whole pull request.
   * @returns Its commits, the oldest first, and the files.
   * @throws {ForgeError} When the forge refuses or fails, or when the commit is not one of the pull request.
   */
  pullRequestChanges(repository: ForgeRepository, token: string | null, number: number, commit: string | null): Promise<ForgeChanges>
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
   * Reads the pictures the forge shows for authors of commits.
   * @param repository The repository.
   * @param token The access token, null to read as an anonymous person.
   * @param authors The authors, by email and name.
   * @returns The address of the picture of each author, by email in lower case, null when the forge shows none; and of
   * other authors the forge gave on the way.
   * @throws {ForgeError} When the forge refuses or fails.
   */
  avatars(repository: ForgeRepository, token: string | null, authors: readonly GitAvatarAuthor[]): Promise<Record<string, string | null>>
}

/** The commits of a pull request and the files it, or one of its commits, changes. */
export interface ForgeChanges {
  /** The commits, the oldest first. */
  commits: GitCommit[]
  /** The commit the files are compared with: the common ancestor of the pull request with its target, or the first parent of the commit. */
  base: string | null
  /** The commit holding the files as changed. */
  head: string | null
  files: GitFileChange[]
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
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT) })
  } catch (error) {
    throw new ForgeError(0, `${label} unreachable: ${error instanceof Error ? error.message : String(error)}`)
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

  const body = (await response.json().catch(() => null)) as { message?: unknown, error?: unknown } | null
  if (!response.ok) {
    const message = typeof body?.message === 'string' ? body.message : typeof body?.error === 'string' ? body.error : response.statusText
    throw new ForgeError(response.status, `${label} ${response.status}: ${message}`)
  }
  return body as T
}

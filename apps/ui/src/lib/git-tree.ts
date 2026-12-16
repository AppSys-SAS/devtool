import { shallowRef } from 'vue'
import type { GitTreeCommit, GitTreeFilter, GitTreePayload } from '@appsys-sas/devtool-shared'
import { NO_TREE_FILTER } from '@appsys-sas/devtool-shared'

/** How close to the end of the commits loaded the list may come before the next page is asked for. */
export const TREE_PREFETCH_ROWS = 50

/**
 * Loads the history of a repository page by page as its list comes near the end of what is loaded: one page asked at a
 * time, each page following the last commit loaded, the whole history read again from the top when the server tells it
 * changed meanwhile, and a page answering another request than the last, for another repository or after the loader
 * was left ignored.
 */
export class GitTreeLoader {
  /** The commits loaded, in order. */
  readonly commits = shallowRef<GitTreeCommit[]>([])
  /** Whether a page is being read. */
  readonly loading = shallowRef(false)
  /** Whether the last page loaded ends the history. */
  readonly end = shallowRef(false)
  readonly error = shallowRef<string | null>(null)
  /** Which commits are read. */
  readonly filtered = shallowRef<GitTreeFilter>(NO_TREE_FILTER)
  private _closed = false
  /** The number of the last page asked for. */
  private _asked = 0

  /**
   * @param repository The identifier of the repository.
   * @param request Asks the server for the page following some commits.
   * @param request.request The number of the request, given back with the page.
   * @param request.skip How many commits are loaded.
   * @param request.after The last commit loaded, null before the first page.
   * @param request.filter Which commits are read.
   */
  constructor (
    readonly repository: string,
    private readonly request: (request: number, skip: number, after: string | null, filter: GitTreeFilter) => void
  ) {}

  /**
   * Reads the history again from the top, only the commits a filter keeps.
   * @param filter The filter.
   */
  filter (filter: GitTreeFilter): void {
    this.filtered.value = filter
    this.start()
  }

  /**
   * Forgets the commits loaded and asks for the first page.
   */
  start (): void {
    this.commits.value = []
    this.end.value = false
    this.error.value = null
    this.loading.value = false
    this.next()
  }

  /**
   * Asks for the next page unless one is being read, the history is all loaded or the loader was left.
   * @returns Whether a page was asked for.
   */
  next (): boolean {
    if (this._closed || this.loading.value || this.end.value || this.error.value !== null) {
      return false
    }
    this.loading.value = true
    this._asked += 1
    this.request(this._asked, this.commits.value.length, this.commits.value.at(-1)?.hash ?? null, this.filtered.value)
    return true
  }

  /**
   * Asks for the next page when the last row shown comes near the end of the commits loaded.
   * @param lastShown The index of the last row shown.
   * @returns Whether a page was asked for.
   */
  reached (lastShown: number): boolean {
    return lastShown >= this.commits.value.length - TREE_PREFETCH_ROWS && this.next()
  }

  /**
   * Takes a page sent by the server, when it answers the last page asked for: it follows the commits loaded, or tells
   * the history changed, which is then read again from the top.
   * @param page The page.
   */
  receive (page: GitTreePayload): void {
    if (this._closed || !this.loading.value || page.repository !== this.repository || page.request !== this._asked) {
      return
    }
    this.loading.value = false
    if (page.restart) {
      this.start()
      return
    }
    this.error.value = page.error
    this.commits.value = [...this.commits.value, ...page.commits]
    this.end.value = page.end
  }

  /**
   * Stops taking pages, once the history is no longer shown.
   */
  close (): void {
    this._closed = true
  }
}

import { shallowRef } from 'vue'
import type { GitTreeCommit, GitTreeFilter, GitTreeOrderPayload, GitTreePayload } from '@appsys-sas/devtool-shared'
import { NO_TREE_FILTER } from '@appsys-sas/devtool-shared'
import type { LaneRow } from '@/lib/git-lanes'

/** How close to the end of the commits loaded the list may come before the next page is asked for. */
export const TREE_PREFETCH_ROWS = 50
/** How many commits of the top of a history are kept for the session of the browser tab. */
export const KEPT_COMMITS = 200

/** The graph of the top of a history kept across a reload, with what it was placed from. */
export interface KeptTreeGraph {
  /** Names what it was placed from. */
  key: string
  rows: LaneRow[]
  /** The most lanes its rows use. */
  width: number
  /** The commits not loaded the changes not committed yet were joined to, the order of the whole history holding them. */
  held: string[]
}

/** The order of the whole history of a repository, as its pages list it. */
export interface TreeOrder {
  /** The hash of every commit, in order. */
  hashes: readonly string[]
  /** The place of each commit in {@link TreeOrder.hashes}, by its hash. */
  placeOf: ReadonlyMap<string, number>
  /** Names the references the order was read with, null when unknown. */
  version: string | null
}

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
  /** The order of the whole history, null until it is read for the filter. */
  readonly order = shallowRef<TreeOrder | null>(null)
  private _closed = false
  /** The number of the last page asked for. */
  private _asked = 0
  /**
   * How the first page asked for is taken, the commits shown staying meanwhile: in their place, or only when the
   * references changed; null when the page asked for follows the commits loaded.
   */
  private _top: 'replace' | 'check' | null = null
  /** Names the references every commit loaded was read with, null when the pages were read with different ones. */
  private _version: string | null = null

  /**
   * Names the references every commit loaded was read with.
   * @returns The name, null when the pages were read with different ones.
   */
  get version (): string | null {
    return this._version
  }

  /** Whether a next page asked for was cut short by a first page, then asked for again once that one is read. */
  private _resume = false
  /** Whether a next page was refused while the top of the history was read, asked for once the commits shown stay. */
  private _refused = false
  /** The number of the last request of the order of the whole history. */
  private _orderAsked = 0

  /**
   * @param repository The identifier of the repository.
   * @param request Asks the server for the page following some commits.
   * @param request.request The number of the request, given back with the page.
   * @param request.skip How many commits are loaded.
   * @param request.after The last commit loaded, null before the first page.
   * @param request.filter Which commits are read.
   * @param keptAs The name the top of the history is kept under for the session of the browser tab, so that a reload
   *   shows it at once; none by default.
   * @param requestOrder Asks the server for the order of the whole history read with a filter, the number of the
   *   request given back with it; none by default.
   */
  constructor (
    readonly repository: string,
    private readonly request: (request: number, skip: number, after: string | null, filter: GitTreeFilter) => void,
    private readonly keptAs: string | null = null,
    private readonly requestOrder: ((request: number, filter: GitTreeFilter) => void) | null = null
  ) {
    this.restore()
  }

  /**
   * Shows the top of the history kept for the session, when one was kept under the name of the loader.
   */
  private restore (): void {
    if (this.keptAs === null) {
      return
    }
    try {
      const kept = JSON.parse(globalThis.sessionStorage?.getItem(this.keptAs) ?? 'null') as { filter?: GitTreeFilter, commits?: unknown, end?: unknown, version?: unknown } | null
      if (kept?.filter && Array.isArray(kept.commits) && typeof kept.end === 'boolean') {
        this._version = typeof kept.version === 'string' ? kept.version : null
        this.filtered.value = kept.filter
        this.commits.value = kept.commits as GitTreeCommit[]
        this.end.value = kept.end
      }
    } catch {
      this.commits.value = []
    }
  }

  /**
   * Keeps the top of the history for the session, when the loader has a name to keep it under.
   */
  private keep (): void {
    if (this.keptAs === null) {
      return
    }
    const commits = this.commits.value.slice(0, KEPT_COMMITS)
    try {
      globalThis.sessionStorage?.setItem(this.keptAs, JSON.stringify({ filter: this.filtered.value, commits, end: this.end.value && commits.length === this.commits.value.length, version: this._version }))
    } catch {
      globalThis.sessionStorage?.removeItem(this.keptAs)
    }
  }

  /**
   * Reads the history again from the top, only the commits a filter keeps, the commits shown staying until the first
   * page takes their place.
   * @param filter The filter.
   */
  filter (filter: GitTreeFilter): void {
    this.filtered.value = filter
    this.order.value = null
    this.readTop('replace')
  }

  /**
   * Shows the history again once its list is shown again: the commits loaded for the same filter stay shown while the
   * top of the history is read again, and stay whole when the references they were read with did not change; the
   * history is read from the top for another filter.
   * @param filter The filter.
   */
  show (filter: GitTreeFilter): void {
    this._closed = false
    if (JSON.stringify(filter) !== JSON.stringify(this.filtered.value)) {
      this.filter(filter)
      return
    }
    this.readTop(this.commits.value.length ? 'check' : 'replace')
  }

  /**
   * Reads the history again from the top, the commits shown staying until the first page takes their place.
   */
  start (): void {
    this.readTop('replace')
  }

  /**
   * Asks for the first page of the history, the commits shown staying meanwhile; a first page asked for to take their
   * place still takes it, and a next page it cuts short is asked for again once the first page is read.
   * @param mode Whether the page takes the place of the commits shown, or only when the references changed.
   */
  private readTop (mode: 'replace' | 'check'): void {
    if (this.loading.value && this._top === null) {
      this._resume = true
    }
    this._top = this.loading.value && this._top === 'replace' ? 'replace' : mode
    this.loading.value = true
    this._asked += 1
    this.request(this._asked, 0, null, this.filtered.value)
    this._orderAsked += 1
    this.requestOrder?.(this._orderAsked, this.filtered.value)
  }

  /**
   * Takes the order of the whole history sent by the server, when it answers the last request, read with the filter of
   * the commits shown; an order read with the same references as the one taken leaves it as it is.
   * @param payload The order.
   */
  receiveOrder (payload: GitTreeOrderPayload): void {
    if (this._closed || payload.repository !== this.repository || payload.request !== this._orderAsked || payload.error !== null || JSON.stringify(payload.filter) !== JSON.stringify(this.filtered.value)) {
      return
    }
    if (payload.version !== null && payload.version === this.order.value?.version) {
      return
    }
    this.order.value = { hashes: payload.hashes, placeOf: new Map(payload.hashes.map((hash, place) => [hash, place])), version: payload.version }
  }

  /**
   * Asks for the next page unless one is being read, the history is all loaded or the loader was left; a next page
   * refused while the top of the history is read is asked for once the top read keeps the commits shown.
   * @returns Whether a page was asked for.
   */
  next (): boolean {
    if (this._closed || this.end.value || this.error.value !== null) {
      return false
    }
    if (this.loading.value) {
      this._refused ||= this._top !== null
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
   * the history changed, which is then read again from the top; the top read again keeps the commits shown when they
   * start as it does, else takes their place.
   * @param page The page.
   */
  receive (page: GitTreePayload): void {
    if (this._closed || !this.loading.value || page.repository !== this.repository || page.request !== this._asked) {
      return
    }
    this.loading.value = false
    const top = this._top
    if (top !== null) {
      this._top = null
      const replaced = top === 'replace' || page.error !== null || page.version === null || page.version !== this._version
      if (replaced) {
        this.error.value = page.error
        this.commits.value = page.commits
        this.end.value = page.end
        this._version = page.version
        this.keep()
      }
      const resume = this._resume || (this._refused && !replaced)
      this._resume = false
      this._refused = false
      if (resume) {
        this.next()
      }
      return
    }
    if (page.restart) {
      this.readTop('replace')
      return
    }
    this.error.value = page.error
    this._version = page.skip === 0 || page.version === this._version ? page.version : null
    this.commits.value = [...this.commits.value, ...page.commits]
    this.end.value = page.end
    if (page.skip < KEPT_COMMITS) {
      this.keep()
    }
  }

  /**
   * Stops taking pages, once the history is no longer shown.
   */
  close (): void {
    this._closed = true
    this._resume = false
    this._refused = false
  }
}

import { describe, expect, it } from 'vitest'
import type { GitTreeCommit, GitTreePayload } from '@appsys-sas/devtool-shared'
import { NO_TREE_FILTER } from '@appsys-sas/devtool-shared'
import { GitTreeLoader, TREE_PREFETCH_ROWS } from '@/lib/git-tree'

/**
 * Builds commits of a history.
 * @param from The number of the first.
 * @param count How many.
 * @returns The commits.
 */
function commits (from: number, count: number): GitTreeCommit[] {
  return Array.from({ length: count }, (_, index) => ({ hash: `c${from + index}`, parents: [], subject: '', author: '', email: '', date: 0, refs: [] }))
}

/** The number of the last page a loader asked for. */
let lastRequest = 0

/**
 * Builds a page of history, answering the last page asked for unless told otherwise.
 * @param skip How many commits come before it.
 * @param count How many commits it holds.
 * @param page What else it says.
 * @returns The page.
 */
function page (skip: number, count: number, page: Partial<GitTreePayload> = {}): GitTreePayload {
  return { repository: 'acme', request: lastRequest, filter: NO_TREE_FILTER, skip, commits: commits(skip, count), restart: false, end: false, error: null, ...page }
}

/**
 * Creates a loader keeping the pages it asks for.
 * @returns The loader and the pages asked for.
 */
function createLoader (): { loader: GitTreeLoader, asked: [number, string | null][] } {
  const asked: [number, string | null][] = []
  const loader = new GitTreeLoader('acme', (request, skip, after) => {
    lastRequest = request
    asked.push([skip, after])
  })
  return { loader, asked }
}

describe('GitTreeLoader', () => {
  it('reads the history again from the top once filtered, a page read with another filter ignored', () => {
    const { loader, asked } = createLoader()
    loader.start()
    const mine = { ...NO_TREE_FILTER, authors: ['ada@example.dev'] }
    loader.filter(mine)
    loader.receive(page(0, 200, { request: lastRequest - 1 }))
    expect(loader.commits.value).toEqual([])
    loader.receive(page(0, 3, { filter: mine, end: true }))
    expect(loader.commits.value.map(commit => commit.hash)).toEqual(['c0', 'c1', 'c2'])
    expect(asked).toEqual([[0, null], [0, null]])
  })

  it('asks for one page at a time, the next following the last commit loaded', () => {
    const { loader, asked } = createLoader()
    loader.start()
    expect(asked).toEqual([[0, null]])
    expect(loader.next()).toBe(false)
    expect(loader.reached(0)).toBe(false)
    loader.receive(page(0, 200))
    expect(loader.commits.value).toHaveLength(200)
    expect(loader.next()).toBe(true)
    expect(asked).toEqual([[0, null], [200, 'c199']])
  })

  it('asks for the next page only once the rows shown come near the end of what is loaded', () => {
    const { loader, asked } = createLoader()
    loader.start()
    loader.receive(page(0, 200))
    expect(loader.reached(200 - TREE_PREFETCH_ROWS - 1)).toBe(false)
    expect(loader.reached(200 - TREE_PREFETCH_ROWS)).toBe(true)
    expect(loader.reached(199)).toBe(false)
    expect(asked).toHaveLength(2)
  })

  it('stops at the end of the history and ignores pages it did not ask for or of another repository', () => {
    const { loader, asked } = createLoader()
    loader.start()
    loader.receive(page(0, 10, { repository: 'other' }))
    loader.receive(page(0, 10, { request: lastRequest + 1 }))
    expect(loader.commits.value).toEqual([])
    loader.receive(page(0, 10, { end: true }))
    expect(loader.end.value).toBe(true)
    loader.receive(page(10, 10))
    expect(loader.commits.value).toHaveLength(10)
    expect(loader.reached(9)).toBe(false)
    expect(asked).toHaveLength(1)
  })

  it('takes only the first page asked last when the history is read again before the first page came', () => {
    const { loader } = createLoader()
    loader.start()
    const first = lastRequest
    loader.start()
    loader.receive(page(0, 3, { request: first }))
    expect(loader.commits.value).toEqual([])
    loader.receive(page(0, 2))
    expect(loader.commits.value.map(commit => commit.hash)).toEqual(['c0', 'c1'])
  })

  it('reads the history again from the top when it changed, and nothing once left', () => {
    const { loader, asked } = createLoader()
    loader.start()
    loader.receive(page(0, 200))
    loader.next()
    loader.receive(page(200, 0, { restart: true }))
    expect(loader.commits.value).toEqual([])
    expect(asked.at(-1)).toEqual([0, null])
    loader.close()
    loader.receive(page(0, 200))
    expect(loader.commits.value).toEqual([])
    expect(loader.next()).toBe(false)
  })
})

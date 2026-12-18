import { describe, expect, it } from 'vitest'
import type { GitTreeCommit, GitTreeOrderPayload, GitTreePayload } from '@appsys-sas/devtool-shared'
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
  return { repository: 'acme', request: lastRequest, filter: NO_TREE_FILTER, skip, commits: commits(skip, count), restart: false, end: false, version: 'refs-1', error: null, ...page }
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
  it('takes the order of the whole history answering its last request only, an order read with the same references left as it is', () => {
    const orders: number[] = []
    const loader = new GitTreeLoader('acme', () => undefined, null, request => orders.push(request))
    const order = (request: number, hashes: string[], version: string | null): GitTreeOrderPayload => ({ repository: 'acme', request, filter: NO_TREE_FILTER, hashes, version, error: null })
    loader.start()
    loader.start()
    expect(orders).toEqual([1, 2])

    loader.receiveOrder(order(2, ['b', 'a'], 'refs-2'))
    loader.receiveOrder(order(1, ['a'], 'refs-1'))
    expect(loader.order.value).toMatchObject({ hashes: ['b', 'a'], version: 'refs-2' })
    expect([...loader.order.value?.placeOf ?? []]).toEqual([['b', 0], ['a', 1]])

    const taken = loader.order.value
    loader.start()
    loader.receiveOrder(order(3, ['b', 'a'], 'refs-2'))
    expect(loader.order.value).toBe(taken)
    loader.start()
    loader.receiveOrder(order(4, ['c', 'b', 'a'], 'refs-3'))
    expect(loader.order.value).toMatchObject({ hashes: ['c', 'b', 'a'], version: 'refs-3' })
  })

  it('asks for a next page refused while the top is read again once the commits shown stay, never when they are replaced', () => {
    const { loader, asked } = createLoader()
    loader.start()
    loader.receive(page(0, 200))
    loader.show(NO_TREE_FILTER)
    expect(loader.next()).toBe(false)
    loader.receive(page(0, 200))
    expect(asked).toEqual([[0, null], [0, null], [200, 'c199']])

    loader.receive(page(200, 200))
    loader.show(NO_TREE_FILTER)
    expect(loader.next()).toBe(false)
    loader.receive(page(0, 200, { version: 'refs-2' }))
    expect(asked).toEqual([[0, null], [0, null], [200, 'c199'], [0, null]])
    expect(loader.commits.value).toHaveLength(200)
  })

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

  it('reads the history again from the top when it changed, the commits shown staying until the new top takes their place, and nothing once left', () => {
    const { loader, asked } = createLoader()
    loader.start()
    loader.receive(page(0, 200))
    loader.next()
    loader.receive(page(200, 0, { restart: true }))
    expect(loader.commits.value).toHaveLength(200)
    expect(asked.at(-1)).toEqual([0, null])
    loader.receive(page(0, 50))
    expect(loader.commits.value).toHaveLength(50)

    loader.filter({ ...NO_TREE_FILTER, text: 'fix' })
    expect(loader.commits.value).toHaveLength(50)
    loader.close()
    loader.receive(page(0, 3))
    expect(loader.commits.value).toHaveLength(50)
    expect(loader.next()).toBe(false)
  })

  it('takes the first page of a filter in place of the commits shown though shown again meanwhile, and asks again for a next page a check cut short', () => {
    const { loader, asked } = createLoader()
    loader.start()
    loader.receive(page(0, 200))
    const mine = { ...NO_TREE_FILTER, text: 'fix' }
    loader.filter(mine)
    loader.show(mine)
    loader.receive(page(0, 2, { filter: mine, end: true }))
    expect(loader.commits.value.map(commit => commit.hash)).toEqual(['c0', 'c1'])

    loader.start()
    loader.receive(page(0, 200, { filter: mine }))
    loader.next()
    expect(asked.at(-1)).toEqual([200, 'c199'])
    loader.show(mine)
    expect(asked.at(-1)).toEqual([0, null])
    loader.receive(page(0, 200, { filter: mine }))
    expect(asked.at(-1)).toEqual([200, 'c199'])
  })

  it('shows the commits loaded at once once shown again, reading the top again and taking it only when the references changed', () => {
    const { loader, asked } = createLoader()
    loader.show(NO_TREE_FILTER)
    loader.receive(page(0, 200))
    loader.next()
    loader.receive(page(200, 100, { end: true }))
    loader.close()

    loader.show(NO_TREE_FILTER)
    expect(asked.at(-1)).toEqual([0, null])
    expect(loader.commits.value).toHaveLength(300)
    loader.receive(page(0, 200))
    expect(loader.commits.value).toHaveLength(300)
    expect(loader.end.value).toBe(true)

    loader.show(NO_TREE_FILTER)
    const changed = page(0, 200, { version: 'refs-2' })
    changed.commits[0] = { ...changed.commits[0], subject: 'amended' }
    loader.receive(changed)
    expect(loader.commits.value).toHaveLength(200)
    expect(loader.commits.value[0].subject).toBe('amended')
    expect(loader.end.value).toBe(false)

    loader.next()
    loader.receive(page(200, 100, { version: 'refs-3' }))
    loader.show(NO_TREE_FILTER)
    loader.receive(page(0, 200, { version: 'refs-3' }))
    expect(loader.commits.value).toHaveLength(200)

    loader.show({ ...NO_TREE_FILTER, text: 'fix' })
    expect(loader.commits.value).toHaveLength(200)
    expect(asked.at(-1)).toEqual([0, null])
    loader.receive(page(0, 2, { end: true }))
    expect(loader.commits.value).toHaveLength(2)
  })
})

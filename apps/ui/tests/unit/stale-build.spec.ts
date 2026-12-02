import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type RouteComponent, type Router, type RouteRecordRaw } from 'vue-router'
import { reloadOnStaleBuild } from '@/lib/stale-build'

const ORIGIN = 'http://localhost'
const PAGE: RouteComponent = { render: () => null }

interface Tab {
  router: Router
  reload: ReturnType<typeof vi.fn>
  assign: ReturnType<typeof vi.fn>
  failToLoad: () => void
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

/**
 * Creates a promise settled from outside.
 * @returns The promise and the function resolving it.
 */
function deferred<T> (): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(settle => {
    resolve = settle
  })
  return { promise, resolve }
}

/**
 * Lets pending promise callbacks and timers of the current turn run.
 * @returns A promise resolved once they ran.
 */
function flush (): Promise<void> {
  return new Promise<void>(resolve => {
    setTimeout(resolve, 0)
  })
}

/**
 * Creates a storage kept in memory, like the session storage of a tab.
 * @returns The storage.
 */
function memoryStorage (): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    }
  }
}

/**
 * Opens a document of the interface in a tab: a window at the root page, its router and the reload handling.
 * @param storage The session storage of the tab, shared by its documents.
 * @param build Identifies the version of the interface the document runs.
 * @param routes The pages of the router, the root page included.
 * @returns The router of the document, the reload functions of its location and a way to fail a file load.
 */
function openTab (storage: Pick<Storage, 'getItem' | 'setItem'>, build: string, routes: RouteRecordRaw[] = []): Tab {
  const events = new EventTarget()
  const reload = vi.fn()
  const assign = vi.fn()
  const location = { href: `${ORIGIN}/`, pathname: '/', search: '', reload, assign }
  vi.stubGlobal('window', Object.assign(events, { location, sessionStorage: storage }))

  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: PAGE }, ...routes] })
  reloadOnStaleBuild(router, build)
  return {
    router,
    reload,
    assign,
    failToLoad: () => {
      events.dispatchEvent(new Event('vite:preloadError'))
    }
  }
}

/**
 * Creates the loader of a page whose file fails to load, raising the event of the build as it fails.
 * @param tab The tab loading the page.
 * @param after Resolved when the load fails, at once when absent.
 * @returns The loader.
 */
function failingLoader (tab: () => Tab, after: Promise<void> = Promise.resolve()): () => Promise<RouteComponent> {
  return async () => {
    await after
    tab().failToLoad()
    throw new TypeError('Failed to fetch dynamically imported module')
  }
}

describe('reloadOnStaleBuild', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reloads at the destination of a navigation whose page fails to load', async () => {
    const tab: Tab = openTab(memoryStorage(), 'build-a', [{ path: '/target', component: failingLoader(() => tab) }])
    await tab.router.push('/')

    await tab.router.push('/target?tab=logs').catch(() => undefined)

    expect(tab.assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/target?tab=logs`)
    expect(tab.reload).not.toHaveBeenCalled()
  })

  it('reloads the current page when a file fails to load outside a navigation', async () => {
    const tab = openTab(memoryStorage(), 'build-a')
    await tab.router.push('/')

    tab.failToLoad()

    expect(tab.reload).toHaveBeenCalledOnce()
    expect(tab.assign).not.toHaveBeenCalled()
  })

  it('keeps the destination of a newer navigation when an older one to the same page ends', async () => {
    const older = deferred<RouteComponent>()
    const newerFails = deferred<void>()
    let loads = 0
    const fail = failingLoader(() => tab, newerFails.promise)
    const tab: Tab = openTab(memoryStorage(), 'build-a', [{
      path: '/target',
      component: () => {
        loads += 1
        return loads === 1 ? older.promise : fail()
      }
    }])
    await tab.router.push('/')

    const olderNavigation = tab.router.push('/target').catch(() => undefined)
    await flush()
    const newerNavigation = tab.router.push('/target').catch(() => undefined)
    await flush()
    older.resolve(PAGE)
    await olderNavigation
    newerFails.resolve()
    await newerNavigation

    expect(loads).toBe(2)
    expect(tab.assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/target`)
    expect(tab.reload).not.toHaveBeenCalled()
  })

  it('reloads the current page when a navigation back to it cancelled the one that fails', async () => {
    const fails = deferred<void>()
    const tab: Tab = openTab(memoryStorage(), 'build-a', [{ path: '/target', component: failingLoader(() => tab, fails.promise) }])
    await tab.router.push('/')

    const navigation = tab.router.push('/target').catch(() => undefined)
    await flush()
    await tab.router.push('/')
    fails.resolve()
    await navigation

    expect(tab.reload).toHaveBeenCalledOnce()
    expect(tab.assign).not.toHaveBeenCalled()
  })

  it('reloads a tab once per version of the interface, however long apart the failures are', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const storage = memoryStorage()
    const first = openTab(storage, 'build-a')
    first.failToLoad()
    expect(first.reload).toHaveBeenCalledOnce()

    vi.setSystemTime(Date.now() + 3_600_000)
    const sameVersion = openTab(storage, 'build-a')
    sameVersion.failToLoad()
    expect(sameVersion.reload).not.toHaveBeenCalled()

    const nextVersion = openTab(storage, 'build-b')
    nextVersion.failToLoad()
    expect(nextVersion.reload).toHaveBeenCalledOnce()
  })

  it('never reloads a tab whose session storage is unavailable', () => {
    const tab = openTab({
      getItem: () => {
        throw new DOMException('Access denied', 'SecurityError')
      },
      setItem: () => undefined
    }, 'build-a')

    tab.failToLoad()

    expect(tab.reload).not.toHaveBeenCalled()
    expect(tab.assign).not.toHaveBeenCalled()
  })
})

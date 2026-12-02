import { isNavigationFailure, NavigationFailureType, type Router } from 'vue-router'

const RELOAD_KEY = 'devtool:stale-build-reload'
const RELOAD_INTERVAL = 10_000

/**
 * Reloads the interface when one of its files fails to load, as happens to a page opened before the
 * devtool was updated: the new page loads the files of the running version. A navigation in progress is
 * reloaded at its destination, unless a navigation to the current page cancelled it. A tab reloads at
 * most once per interval, so a file missing from the running version cannot reload it in a loop.
 * @param router The router of the interface.
 */
export function reloadOnStaleBuild (router: Router): void {
  let destination: string | null = null
  router.beforeEach(to => {
    destination = to.fullPath
  })
  router.afterEach((to, _from, failure) => {
    if (destination === to.fullPath || isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      destination = null
    }
  })
  router.onError((error, to) => {
    if (destination === to.fullPath) {
      destination = null
    }
    console.error(error)
  })

  window.addEventListener('vite:preloadError', () => {
    if (!claimReload()) {
      return
    }
    const target = new URL(destination === null ? window.location.href : router.resolve(destination).href, window.location.href)
    if (target.pathname === window.location.pathname && target.search === window.location.search) {
      window.location.reload()
    } else {
      window.location.assign(target.href)
    }
  })
}

/**
 * Records a reload of the tab unless one happened within the interval.
 * @returns True when the tab may reload, false when it reloaded recently or cannot record it.
 */
function claimReload (): boolean {
  try {
    const now = Date.now()
    if (Math.abs(now - Number(window.sessionStorage.getItem(RELOAD_KEY))) < RELOAD_INTERVAL) {
      return false
    }
    window.sessionStorage.setItem(RELOAD_KEY, String(now))
    return true
  } catch {
    return false
  }
}

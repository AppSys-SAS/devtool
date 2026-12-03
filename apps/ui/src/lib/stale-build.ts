import { isNavigationFailure, NavigationFailureType, type RouteLocationNormalized, type Router } from 'vue-router'

const RELOADED_BUILD_KEY = 'devtool:stale-build-reload'

/**
 * Reloads the interface when one of its files fails to load, as happens to a page opened before the
 * devtool was updated: the new page loads the files of the running version. A navigation in progress is
 * reloaded at its destination, unless a navigation to the current page cancelled it. A tab reloads once
 * per version of the interface, so a file missing from the running version cannot reload it in a loop.
 * @param router The router of the interface.
 * @param build Identifies the version of the interface, such as the URL of its entry module.
 */
export function reloadOnStaleBuild (router: Router, build: string): void {
  let pending: RouteLocationNormalized | null = null
  router.beforeEach(to => {
    pending = to
  })
  router.afterEach((to, _from, failure) => {
    if (pending === to || isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      pending = null
    }
  })
  router.onError((error, to) => {
    if (pending === to) {
      pending = null
    }
    console.error(error)
  })

  window.addEventListener('vite:preloadError', () => {
    if (!claimReload(build)) {
      return
    }
    const target = new URL(pending === null ? window.location.href : router.resolve(pending.fullPath).href, window.location.href)
    if (target.pathname === window.location.pathname && target.search === window.location.search) {
      window.location.reload()
    } else {
      window.location.assign(target.href)
    }
  })
}

/**
 * Records a reload of the tab unless the same version of the interface already reloaded it.
 * @param build Identifies the version of the interface.
 * @returns True when the tab may reload, false when this version reloaded it or the record is unavailable.
 */
function claimReload (build: string): boolean {
  try {
    if (window.sessionStorage.getItem(RELOADED_BUILD_KEY) === build) {
      return false
    }
    window.sessionStorage.setItem(RELOADED_BUILD_KEY, build)
    return true
  } catch {
    return false
  }
}

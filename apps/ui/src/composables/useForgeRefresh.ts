import { computed, type ComputedRef, type MaybeRefOrGetter, shallowRef, toValue, watch, watchEffect, type WritableComputedRef } from 'vue'
import { useDocumentVisibility, useLocalStorage } from '@vueuse/core'
import type { ForgeKind } from '@appsys-sas/devtool-shared'
import { DEFAULT_LIST_REFRESH, LIST_REFRESHES } from '@/lib/forge-refresh'
import wsStore from '@/stores/ws'

/** How often what is shown is read again, as offered. */
type RefreshEntry = (typeof LIST_REFRESHES)[number]

/** The last read asked from the refresh button, by integration and in order, so that what it shows reads again. */
const refreshAsked = shallowRef<{ key: string, count: number }>({ key: '', count: 0 })

/**
 * Asks what an integration shows to read again now.
 * @param key The integration.
 */
export function askRefresh (key: string): void {
  refreshAsked.value = { key, count: refreshAsked.value.count + 1 }
}

/**
 * Gives how often what is shown of a kind of items is read again, as the person chose it for every repository.
 * @param kind The kind of items.
 * @returns The value chosen, which can be changed, and its entry, the default when what is kept is no longer offered.
 */
export function useRefreshChoice (kind: MaybeRefOrGetter<ForgeKind>): { choice: WritableComputedRef<string>, refresh: ComputedRef<RefreshEntry> } {
  const kept = {
    pullRequests: useLocalStorage('devtool-forge-refresh-pullRequests', DEFAULT_LIST_REFRESH),
    issues: useLocalStorage('devtool-forge-refresh-issues', DEFAULT_LIST_REFRESH)
  }
  const refresh = computed(() => LIST_REFRESHES.find(entry => entry.value === kept[toValue(kind)].value) ?? LIST_REFRESHES.find(entry => entry.value === DEFAULT_LIST_REFRESH) ?? LIST_REFRESHES[0])
  const choice = computed({
    get: () => refresh.value.value,
    set: value => {
      if (LIST_REFRESHES.some(entry => entry.value === value)) {
        kept[toValue(kind)].value = value
      }
    }
  })
  return { choice, refresh }
}

/**
 * Reads what an integration shows again as often as the person chose for its kind of items, while the browser shows
 * the page and the devtool is reached, and at once when the refresh button asks it.
 * @param key The integration.
 * @param kind The kind of items shown.
 * @param read Reads what is shown again.
 */
export function useForgeAutoRefresh (key: MaybeRefOrGetter<string>, kind: MaybeRefOrGetter<ForgeKind>, read: () => void): void {
  const { refresh } = useRefreshChoice(kind)
  const visibility = useDocumentVisibility()
  watchEffect(onCleanup => {
    const seconds = refresh.value.seconds
    if (!seconds) {
      return
    }
    const timer = setInterval(() => {
      if (visibility.value === 'visible' && wsStore.ready.value) {
        read()
      }
    }, seconds * 1000)
    onCleanup(() => clearInterval(timer))
  })
  watch(refreshAsked, asked => {
    if (asked.key === toValue(key) && wsStore.ready.value) {
      read()
    }
  })
}

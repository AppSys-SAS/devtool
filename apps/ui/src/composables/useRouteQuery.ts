import { computed, type WritableComputedRef } from 'vue'
import { type LocationQuery, useRoute, useRouter } from 'vue-router'

/** The query the last changes asked for, until the router applies it, so that changes made together all apply. */
let pending: LocationQuery | null = null
/** Whether one of the changes of {@link pending} asked for a new entry in the history. */
let pushing = false

/**
 * Keeps a value in a parameter of the query of the address, so that reloading the page or sharing its address shows
 * the same thing.
 * @param name The parameter.
 * @param history How a change goes into the history: replacing the current entry, or as a new entry the person goes
 * back from; changes made together go in as one, a new entry when any of them asked for one.
 * @returns The value, null when the parameter is absent; setting null removes it.
 */
export function useRouteQuery (name: string, history: 'replace' | 'push' = 'replace'): WritableComputedRef<string | null> {
  const route = useRoute()
  const router = useRouter()
  return computed({
    get: () => {
      const value = route.query[name]
      return typeof value === 'string' ? value : null
    },
    set: value => {
      const next: LocationQuery = { ...(pending ?? route.query) }
      if (value === null) {
        delete next[name]
      } else {
        next[name] = value
      }
      pending = next
      pushing ||= history === 'push'
      void (pushing ? router.push({ query: next }) : router.replace({ query: next })).finally(() => {
        if (pending === next) {
          pending = null
          pushing = false
        }
      })
    }
  })
}

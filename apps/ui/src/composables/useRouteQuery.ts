import { computed, type WritableComputedRef } from 'vue'
import { type LocationQuery, useRoute, useRouter } from 'vue-router'

/** The query the last changes asked for, until the router applies it, so that changes made together all apply. */
let pending: LocationQuery | null = null

/**
 * Keeps a value in a parameter of the query of the address, so that reloading the page or sharing its address shows
 * the same thing; the address is replaced, not pushed, when the value changes.
 * @param name The parameter.
 * @returns The value, null when the parameter is absent; setting null removes it.
 */
export function useRouteQuery (name: string): WritableComputedRef<string | null> {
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
      void router.replace({ query: next }).finally(() => {
        if (pending === next) {
          pending = null
        }
      })
    }
  })
}

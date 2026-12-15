import { onScopeDispose, reactive } from 'vue'

/** The pointer events of a row its buttons follow, to bind with `v-on`. */
export interface HoverLingerListeners {
  mouseenter: () => void
  mouseleave: () => void
}

/** Which rows of a component show their buttons for the pointer. */
export interface HoverLinger {
  /** Whether a row shows its buttons for the pointer. */
  shown: (key: string) => boolean
  /** The listeners of a row. */
  on: (key: string) => HoverLingerListeners
  /** Drops what is kept for a row, for a row removed while hovered, which tells no `mouseleave`. */
  forget: (key: string) => void
}

/**
 * Tracks the rows of a component showing their buttons for the pointer: at once while a row is hovered, and for a
 * moment after the pointer leaves, so moving across rows does not make the buttons flicker.
 * @param delay How long, in milliseconds, a row keeps showing its buttons once the pointer left it.
 * @returns The state of the rows and their listeners.
 */
export function useHoverLinger (delay = 300): HoverLinger {
  const hovered = reactive(new Set<string>())
  const lingering = reactive(new Set<string>())
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  /**
   * Stops a row from hiding its buttons later.
   * @param key The row.
   */
  function hold (key: string): void {
    clearTimeout(timers.get(key))
    timers.delete(key)
    lingering.delete(key)
  }

  onScopeDispose(() => {
    timers.forEach(timer => clearTimeout(timer))
    timers.clear()
  })

  return {
    shown: key => hovered.has(key) || lingering.has(key),
    on: key => ({
      mouseenter: () => {
        hold(key)
        hovered.add(key)
      },
      mouseleave: () => {
        hovered.delete(key)
        hold(key)
        lingering.add(key)
        timers.set(key, setTimeout(() => {
          timers.delete(key)
          lingering.delete(key)
        }, delay))
      }
    }),
    forget: key => {
      hovered.delete(key)
      hold(key)
    }
  }
}

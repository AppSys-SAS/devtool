import { onScopeDispose, reactive } from 'vue'

/** The events of a row its buttons follow, to bind with `v-on`. */
export interface HoverLingerListeners {
  mouseenter: () => void
  mouseleave: () => void
  focusin: () => void
  focusout: () => void
}

/** Which rows of a component show their buttons. */
export interface HoverLinger {
  /** Whether a row shows its buttons. */
  shown: (key: string) => boolean
  /** The listeners of a row. */
  on: (key: string) => HoverLingerListeners
}

/**
 * Tracks the rows of a component showing their buttons: at once while a row is hovered or holds the focus, and for a
 * moment after both end, so moving across rows does not make the buttons flicker.
 * @param delay How long, in milliseconds, a row keeps showing its buttons once neither hovered nor focused.
 * @returns The state of the rows and their listeners.
 */
export function useHoverLinger (delay = 300): HoverLinger {
  const hovered = reactive(new Set<string>())
  const focused = reactive(new Set<string>())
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

  /**
   * Hides the buttons of a row after the delay, unless it is still hovered or focused.
   * @param key The row.
   */
  function release (key: string): void {
    if (hovered.has(key) || focused.has(key)) {
      return
    }
    hold(key)
    lingering.add(key)
    timers.set(key, setTimeout(() => {
      timers.delete(key)
      lingering.delete(key)
    }, delay))
  }

  onScopeDispose(() => {
    timers.forEach(timer => clearTimeout(timer))
    timers.clear()
  })

  return {
    shown: key => hovered.has(key) || focused.has(key) || lingering.has(key),
    on: key => ({
      mouseenter: () => {
        hold(key)
        hovered.add(key)
      },
      mouseleave: () => {
        hovered.delete(key)
        release(key)
      },
      focusin: () => {
        hold(key)
        focused.add(key)
      },
      focusout: () => {
        focused.delete(key)
        release(key)
      }
    })
  }
}

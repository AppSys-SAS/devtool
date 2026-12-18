import { watch } from 'vue'
import { useEventListener, useMutationObserver, useThrottleFn } from '@vueuse/core'
import { useKeptState } from '@/composables/useKeptState'

/**
 * Keeps where a scrolled element is scrolled to for the session of the browser tab, and scrolls it back there once its
 * content is tall enough, after a reload or when what it shows comes back; scrolling by hand first leaves it there.
 * @param element The scrolled element, null while it is not shown.
 * @param key The name the position is kept under, following what the element shows.
 */
export function useKeptScroll (element: () => HTMLElement | null | undefined, key: () => string): void {
  const kept = useKeptState(() => `scroll:${key()}`, () => 0, (value): value is number => typeof value === 'number' && value >= 0)
  let restoring = true

  /**
   * Scrolls the element back to the position kept, once its content lets it get there.
   */
  const restore = (): void => {
    const target = element()
    if (!target || !restoring) {
      return
    }
    if (kept.value === 0 || target.scrollHeight - target.clientHeight >= kept.value) {
      target.scrollTop = kept.value
      restoring = false
    }
  }

  const save = useThrottleFn(() => {
    const target = element()
    if (target && !restoring) {
      kept.value = Math.round(target.scrollTop)
    }
  }, 200, true)

  watch([element, key], () => {
    restoring = true
    restore()
  }, { immediate: true, flush: 'post' })
  useMutationObserver(element, restore, { childList: true, subtree: true })
  useEventListener(element, 'scroll', () => void save(), { passive: true })
  useEventListener(element, 'wheel', () => {
    restoring = false
  }, { passive: true })
  useEventListener(element, 'keydown', () => {
    restoring = false
  }, { passive: true })
  useEventListener(element, 'pointerdown', () => {
    restoring = false
  }, { passive: true })
}

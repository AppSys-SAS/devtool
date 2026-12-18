import { onActivated, onDeactivated, watch } from 'vue'
import { useEventListener, useMutationObserver, useThrottleFn } from '@vueuse/core'
import { useKeptState } from '@/composables/useKeptState'

/**
 * Keeps where a scrolled element is scrolled to for the session of the browser tab, and scrolls it back there once its
 * content is tall enough, after a reload, when what it shows comes back or when its component kept alive is shown
 * again; scrolling by hand first leaves it there. Nothing is kept while the component kept alive is hidden, the
 * browser scrolling its element back to the top as it leaves the page.
 * @param element The scrolled element, null while it is not shown.
 * @param key The name the position is kept under, following what the element shows.
 */
export function useKeptScroll (element: () => HTMLElement | null | undefined, key: () => string): void {
  const kept = useKeptState(() => `scroll:${key()}`, () => 0, (value): value is number => typeof value === 'number' && value >= 0)
  let restoring = true
  /** Where the element was scrolled to last, by hand or once restored. */
  let position: number | null = null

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
      position = kept.value
      restoring = false
    }
  }

  const save = useThrottleFn(() => {
    if (position !== null && !restoring) {
      kept.value = position
    }
  }, 200, true)

  watch([element, key], () => {
    restoring = true
    position = null
    restore()
  }, { immediate: true, flush: 'post' })
  onDeactivated(() => {
    if (position !== null && !restoring) {
      kept.value = position
    }
    restoring = true
  })
  onActivated(restore)
  useMutationObserver(element, restore, { childList: true, subtree: true })
  useEventListener(element, 'scroll', () => {
    const target = element()
    if (target && !restoring) {
      position = Math.round(target.scrollTop)
      void save()
    }
  }, { passive: true })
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

import type { UseVirtualListReturn } from '@vueuse/core'
import { useVirtualList } from '@vueuse/core'
import { type MaybeRef, unref, watch } from 'vue'

/**
 * Renders only the rows of a list in view, as `useVirtualList` does, the view kept on rows once the list changed: a
 * list grown shorter while scrolled past its new end is scrolled back to its last rows instead of showing nothing.
 * @param source The rows.
 * @param options The height of a row, in pixels, and how many rows are rendered beyond the view on each side.
 * @param options.itemHeight The height of a row, in pixels.
 * @param options.overscan How many rows are rendered beyond the view on each side, 10 by default.
 * @returns What `useVirtualList` gives.
 */
export function useVirtualRows<T> (source: MaybeRef<readonly T[]>, options: { itemHeight: number, overscan?: number }): UseVirtualListReturn<T> {
  const rows = useVirtualList(source, { ...options, overscan: options.overscan ?? 10 })
  watch(() => unref(source).length, length => {
    const element = rows.containerProps.ref.value
    if (!element?.clientHeight) {
      return
    }
    const style = getComputedStyle(element)
    const height = element.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)
    const last = Math.max(length - Math.floor(height / options.itemHeight), 0)
    if (element.scrollTop > last * options.itemHeight) {
      rows.scrollTo(last)
    } else {
      rows.containerProps.onScroll()
    }
  }, { flush: 'post' })
  return rows
}

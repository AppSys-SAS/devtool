import { type MaybeRefOrGetter, type Ref, toValue } from 'vue'

/** How a list lets the up and down arrows move its choice. */
export interface ArrowKeysOptions<T> {
  /** The scrolling element of the list, which keeps the focus while its rows are drawn again. */
  container: Ref<HTMLElement | null>
  /** The height of each row, in pixels. */
  rowHeight: number
  /** Tells whether a row is the one chosen. */
  chosen: (row: T) => boolean
  /** Tells whether a row can be chosen, the others skipped. */
  choosable: (row: T) => boolean
  /** Chooses a row. */
  choose: (row: T) => void
}

/**
 * Moves the choice of a list to the next or the previous row that can be chosen with the down and up arrows, scrolling
 * it into view.
 * @param rows The rows, in order.
 * @param options How the list chooses its rows.
 * @returns What the list does with a key pressed while it holds the focus.
 */
export function useArrowKeys<T> (rows: MaybeRefOrGetter<readonly T[]>, options: ArrowKeysOptions<T>): (event: KeyboardEvent) => void {
  return event => {
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return
    }
    const list = toValue(rows)
    const step = event.key === 'ArrowDown' ? 1 : -1
    const from = list.findIndex(options.chosen)
    for (let index = from === -1 && step === -1 ? list.length - 1 : from + step; index >= 0 && index < list.length; index += step) {
      if (!options.choosable(list[index])) {
        continue
      }
      event.preventDefault()
      options.choose(list[index])
      const container = options.container.value
      if (container) {
        const top = index * options.rowHeight
        if (top < container.scrollTop) {
          container.scrollTop = top
        } else if (top + options.rowHeight > container.scrollTop + container.clientHeight) {
          container.scrollTop = top + options.rowHeight - container.clientHeight
        }
        container.focus({ preventScroll: true })
      }
      return
    }
  }
}

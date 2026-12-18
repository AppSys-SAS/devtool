import { type MaybeRefOrGetter, type Ref, toValue } from 'vue'

/** The attribute marking each row of a list that draws all its rows, in the order of its rows. */
const ARROW_ROW = 'data-arrow-row'

/** The elements whose own keys the arrows are: fields being written in, and what opens a menu. */
const KEYS_KEPT = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [aria-haspopup], [role="combobox"]'

/** How a list lets the up and down arrows move its choice. */
export interface ArrowKeysOptions<T> {
  /** The element of the list holding the focus, scrolled with its rows unless they scroll in an element around it. */
  container: Ref<HTMLElement | null>
  /**
   * The height of each row, in pixels, for a list that draws only the rows in view; none for a list that draws every
   * row, each marked with {@link ARROW_ROW} in the order of the rows.
   */
  rowHeight?: number
  /** How many rows come before those the container draws, shown above it; none by default. */
  rowsBefore?: number
  /** Tells whether a row is the one chosen. */
  chosen: (row: T) => boolean
  /** Tells whether a row can be chosen, the others skipped. */
  choosable: (row: T) => boolean
  /** Chooses a row. */
  choose: (row: T) => void
}

/**
 * Scrolls a list as little as needed for one of its rows to be seen whole, to its top for a row shown above it.
 * @param container The element of the list.
 * @param index The index of the row among those the container draws, negative for a row shown above it.
 * @param rowHeight The height of each row, for a list that draws only the rows in view; none when every row is drawn.
 */
function scrollToRow (container: HTMLElement, index: number, rowHeight: number | undefined): void {
  if (index < 0) {
    container.scrollTop = 0
    return
  }
  if (rowHeight === undefined) {
    container.querySelectorAll(`[${ARROW_ROW}]`)[index]?.scrollIntoView({ block: 'nearest' })
    return
  }
  const top = (Number.parseFloat(getComputedStyle(container).paddingTop) || 0) + index * rowHeight
  const bottom = top + rowHeight
  if (top < container.scrollTop) {
    container.scrollTop = index === 0 ? 0 : top
  } else if (bottom > container.scrollTop + container.clientHeight) {
    container.scrollTop = bottom - container.clientHeight
  }
}

/**
 * Moves the choice of a list to the next or the previous row that can be chosen with the down and up arrows, scrolling
 * it into view, the first row that can be chosen being taken when none is; the arrows pressed in a field or on what
 * opens a menu, or already taken, are left alone.
 * @param rows The rows, in order.
 * @param options How the list chooses its rows.
 * @returns What the list does with a key pressed while it holds the focus.
 */
export function useArrowKeys<T> (rows: MaybeRefOrGetter<readonly T[]>, options: ArrowKeysOptions<T>): (event: KeyboardEvent) => void {
  return event => {
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) {
      return
    }
    if (event.target instanceof Element && event.target.closest(KEYS_KEPT)) {
      return
    }
    if (moveChoice(rows, options, event.key === 'ArrowDown' ? 1 : -1)) {
      event.preventDefault()
    }
  }
}

/**
 * Moves the choice of a list to the next or the previous row that can be chosen, scrolling it into view and giving the
 * list the focus, the first row that can be chosen being taken when none is.
 * @param rows The rows, in order.
 * @param options How the list chooses its rows.
 * @param step 1 for the next row, -1 for the previous one.
 * @returns Whether a row was chosen.
 */
export function moveChoice<T> (rows: MaybeRefOrGetter<readonly T[]>, options: ArrowKeysOptions<T>, step: 1 | -1): boolean {
  const list = toValue(rows)
  const from = list.findIndex(options.chosen)
  const direction = from === -1 ? 1 : step
  for (let index = from === -1 ? 0 : from + direction; index >= 0 && index < list.length; index += direction) {
    if (!options.choosable(list[index])) {
      continue
    }
    options.choose(list[index])
    const container = options.container.value
    if (container) {
      scrollToRow(container, index - (options.rowsBefore ?? 0), options.rowHeight)
      container.focus({ preventScroll: true })
    }
    return true
  }
  return false
}

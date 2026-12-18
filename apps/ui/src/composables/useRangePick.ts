import { defaultWindow } from '@vueuse/core'

/** How a list of rows picked with boxes takes a click, Shift extending it to the rows since the box clicked last. */
export interface RangePick<T> {
  /**
   * Notes whether Shift is held as the box of a row is pressed, before it changes, until the click that follows ends,
   * keeping the text from being chosen.
   * @param event The press.
   */
  press: (event: MouseEvent) => void
  /**
   * Picks a row, or leaves it out, with the rows between it and the row clicked last when Shift was held.
   * @param row The row.
   * @param on Whether it is picked.
   */
  pick: (row: T, on: boolean) => void
}

/**
 * Lets the boxes of a list pick its rows one by one, or every row between two of them with Shift held, as file
 * managers and git clients do.
 * @param rows The rows that can be picked, in the order the list shows them.
 * @param keyOf Names a row.
 * @param setPicked Picks rows, or leaves them out.
 * @returns How the boxes take a press and a change.
 */
export function useRangePick<T> (rows: () => readonly T[], keyOf: (row: T) => string, setPicked: (rows: T[], on: boolean) => void): RangePick<T> {
  let anchor: string | null = null
  let extending = false
  return {
    press: event => {
      extending = event.shiftKey
      if (event.shiftKey) {
        event.preventDefault()
        defaultWindow?.addEventListener('click', () => defaultWindow?.setTimeout(() => {
          extending = false
        }), { once: true, capture: true })
      }
    },
    pick: (row, on) => {
      const list = rows()
      const from = anchor === null ? -1 : list.findIndex(candidate => keyOf(candidate) === anchor)
      const to = list.findIndex(candidate => keyOf(candidate) === keyOf(row))
      setPicked(extending && from !== -1 && to !== -1 ? list.slice(Math.min(from, to), Math.max(from, to) + 1) : [row], on)
      anchor = keyOf(row)
      extending = false
    }
  }
}

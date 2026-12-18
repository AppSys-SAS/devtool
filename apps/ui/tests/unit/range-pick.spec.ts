import { describe, expect, it } from 'vitest'
import { useRangePick } from '@/composables/useRangePick'

/**
 * Makes a list of rows picked with boxes, and a press of a box.
 * @returns The picks, the list and the press.
 */
function list (): { picked: Set<string>, range: ReturnType<typeof useRangePick<string>>, press: (shift: boolean) => MouseEvent } {
  const rows = ['a', 'b', 'c', 'd', 'e']
  const picked = new Set<string>()
  const range = useRangePick(() => rows, row => row, (chosen, on) => chosen.forEach(row => (on ? picked.add(row) : picked.delete(row))))
  const press = (shift: boolean): MouseEvent => ({ shiftKey: shift, preventDefault: () => undefined }) as MouseEvent
  return { picked, range, press }
}

describe('rows picked with boxes', () => {
  it('picks one row at a time without Shift', () => {
    const { picked, range, press } = list()
    range.press(press(false))
    range.pick('b', true)
    range.press(press(false))
    range.pick('d', true)
    expect([...picked]).toEqual(['b', 'd'])
  })

  it('picks every row between the box clicked last and the one clicked with Shift, either way', () => {
    const { picked, range, press } = list()
    range.press(press(false))
    range.pick('d', true)
    range.press(press(true))
    range.pick('b', true)
    expect([...picked].sort()).toEqual(['b', 'c', 'd'])
    range.press(press(true))
    range.pick('e', false)
    expect([...picked]).toEqual([])
  })

  it('picks only the row clicked with Shift when no box was clicked before', () => {
    const { picked, range, press } = list()
    range.press(press(true))
    range.pick('c', true)
    expect([...picked]).toEqual(['c'])
  })
})

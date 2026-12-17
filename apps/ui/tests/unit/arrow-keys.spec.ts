import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useArrowKeys } from '@/composables/useArrowKeys'

/** An element of the page, matching the selector parts it is given. */
class FakeElement {
  /**
   * Makes an element.
   * @param matches The parts of a selector the element or one around it matches, such as `input`.
   */
  constructor (private readonly matches: string[] = []) {}

  /**
   * Finds the element, or one around it, matching a selector.
   * @param selector A list of selectors.
   * @returns The element when it matches one of them, else null.
   */
  closest (selector: string): FakeElement | null {
    return selector.split(',').some(part => this.matches.includes(part.trim())) ? this : null
  }
}

interface Row {
  name: string
  choosable: boolean
}

/**
 * Builds a key pressed.
 * @param key The key.
 * @param init What else the key holds.
 * @returns The key, its default prevented once taken.
 */
function press (key: string, init: Partial<KeyboardEvent> = {}): KeyboardEvent {
  const event = { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, target: new FakeElement(), ...init }
  const preventDefault = vi.fn(() => {
    event.defaultPrevented = true
  })
  return Object.assign(event, { preventDefault }) as unknown as KeyboardEvent
}

/**
 * Builds a list moved with the arrows.
 * @param rows The rows.
 * @param chosen The name of the row chosen, null for none.
 * @param options The element of the list, the height of its rows and how many rows come before those it draws.
 * @returns The name of the row chosen and what the list does with a key.
 */
function list (rows: Row[], chosen: string | null, options: { container?: unknown, rowHeight?: number, rowsBefore?: number } = {}): { chosen: () => string | null, keydown: (event: KeyboardEvent) => void } {
  const choice = ref(chosen)
  const keydown = useArrowKeys(rows, {
    container: ref((options.container ?? null) as HTMLElement | null),
    rowHeight: 'rowHeight' in options ? options.rowHeight : 20,
    rowsBefore: options.rowsBefore,
    chosen: row => row.name === choice.value,
    choosable: row => row.choosable,
    choose: row => {
      choice.value = row.name
    }
  })
  return { chosen: () => choice.value, keydown }
}

const ROWS: Row[] = [{ name: 'a', choosable: true }, { name: 'folder', choosable: false }, { name: 'b', choosable: true }, { name: 'c', choosable: true }]

describe('useArrowKeys', () => {
  beforeEach(() => {
    vi.stubGlobal('Element', FakeElement)
    vi.stubGlobal('getComputedStyle', () => ({ paddingTop: '4px' }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('chooses the next or the previous row that can be chosen, and stays at either end', () => {
    const shown = list(ROWS, 'a')
    shown.keydown(press('ArrowDown'))
    expect(shown.chosen()).toBe('b')
    shown.keydown(press('ArrowDown'))
    expect(shown.chosen()).toBe('c')
    const last = press('ArrowDown')
    shown.keydown(last)
    expect(shown.chosen()).toBe('c')
    expect(last.defaultPrevented).toBe(false)
    shown.keydown(press('ArrowUp'))
    shown.keydown(press('ArrowUp'))
    expect(shown.chosen()).toBe('a')
    const first = press('ArrowUp')
    shown.keydown(first)
    expect(shown.chosen()).toBe('a')
    expect(first.defaultPrevented).toBe(false)
  })

  it('chooses the first row that can be chosen with either arrow when none is', () => {
    const rows = [{ name: 'folder', choosable: false }, ...ROWS]
    const down = list(rows, null)
    down.keydown(press('ArrowDown'))
    expect(down.chosen()).toBe('a')
    const up = list(rows, null)
    up.keydown(press('ArrowUp'))
    expect(up.chosen()).toBe('a')
  })

  it('leaves alone the arrows of a field or of what opens a menu, those already taken and those held with a modifier', () => {
    const shown = list(ROWS, 'a')
    shown.keydown(press('ArrowDown', { target: new FakeElement(['input']) as unknown as EventTarget }))
    shown.keydown(press('ArrowDown', { target: new FakeElement(['textarea']) as unknown as EventTarget }))
    shown.keydown(press('ArrowDown', { target: new FakeElement(['[aria-haspopup]']) as unknown as EventTarget }))
    shown.keydown(press('ArrowDown', { defaultPrevented: true }))
    shown.keydown(press('ArrowDown', { shiftKey: true }))
    shown.keydown(press('ArrowLeft'))
    expect(shown.chosen()).toBe('a')
    shown.keydown(press('ArrowDown', { target: new FakeElement(['button']) as unknown as EventTarget }))
    expect(shown.chosen()).toBe('b')
  })

  it('scrolls a list drawing only its rows in view to the row chosen past its padding, and to the top for a row shown above it', () => {
    const container = { scrollTop: 100, clientHeight: 50, focus: vi.fn() }
    const rows = [{ name: 'all', choosable: true }, ...Array.from({ length: 20 }, (_, index) => ({ name: `r${index}`, choosable: true }))]
    const shown = list(rows, 'r6', { container, rowsBefore: 1 })
    shown.keydown(press('ArrowDown'))
    expect(shown.chosen()).toBe('r7')
    expect(container.scrollTop).toBe(4 + 7 * 20 + 20 - 50)
    container.scrollTop = 200
    shown.keydown(press('ArrowUp'))
    expect(container.scrollTop).toBe(4 + 6 * 20)
    expect(container.focus).toHaveBeenCalledWith({ preventScroll: true })
    const top = list(rows.slice(0, 2), 'r0', { container, rowsBefore: 1 })
    top.keydown(press('ArrowUp'))
    expect(top.chosen()).toBe('all')
    expect(container.scrollTop).toBe(0)
  })

  it('scrolls a list drawing all its rows to the element marked at the index of the row chosen', () => {
    const marked = ROWS.map(() => ({ scrollIntoView: vi.fn() }))
    const container = { scrollTop: 0, querySelectorAll: vi.fn(() => marked), focus: vi.fn() }
    const shown = list(ROWS, 'a', { container, rowHeight: undefined })
    shown.keydown(press('ArrowDown'))
    expect(container.querySelectorAll).toHaveBeenCalledWith('[data-arrow-row]')
    expect(marked[2].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    expect(marked[0].scrollIntoView).not.toHaveBeenCalled()
  })
})

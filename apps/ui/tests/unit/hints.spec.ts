import { describe, expect, it } from 'vitest'
import { hintSource } from '@/lib/hints'

/**
 * Builds as much of an element as a hint reads: its `title`, its classes, its text, its sizes and its parent.
 * @param options Its title, classes, text, whether its text overflows sideways or downwards, and its parent.
 * @param options.title Its `title`.
 * @param options.classes Its classes.
 * @param options.text Its text.
 * @param options.wide Whether its text is wider than it.
 * @param options.tall Whether its text is taller than it.
 * @param options.parent Its parent element.
 * @param options.tag Its tag name, `div` by default.
 * @returns The element.
 */
function fakeElement (options: { title?: string, classes?: string[], text?: string, wide?: boolean, tall?: boolean, parent?: Element, tag?: string } = {}): Element {
  return {
    localName: options.tag ?? 'div',
    parentElement: options.parent ?? null,
    classList: options.classes ?? [],
    textContent: options.text ?? '',
    scrollWidth: options.wide ? 240 : 100,
    clientWidth: 100,
    scrollHeight: options.tall ? 48 : 20,
    clientHeight: 20,
    getAttribute: (name: string) => (name === 'title' ? options.title ?? null : null)
  } as unknown as Element
}

describe('hintSource', () => {
  it('gives the title of the element, or of its closest ancestor carrying one', () => {
    const button = fakeElement({ title: 'Read again' })
    const icon = fakeElement({ parent: button })
    expect(hintSource(icon, null)).toEqual({ element: button, text: 'Read again' })
    expect(hintSource(fakeElement({ title: '  ' }), null)).toBeNull()
  })

  it('gives the whole text of a clipped text, on one line, and nothing for a text that fits', () => {
    const wide = fakeElement({ classes: ['truncate'], text: 'Devtool Demo\n  1.0.3', wide: true })
    expect(hintSource(wide, null)).toEqual({ element: wide, text: 'Devtool Demo 1.0.3' })
    const clamped = fakeElement({ classes: ['line-clamp-2'], text: 'A long summary', tall: true })
    expect(hintSource(clamped, null)).toEqual({ element: clamped, text: 'A long summary' })
    expect(hintSource(fakeElement({ classes: ['truncate'], text: 'Short' }), null)).toBeNull()
    expect(hintSource(fakeElement({ text: 'Not cut', wide: true }), null)).toBeNull()
  })

  it('keeps the tooltip of an element, or of an ancestor, over the clipped text inside it', () => {
    const own = fakeElement({ classes: ['truncate'], text: 'Clipped', wide: true, title: 'Own tooltip' })
    expect(hintSource(own, null)?.text).toBe('Own tooltip')
    const ancestor = fakeElement({ title: 'Ancestor tooltip' })
    const clipped = fakeElement({ classes: ['truncate'], text: 'Clipped', wide: true, parent: fakeElement({ parent: ancestor }) })
    expect(hintSource(clipped, null)).toEqual({ element: ancestor, text: 'Ancestor tooltip' })
  })

  it('gives no hint for an embedded document, whatever its title or the titles around it', () => {
    const header = fakeElement({ title: 'Integration' })
    for (const tag of ['iframe', 'frame', 'object', 'embed']) {
      expect(hintSource(fakeElement({ tag, title: 'Embedded tool', parent: header }), null)).toBeNull()
    }
  })

  it('keeps the hint showing while the place stays inside its element, a title inside it taking over', () => {
    const row = fakeElement()
    const held = { element: row, text: 'Row' }
    expect(hintSource(fakeElement({ parent: row }), held)).toBe(held)
    const inner = fakeElement({ title: 'Inner', parent: row })
    expect(hintSource(inner, held)).toEqual({ element: inner, text: 'Inner' })
    expect(hintSource(fakeElement(), held)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { syncClippedTitle } from '@/composables/useClippedTitles'

/** The sizes of a fake element, its text overflowing when its scroll sizes exceed its client sizes. */
interface FakeSize {
  scrollWidth: number
  clientWidth: number
  scrollHeight: number
  clientHeight: number
}

/**
 * Builds as much of an element as the tooltip needs: attributes, data attributes, text, sizes and parent.
 * @param options - Its text, whether it overflows sideways or downwards, its tooltip and its parent.
 * @param options.text - Its text.
 * @param options.wide - Whether its text is wider than it.
 * @param options.tall - Whether its text is taller than it.
 * @param options.title - Its tooltip.
 * @param options.parent - Its parent element.
 * @returns The element and its sizes, changed by the tests.
 */
function fakeElement (options: { text?: string, wide?: boolean, tall?: boolean, title?: string, parent?: HTMLElement } = {}): { element: HTMLElement, size: FakeSize } {
  const attributes = new Map<string, string>(options.title === undefined ? [] : [['title', options.title]])
  const size = { scrollWidth: options.wide ? 240 : 100, clientWidth: 100, scrollHeight: options.tall ? 48 : 20, clientHeight: 20 }
  const element = {
    dataset: {} as DOMStringMap,
    textContent: options.text ?? '',
    parentElement: options.parent ?? null,
    get scrollWidth () { return size.scrollWidth },
    get clientWidth () { return size.clientWidth },
    get scrollHeight () { return size.scrollHeight },
    get clientHeight () { return size.clientHeight },
    get title () { return attributes.get('title') ?? '' },
    set title (value: string) { attributes.set('title', value) },
    hasAttribute: (name: string) => attributes.has(name),
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => { attributes.set(name, value) },
    removeAttribute: (name: string) => { attributes.delete(name) }
  }
  return { element: element as unknown as HTMLElement, size }
}

describe('syncClippedTitle', () => {
  it('gives a clipped text its whole text as tooltip, on one line', () => {
    const { element } = fakeElement({ text: 'Devtool Demo\n  1.0.3', wide: true })
    syncClippedTitle(element)
    expect(element.getAttribute('title')).toBe('Devtool Demo 1.0.3')
  })

  it('gives a text clamped to some lines its whole text as tooltip', () => {
    const { element } = fakeElement({ text: 'A long summary', tall: true })
    syncClippedTitle(element)
    expect(element.getAttribute('title')).toBe('A long summary')
  })

  it('gives no tooltip to a text that fits', () => {
    const { element } = fakeElement({ text: 'Short' })
    syncClippedTitle(element)
    expect(element.hasAttribute('title')).toBe(false)
  })

  it('keeps the tooltip an element has of its own', () => {
    const { element } = fakeElement({ text: 'Clipped', wide: true, title: 'Own tooltip' })
    syncClippedTitle(element)
    expect(element.getAttribute('title')).toBe('Own tooltip')
  })

  it('gives no tooltip under an ancestor carrying one of its own', () => {
    const { element: ancestor } = fakeElement({ title: 'Ancestor tooltip' })
    const { element: parent } = fakeElement({ parent: ancestor })
    const { element } = fakeElement({ text: 'Clipped', wide: true, parent })
    syncClippedTitle(element)
    expect(element.hasAttribute('title')).toBe(false)
  })

  it('takes its tooltip back once an ancestor gets a tooltip of its own', () => {
    const { element: parent } = fakeElement()
    const { element } = fakeElement({ text: 'Clipped', wide: true, parent })
    syncClippedTitle(element)
    expect(element.getAttribute('title')).toBe('Clipped')

    parent.setAttribute('title', 'Parent tooltip')
    syncClippedTitle(element)
    expect(element.hasAttribute('title')).toBe(false)
    expect(element.dataset.clippedTitle).toBeUndefined()
  })

  it('gives a tooltip under an ancestor whose tooltip it wrote itself', () => {
    const { element: parent } = fakeElement({ text: 'Clipped parent', wide: true })
    syncClippedTitle(parent)
    const { element } = fakeElement({ text: 'Clipped child', wide: true, parent })
    syncClippedTitle(element)
    expect(element.getAttribute('title')).toBe('Clipped child')
  })

  it('follows the text while it stays clipped, and takes the tooltip back once it fits', () => {
    const { element, size } = fakeElement({ text: 'First', wide: true })
    syncClippedTitle(element)
    element.textContent = 'Second'
    syncClippedTitle(element)
    expect(element.getAttribute('title')).toBe('Second')

    size.scrollWidth = 100
    syncClippedTitle(element)
    expect(element.hasAttribute('title')).toBe(false)
    expect(element.dataset.clippedTitle).toBeUndefined()
  })

  it('leaves a tooltip written by someone else after its own alone', () => {
    const { element, size } = fakeElement({ text: '••••', wide: true })
    syncClippedTitle(element)
    element.setAttribute('title', 'the whole value')
    syncClippedTitle(element)
    expect(element.getAttribute('title')).toBe('the whole value')

    size.scrollWidth = 100
    syncClippedTitle(element)
    expect(element.getAttribute('title')).toBe('the whole value')
  })
})

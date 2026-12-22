/** Where the hint of a place of the page comes from: the element showing it and its text. */
export interface HintSource {
  element: Element
  text: string
}

/**
 * Tells whether an element cuts its text with an ellipsis, on one line or on some lines.
 * @param element The element.
 * @returns True for a `truncate` or `line-clamp-*` element.
 */
function clips (element: Element): boolean {
  return [...element.classList].some(name => name === 'truncate' || name.startsWith('line-clamp-'))
}

/**
 * Tells whether an element cutting its text does cut it now.
 * @param element The element.
 * @returns True when its text is wider or taller than it.
 */
function clipped (element: Element): boolean {
  return element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1
}

/** The elements holding a document of their own, whose `title` names that document rather than giving a tooltip. */
const EMBEDDED = new Set(['iframe', 'frame', 'object', 'embed'])

/** A rectangle of the window, in pixels from its top left corner. */
type Area = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>

/** The elements drawn as one piece, whatever they hold. */
const DRAWN = 'svg, img, canvas, video, input, select, textarea'

/** How far around what an element shows its hint still answers, in pixels: the space around the icon of a button. */
const REACH_PX = 12

/**
 * Gives the part two rectangles share.
 * @param one A rectangle.
 * @param other The other rectangle.
 * @returns The part they share, null when they share none.
 */
function shared (one: Area, other: Area): Area | null {
  const area = { left: Math.max(one.left, other.left), top: Math.max(one.top, other.top), right: Math.min(one.right, other.right), bottom: Math.min(one.bottom, other.bottom) }
  return area.right > area.left && area.bottom > area.top ? area : null
}

/**
 * Lists where an element shows something: its lines of text, its icons, its images and its fields, without the empty
 * space around them nor what it cuts.
 * @param element The element.
 * @returns The rectangles, the whole element when it shows nothing of these.
 */
function shownAreas (element: Element): Area[] {
  const box = element.getBoundingClientRect()
  const areas: (Area | null)[] = []
  const range = document.createRange()
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.matches(DRAWN) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  })
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) {
      if (node.matches(DRAWN)) {
        areas.push(shared(node.getBoundingClientRect(), box))
      }
    } else if (node.textContent?.trim()) {
      range.selectNode(node)
      const holder = node.parentElement?.getClientRects().length ? node.parentElement.getBoundingClientRect() : box
      const visible = shared(holder, box)
      areas.push(...[...range.getClientRects()].map(line => visible && shared(line, visible)))
    }
  }
  const shown = areas.filter(area => area !== null)
  return shown.length ? shown : [box]
}

/**
 * Tells whether a point is on what an element shows, or right next to it.
 * @param element The element.
 * @param x The point, in pixels from the left of the window.
 * @param y The point, in pixels from the top of the window.
 * @returns False on the empty space of the element.
 */
export function isOnShown (element: Element, x: number, y: number): boolean {
  return shownAreas(element).some(area => x >= area.left - REACH_PX && x <= area.right + REACH_PX && y >= area.top - REACH_PX && y <= area.bottom + REACH_PX)
}

/**
 * Gives the middle of what an element shows, from left to right.
 * @param element The element.
 * @returns The place, in pixels from the left of the window.
 */
export function shownMiddle (element: Element): number {
  const areas = shownAreas(element)
  return (Math.min(...areas.map(area => area.left)) + Math.max(...areas.map(area => area.right))) / 2
}

/**
 * Lists the elements a browser may show the `title` of at a place: the element there and those around it.
 * @param node The element under the pointer, null for none.
 * @returns The elements carrying a `title`, the closest first, none for an embedded document.
 */
export function titledAround (node: Element | null): Element[] {
  const titled: Element[] = []
  if (node && !EMBEDDED.has(node.localName)) {
    for (let element: Element | null = node; element; element = element.parentElement) {
      if (element.getAttribute('title')?.trim()) {
        titled.push(element)
      }
    }
  }
  return titled
}

/**
 * Gives the hint of the place under the pointer or the focus: the `title` of the closest element carrying one, its
 * own tooltip winning over any text cut inside it; else the whole text, on one line, of the closest element cutting
 * its text while it does not fit. An embedded document has no hint, as browsers show none for it.
 * @param node The element under the pointer or focused.
 * @param titleOf Gives the `title` of an element, wherever it is kept, null for none.
 * @param reached Tells whether the place is on what an element shows, its hint left out otherwise.
 * @returns Where the hint comes from, null when the place has none.
 */
export function hintSource (node: Element, titleOf: (element: Element) => string | null, reached: (element: Element) => boolean): HintSource | null {
  if (EMBEDDED.has(node.localName)) {
    return null
  }
  for (let element: Element | null = node; element; element = element.parentElement) {
    const title = titleOf(element)
    if (title?.trim() && reached(element)) {
      return { element, text: title }
    }
  }
  for (let element: Element | null = node; element; element = element.parentElement) {
    if (clips(element) && clipped(element) && reached(element)) {
      const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
      return text ? { element, text } : null
    }
  }
  return null
}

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

/**
 * Gives the hint of the place under the pointer or the focus: the `title` of the closest element carrying one, its
 * own tooltip winning over any text cut inside it; else the whole text, on one line, of the closest element cutting
 * its text while it does not fit. An element whose hint shows already keeps it while the place stays inside it, unless
 * an element inside it carries a `title` of its own. An embedded document has no hint, as browsers show none for it.
 * @param node The element under the pointer or focused.
 * @param held The hint showing, its `title` taken off its element while it shows, null for none.
 * @returns Where the hint comes from, null when the place has none.
 */
export function hintSource (node: Element, held: HintSource | null): HintSource | null {
  if (EMBEDDED.has(node.localName)) {
    return null
  }
  for (let element: Element | null = node; element; element = element.parentElement) {
    if (element === held?.element) {
      return held
    }
    const title = element.getAttribute('title')
    if (title?.trim()) {
      return { element, text: title }
    }
  }
  for (let element: Element | null = node; element; element = element.parentElement) {
    if (clips(element) && clipped(element)) {
      const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
      return text ? { element, text } : null
    }
  }
  return null
}

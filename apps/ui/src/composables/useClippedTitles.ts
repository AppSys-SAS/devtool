import { useEventListener } from '@vueuse/core'

const CLIPPING = '.truncate, [class*="line-clamp-"]'

/**
 * Tells whether an element carries a tooltip of its own, one this mechanism did not write.
 * @param element The element.
 * @returns True when its tooltip comes from somewhere else.
 */
function hasOwnTitle (element: HTMLElement): boolean {
  return element.hasAttribute('title') && element.getAttribute('title') !== element.dataset.clippedTitle
}

/**
 * Takes back the tooltip this mechanism wrote on an element.
 * @param element The element.
 */
function removeClippedTitle (element: HTMLElement): void {
  if (element.dataset.clippedTitle !== undefined) {
    element.removeAttribute('title')
    delete element.dataset.clippedTitle
  }
}

/**
 * Gives a clipping element the whole of its text as its tooltip while the text does not fit, and takes the
 * tooltip back once it fits again or once an ancestor carries a tooltip of its own; an element carrying a
 * tooltip of its own is left alone.
 * @param element The element clipping its text with an ellipsis.
 */
export function syncClippedTitle (element: HTMLElement): void {
  if (element.dataset.clippedTitle !== undefined && element.getAttribute('title') !== element.dataset.clippedTitle) {
    delete element.dataset.clippedTitle
  }
  if (hasOwnTitle(element)) {
    return
  }
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (hasOwnTitle(node)) {
      removeClippedTitle(element)
      return
    }
  }

  const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
  const clipped = element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1
  if (clipped && text) {
    element.title = text
    element.dataset.clippedTitle = text
  } else {
    removeClippedTitle(element)
  }
}

/**
 * Shows the whole text of any element of the page clipping its text, when the pointer comes over it.
 */
export function useClippedTitles (): void {
  useEventListener(document, 'pointerover', (event: PointerEvent) => {
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>(CLIPPING) : null
    if (element) {
      syncClippedTitle(element)
    }
  }, { passive: true })
}

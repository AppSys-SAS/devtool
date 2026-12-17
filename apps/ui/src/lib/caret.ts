/** The styles of a text field that place its text, copied to the element measuring where a character falls. */
const COPIED_STYLES = [
  'boxSizing', 'width', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant', 'fontWeight',
  'fontStretch', 'fontSize', 'lineHeight', 'fontFamily', 'textAlign', 'textTransform', 'textIndent',
  'letterSpacing', 'wordSpacing', 'tabSize', 'whiteSpace', 'wordBreak', 'overflowWrap'
] as const

/**
 * Tells where a place of the text of a field falls on the screen: a copy of the field, laid out the same way out of
 * view, holds the text up to that place followed by a marker whose box is measured.
 * @param field The text field.
 * @param position The place in its text.
 * @returns The box of the character at that place, in the coordinates of the window.
 */
export function caretRect (field: HTMLTextAreaElement, position: number): { top: number, bottom: number, left: number } {
  const style = window.getComputedStyle(field)
  const mirror = document.createElement('div')
  for (const name of COPIED_STYLES) {
    mirror.style[name] = style[name]
  }
  mirror.style.position = 'absolute'
  mirror.style.visibility = 'hidden'
  mirror.style.top = '0'
  mirror.style.left = '-9999px'
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = 'break-word'
  mirror.style.overflow = 'hidden'
  mirror.textContent = field.value.slice(0, position)
  const marker = document.createElement('span')
  marker.textContent = field.value.slice(position) || '.'
  mirror.append(marker)
  document.body.append(mirror)
  const box = field.getBoundingClientRect()
  const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2
  const top = box.top + marker.offsetTop - field.scrollTop
  const left = box.left + marker.offsetLeft - field.scrollLeft
  mirror.remove()
  return { top, bottom: top + lineHeight, left }
}

import type { StateCore } from 'markdown-it'

/** The titles of the alerts, by their marker. */
const ALERTS: Record<string, string> = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' }

/**
 * Turns the quotes starting with an alert marker such as `[!NOTE]` into alerts with their title, written as the forges
 * render them: a division, its title, then the rest of the quote, the marker alone on its line leaving no empty
 * paragraph.
 * @param state The parsed document.
 */
export function markdownAlerts (state: StateCore): void {
  for (let index = 0; index < state.tokens.length; index += 1) {
    const token = state.tokens[index]
    const inline = state.tokens[index + 2]
    const first = token.type === 'blockquote_open' && inline?.type === 'inline' ? inline.children?.[0] : undefined
    const alert = first?.type === 'text' ? /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(first.content) : null
    if (!inline?.children || !first || !alert) {
      continue
    }
    const type = alert[1].toUpperCase()
    first.content = first.content.slice(alert[0].length)
    if (!first.content && ['softbreak', 'hardbreak'].includes(inline.children[1]?.type ?? '')) {
      inline.children.splice(0, 2)
    } else if (!first.content && inline.children.length === 1) {
      state.tokens.splice(index + 1, 3)
    }
    const close = state.tokens.findIndex((candidate, at) => at > index && candidate.type === 'blockquote_close' && candidate.level === token.level)
    token.tag = 'div'
    if (close !== -1) {
      state.tokens[close].tag = 'div'
    }
    token.attrJoin('class', `markdown-alert markdown-alert-${type.toLowerCase()}`)
    const title = new state.Token('html_block', '', 0)
    title.content = `<p class="markdown-alert-title">${ALERTS[type]}</p>\n`
    state.tokens.splice(index + 1, 0, title)
  }
}

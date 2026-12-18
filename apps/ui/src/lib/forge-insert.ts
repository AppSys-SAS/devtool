/** A text once something is written in it, with what is chosen in it afterwards. */
export interface MarkdownInsert {
  text: string
  selectionStart: number
  selectionEnd: number
}

/** How the text chosen fills a template. */
export interface TemplateFill {
  /** Written before each line of the text chosen. */
  lines?: string
  /** Written, and chosen afterwards, when no text is chosen. */
  placeholder?: string
}

/**
 * Writes a template of Markdown in place of the text chosen, the last `{}` of the template standing for that text, a
 * template without one taking it at its end; a template of several lines is a block, starting after a blank line when
 * text comes before it and ending its line when text follows.
 * @param text The text.
 * @param start Where the text chosen starts.
 * @param end Where it ends.
 * @param template The template.
 * @param fill How the text chosen fills it.
 * @returns The text written, the text chosen, or the placeholder, chosen in it; the caret where it is empty.
 */
export function insertTemplate (text: string, start: number, end: number, template: string, fill: TemplateFill = {}): MarkdownInsert {
  const block = template.includes('\n')
  const trimmed = block ? template.replace(/^\n+/, '') : template
  const body = trimmed.includes('{}') ? trimmed : `${trimmed}{}`
  const before = text.slice(0, start)
  const after = text.slice(end)
  const chosen = text.slice(start, end) || fill.placeholder || ''
  const content = fill.lines && chosen ? chosen.split('\n').map(line => `${fill.lines}${line}`).join('\n') : chosen
  const lead = block && before.trim() ? '\n'.repeat(Math.max(0, 2 - (/\n*$/.exec(before)?.[0].length ?? 0))) : ''
  const at = body.lastIndexOf('{}')
  const filled = `${lead}${body.slice(0, at)}${content}${body.slice(at + 2)}`
  const written = block && after && !after.startsWith('\n') && !filled.endsWith('\n') ? `${filled}\n` : filled
  const from = start + lead.length + at
  return {
    text: `${before}${written}${after}`,
    selectionStart: from + (fill.lines && content ? fill.lines.length : 0),
    selectionEnd: from + content.length
  }
}

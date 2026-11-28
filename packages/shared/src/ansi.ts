// eslint-disable-next-line no-control-regex
const ANSI_SEQUENCE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[PX^_][^\x1b]*\x1b\\|\x1b[ -/]+[0-~]|\x1b[0-Z\\-~]/g

/**
 * Removes the terminal escape sequences of a text, such as colors, cursor moves or window titles.
 * @param text The text.
 * @returns The plain text.
 */
export function stripAnsi (text: string): string {
  return text.replace(ANSI_SEQUENCE, '')
}

/**
 * Replaces the matches of a pattern in the visible text of an output: the terminal escape sequences are
 * invisible to the pattern, and those lying inside a match are kept after its replacement; empty matches
 * are left alone.
 * @param text The output.
 * @param pattern The pattern, with the global flag, searched from the start of the text.
 * @param replacement The text replacing each match.
 * @returns The output, its matches replaced.
 */
export function replaceVisible (text: string, pattern: RegExp, replacement: string): string {
  const visible: string[] = []
  const offsets: number[] = []
  let index = 0
  const keepUntil = (end: number): void => {
    for (; index < end; index++) {
      visible.push(text[index])
      offsets.push(index)
    }
  }
  for (const sequence of text.matchAll(ANSI_SEQUENCE)) {
    keepUntil(sequence.index)
    index += sequence[0].length
  }
  keepUntil(text.length)

  let replaced = ''
  let cursor = 0
  for (const match of visible.join('').matchAll(new RegExp(pattern.source, pattern.flags))) {
    if (!match[0]) {
      continue
    }
    const start = offsets[match.index]
    const end = offsets[match.index + match[0].length - 1] + 1
    replaced += text.slice(cursor, start) + replacement + (text.slice(start, end).match(ANSI_SEQUENCE)?.join('') ?? '')
    cursor = end
  }
  return replaced + text.slice(cursor)
}

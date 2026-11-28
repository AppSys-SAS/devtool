// eslint-disable-next-line no-control-regex
const ANSI_SEQUENCE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[PX^_][^\x1b]*\x1b\\|\x1b[ -/]+[0-~]|\x1b[0-Z\\-~]/g
const MAX_UNFINISHED_SEQUENCE = 256
const STRING_INTRODUCERS = ']PX^_'

/** The visible characters of an output, terminal escape sequences aside, and where each one stands in the output. */
export interface VisibleText {
  text: string
  /** For each visible character, its index in the output. */
  offsets: number[]
}

/**
 * Removes the terminal escape sequences of a text, such as colors, cursor moves or window titles.
 * @param text The text.
 * @returns The plain text.
 */
export function stripAnsi (text: string): string {
  return text.replace(ANSI_SEQUENCE, '')
}

/**
 * Lists the complete terminal escape sequences of a text, in order.
 * @param text The text.
 * @returns The escape sequences.
 */
export function ansiSequences (text: string): string[] {
  return text.match(ANSI_SEQUENCE) ?? []
}

/**
 * Gives the visible text of an output, its terminal escape sequences left out, with the place of each
 * visible character in the output.
 * @param text The output.
 * @returns The visible text and the index of each of its characters in the output.
 */
export function visibleText (text: string): VisibleText {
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
  return { text: visible.join(''), offsets }
}

/**
 * Finds where an output ends with a terminal escape sequence still to be completed by what follows, such as
 * a color without its final letter or a window title without its terminator.
 * @param text The output.
 * @returns The index of the unfinished sequence, the length of the output when it ends with none.
 */
export function unfinishedAnsiStart (text: string): number {
  const start = text.lastIndexOf('\x1b')
  if (start < 0 || text.length - start > MAX_UNFINISHED_SEQUENCE) {
    return text.length
  }
  const sequence = new RegExp(ANSI_SEQUENCE.source, 'y')
  sequence.lastIndex = start
  const match = sequence.exec(text)
  const opensString = start + 1 < text.length && STRING_INTRODUCERS.includes(text[start + 1])
  return match && !(opensString && match[0].length === 2) ? text.length : start
}

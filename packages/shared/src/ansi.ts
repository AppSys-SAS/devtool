// eslint-disable-next-line no-control-regex
const ANSI_SEQUENCE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[PX^_][^\x1b]*\x1b\\|\x1b[ -/]+[0-~]|\x1b[0-Z\\-~]/g
const ANSI_SPLIT = new RegExp(`(${ANSI_SEQUENCE.source})`)

/**
 * Removes the terminal escape sequences of a text, such as colors, cursor moves or window titles.
 * @param text The text.
 * @returns The plain text.
 */
export function stripAnsi (text: string): string {
  return text.replace(ANSI_SEQUENCE, '')
}

/**
 * Changes the text of an output run by run, leaving its terminal escape sequences untouched.
 * @param text The output.
 * @param change Changes one run of text lying between escape sequences.
 * @returns The output, its runs of text changed.
 */
export function mapAnsiText (text: string, change: (run: string) => string): string {
  return text.split(ANSI_SPLIT).map((part, index) => (index % 2 === 0 ? change(part) : part)).join('')
}

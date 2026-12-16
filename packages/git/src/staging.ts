import type { GitLineChange } from '@appsys-sas/devtool-shared'

/** A text cut in lines where the diff editor cuts it, at `\r\n`, `\r` or `\n`: where each line starts and its length, its line break left out. */
interface TextLines {
  text: string
  starts: number[]
  lengths: number[]
}

/**
 * Cuts a text in lines where the diff editor cuts it, a text ending with a line break having an empty last line.
 * @param text The text.
 * @returns Its lines.
 */
function linesOf (text: string): TextLines {
  const starts = [0]
  const lengths: number[] = []
  for (const found of text.matchAll(/\r\n|\r|\n/g)) {
    lengths.push(found.index - starts[starts.length - 1])
    starts.push(found.index + found[0].length)
  }
  lengths.push(text.length - starts[starts.length - 1])
  return { text, starts, lengths }
}

/**
 * Gives the offset of a position of a text, a line before the first or after the last standing for its start or end.
 * @param lines The text.
 * @param line The line, from 0.
 * @param character The character in the line, from 0, kept within the line.
 * @returns The offset.
 */
function offsetOf (lines: TextLines, line: number, character: number): number {
  if (line < 0) {
    return 0
  }
  if (line >= lines.starts.length) {
    return lines.text.length
  }
  return lines.starts[line] + Math.min(character, lines.lengths[line])
}

/**
 * Gives the text between two positions of a text, in either order.
 * @param lines The text.
 * @param startLine The line of a position, from 0.
 * @param startCharacter Its character, from 0.
 * @param endLine The line of the other position, from 0.
 * @param endCharacter Its character, from 0.
 * @returns The text between them.
 */
function textOf (lines: TextLines, startLine: number, startCharacter: number, endLine: number, endCharacter: number): string {
  const start = offsetOf(lines, startLine, startCharacter)
  const end = offsetOf(lines, endLine, endCharacter)
  return lines.text.slice(Math.min(start, end), Math.max(start, end))
}

/**
 * Tells whether changes fit two texts: whole numbers, within the lines of each text, in order and apart.
 * @param original The lines of the text before.
 * @param modified The lines of the text after.
 * @param changes The changes.
 * @returns True when they fit.
 */
function fit (original: TextLines, modified: TextLines, changes: readonly GitLineChange[]): boolean {
  let last = 0
  return changes.every(change => {
    const numbers = [change.originalStartLineNumber, change.originalEndLineNumber, change.modifiedStartLineNumber, change.modifiedEndLineNumber]
    const insertion = change.originalEndLineNumber === 0
    const inside = numbers.every(number => Number.isInteger(number) && number >= 0)
      && change.originalStartLineNumber <= original.starts.length && change.originalEndLineNumber <= original.starts.length
      && change.modifiedStartLineNumber <= modified.starts.length && change.modifiedEndLineNumber <= modified.starts.length
      && (insertion || (change.originalStartLineNumber >= 1 && change.originalEndLineNumber >= change.originalStartLineNumber))
      && (change.modifiedEndLineNumber === 0 || change.modifiedEndLineNumber >= change.modifiedStartLineNumber)
      && (insertion ? change.originalStartLineNumber >= last : change.originalStartLineNumber > last)
    last = insertion ? change.originalStartLineNumber : change.originalEndLineNumber
    return inside
  })
}

/**
 * Builds the text before a diff with some of its changes made, as VS Code stages or reverts the selected ranges of a
 * diff: the text before, each change given replaced by the lines it puts in the text after, the line breaks of each
 * line kept, a change at the end of a text with no final line break included.
 * @param original The text before.
 * @param modified The text after.
 * @param changes The changes made, in the order of the text before.
 * @returns The text.
 * @throws {Error} When the changes do not fit the texts.
 */
export function applyLineChanges (original: string, modified: string, changes: readonly GitLineChange[]): string {
  const from = linesOf(original)
  const to = linesOf(modified)
  if (!fit(from, to, changes)) {
    throw new Error('the changes chosen do not fit the diff: choose them again')
  }
  const result: string[] = []
  let currentLine = 0
  for (const change of changes) {
    const isInsertion = change.originalEndLineNumber === 0
    const isDeletion = change.modifiedEndLineNumber === 0
    let endLine = isInsertion ? change.originalStartLineNumber : change.originalStartLineNumber - 1
    let endCharacter = 0
    if (isDeletion && change.originalEndLineNumber === from.starts.length) {
      endLine -= 1
      endCharacter = endLine < 0 ? 0 : from.lengths[endLine]
    }
    result.push(textOf(from, currentLine, 0, endLine, endCharacter))
    if (!isDeletion) {
      let fromLine = change.modifiedStartLineNumber - 1
      let fromCharacter = 0
      if (isInsertion && change.originalStartLineNumber === from.starts.length) {
        fromLine -= 1
        fromCharacter = fromLine < 0 ? 0 : to.lengths[fromLine]
      }
      result.push(textOf(to, fromLine, fromCharacter, change.modifiedEndLineNumber, 0))
    }
    currentLine = isInsertion ? change.originalStartLineNumber : change.originalEndLineNumber
  }
  result.push(textOf(from, currentLine, 0, from.starts.length, 0))
  return result.join('')
}

/**
 * Turns a change around, so that applied to the text after it gives back the lines of the text before.
 * @param change The change.
 * @returns The change turned around.
 */
export function invertLineChange (change: GitLineChange): GitLineChange {
  return {
    originalStartLineNumber: change.modifiedStartLineNumber,
    originalEndLineNumber: change.modifiedEndLineNumber,
    modifiedStartLineNumber: change.originalStartLineNumber,
    modifiedEndLineNumber: change.originalEndLineNumber
  }
}

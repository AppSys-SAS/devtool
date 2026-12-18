import { LineRange } from 'monaco-editor/editor/common/core/ranges/lineRange'
import { Range } from 'monaco-editor/editor/common/core/range'
import { DetailedLineRangeMapping, RangeMapping } from 'monaco-editor/editor/common/diff/rangeMapping'
import { WorkerBasedDocumentDiffProvider } from 'monaco-editor/editor/browser/widget/diffEditor/diffProviderFactoryService'

/**
 * Gives the change between a text ending with a line break and an empty text, which Monaco counts as one empty line:
 * every line of the text added, or removed, the empty line matching the one after the last line break.
 * @param originalLines The lines before.
 * @param modifiedLines The lines after.
 * @returns The changes, null when neither or both texts are empty, or the other does not end with a line break.
 */
export function emptyTextChanges (originalLines: readonly string[], modifiedLines: readonly string[]): DetailedLineRangeMapping[] | null {
  const isEmpty = (lines: readonly string[]): boolean => lines.length === 1 && lines[0] === ''
  const added = isEmpty(originalLines)
  const lines = added ? modifiedLines : originalLines
  if (added === isEmpty(modifiedLines) || lines.at(-1) !== '') {
    return null
  }
  const whole = { lines: new LineRange(1, lines.length), text: new Range(1, 1, lines.length, 1) }
  const none = { lines: new LineRange(1, 1), text: new Range(1, 1, 1, 1) }
  const [original, modified] = added ? [none, whole] : [whole, none]
  return [new DetailedLineRangeMapping(original.lines, modified.lines, [new RangeMapping(original.text, modified.text)])]
}

const computeDiff = WorkerBasedDocumentDiffProvider.prototype.computeDiff
WorkerBasedDocumentDiffProvider.prototype.computeDiff = function (original, modified, options, cancellationToken) {
  const changes = original.isDisposed() || modified.isDisposed() ? null : emptyTextChanges(original.getLinesContent(), modified.getLinesContent())
  return changes ? Promise.resolve({ changes, identical: false, quitEarly: false, moves: [] }) : computeDiff.call(this, original, modified, options, cancellationToken)
}

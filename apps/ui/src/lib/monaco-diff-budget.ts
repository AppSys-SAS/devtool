import { DefaultLinesDiffComputer } from 'monaco-editor/editor/common/diff/defaultLinesDiffComputer/defaultLinesDiffComputer'
import { DateTimeout } from 'monaco-editor/editor/common/diff/defaultLinesDiffComputer/algorithms/diffAlgorithm'

/**
 * How long the words of one changed block are compared, in milliseconds: a block taking longer, such as a long line of
 * encoded data rewritten whole, is shown changed whole, as the diff shows any block once its time is up.
 */
export const BLOCK_BUDGET_MS = 100

const refineDiff = DefaultLinesDiffComputer.prototype.refineDiff
DefaultLinesDiffComputer.prototype.refineDiff = function (originalLines, modifiedLines, diff, timeout, considerWhitespaceChanges, options) {
  const budget = new DateTimeout(BLOCK_BUDGET_MS)
  return refineDiff.call(this, originalLines, modifiedLines, diff, { isValid: () => timeout.isValid() && budget.isValid() }, considerWhitespaceChanges, options)
}

import { describe, expect, it } from 'vitest'
import { DefaultLinesDiffComputer } from 'monaco-editor/editor/common/diff/defaultLinesDiffComputer/defaultLinesDiffComputer'
import { BLOCK_BUDGET_MS } from '@/lib/monaco-diff-budget'

/** The options the diff editors compute their diffs with, the time limit of the whole diff as Monaco sets it. */
const OPTIONS = { ignoreTrimWhitespace: false, maxComputationTimeMs: 5000, computeMoves: false, extendToSubwords: false }

/**
 * Gives a line of letters and digits that no other call gives, as encoded data looks.
 * @param length Its length.
 * @param seed What makes it differ from the others.
 * @returns The line.
 */
function noise (length: number, seed: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let state = seed
  return Array.from({ length }, () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return letters[state % letters.length]
  }).join('')
}

describe('the budget of a changed block', () => {
  it('shows a long line rewritten whole as changed whole, within its budget rather than the limit of the whole diff', () => {
    const started = performance.now()
    const diff = new DefaultLinesDiffComputer().computeDiff(['data:', `  value: ${noise(20_000, 1)}`, 'end'], ['data:', `  value: ${noise(20_000, 2)}`, 'end'], OPTIONS)
    expect(performance.now() - started).toBeLessThan(BLOCK_BUDGET_MS * 10)
    expect(diff.changes).toHaveLength(1)
    expect(diff.changes[0].original.startLineNumber).toBe(2)
    expect(diff.changes[0].modified.endLineNumberExclusive).toBe(3)
  })

  it('keeps the words changed in a long line edited in one place', () => {
    const line = noise(20_000, 3)
    const diff = new DefaultLinesDiffComputer().computeDiff([line], [`${line.slice(0, 10_000)}XYZ${line.slice(10_003)}`], OPTIONS)
    const inner = diff.changes[0].innerChanges ?? []
    expect(diff.hitTimeout).toBe(false)
    expect(inner).toHaveLength(1)
    expect(inner[0].modifiedRange.endColumn - inner[0].modifiedRange.startColumn).toBeLessThanOrEqual(3)
  })
})

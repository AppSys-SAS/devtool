import { afterEach, describe, expect, it, vi } from 'vitest'
import { DefaultLinesDiffComputer } from 'monaco-editor/editor/common/diff/defaultLinesDiffComputer/defaultLinesDiffComputer'
import '@/lib/monaco-diff-budget'

/** The options the diff editors compute their diffs with, the whole diff without time limit: only the budget of a block stops it. */
const OPTIONS = { ignoreTrimWhitespace: false, maxComputationTimeMs: 0, computeMoves: false, extendToSubwords: false }

/** The numbers the generator of `noise` goes through before it starts again. */
const NOISE_PERIOD = 2147483648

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
    state = (state * 1103515245 + 12345) % NOISE_PERIOD
    return letters[Math.floor(state / NOISE_PERIOD * letters.length)]
  }).join('')
}

describe('the budget of a changed block', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows a long line rewritten whole as changed whole once its budget is spent, the whole diff having no limit', () => {
    const diff = new DefaultLinesDiffComputer().computeDiff(['data:', `  value: ${noise(20_000, 1)}`, 'end'], ['data:', `  value: ${noise(20_000, 2)}`, 'end'], OPTIONS)
    expect(diff.hitTimeout).toBe(true)
    expect(diff.changes).toHaveLength(1)
    expect(diff.changes[0].original.startLineNumber).toBe(2)
    expect(diff.changes[0].modified.endLineNumberExclusive).toBe(3)
    expect(diff.changes[0].innerChanges).toHaveLength(1)
  })

  it('keeps the words changed in a long line edited in one place, its budget not spent', () => {
    vi.spyOn(Date, 'now').mockReturnValue(0)
    const line = noise(20_000, 3)
    const diff = new DefaultLinesDiffComputer().computeDiff([line], [`${line.slice(0, 10_000)}XYZ${line.slice(10_003)}`], OPTIONS)
    const inner = diff.changes[0].innerChanges ?? []
    expect(diff.hitTimeout).toBe(false)
    expect(inner).toHaveLength(1)
    expect(inner[0].modifiedRange.endColumn - inner[0].modifiedRange.startColumn).toBeLessThanOrEqual(3)
  })
})

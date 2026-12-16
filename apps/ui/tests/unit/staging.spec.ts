import { describe, expect, it } from 'vitest'
import type { GitLineChange } from '@appsys-sas/devtool-shared'
import { chooseChanges, toLineRanges } from '@/lib/staging'

/**
 * Builds a change as the diff editor gives it.
 * @param originalStart The first line it replaces, or the line it adds after.
 * @param originalEnd The last line it replaces, 0 when it only adds lines.
 * @param modifiedStart The first line it puts, or the line it removes after.
 * @param modifiedEnd The last line it puts, 0 when it only removes lines.
 * @returns The change.
 */
function change (originalStart: number, originalEnd: number, modifiedStart: number, modifiedEnd: number): GitLineChange {
  return { originalStartLineNumber: originalStart, originalEndLineNumber: originalEnd, modifiedStartLineNumber: modifiedStart, modifiedEndLineNumber: modifiedEnd }
}

describe('what selections choose of a diff', () => {
  it('joins the ranges that overlap or follow each other', () => {
    expect(toLineRanges([{ first: 6, last: 4 }, { first: 1, last: 2 }, { first: 3, last: 3 }, { first: 9, last: 9 }])).toEqual([{ first: 1, last: 6 }, { first: 9, last: 9 }])
  })

  it('stages the line of the cursor of a change replacing as many lines as it adds, with the line it replaces there', () => {
    const replaced = change(4, 6, 4, 6)
    expect(chooseChanges([replaced], [{ first: 5, last: 5 }], 10)).toEqual({ partial: [change(5, 5, 5, 5)], whole: [replaced] })
  })

  it('stages the lines selected of a change replacing a different count of lines, with all the lines it replaces', () => {
    const replaced = change(4, 5, 4, 7)
    expect(chooseChanges([replaced], [{ first: 6, last: 9 }], 10)).toEqual({ partial: [change(4, 5, 6, 7)], whole: [replaced] })
  })

  it('takes a change removing lines whole, from the line before or after where they were', () => {
    const removed = change(5, 6, 4, 0)
    expect(chooseChanges([removed], [{ first: 4, last: 4 }], 10).partial).toEqual([removed])
    expect(chooseChanges([removed], [{ first: 5, last: 5 }], 10).partial).toEqual([removed])
    expect(chooseChanges([removed], [{ first: 6, last: 6 }], 10).partial).toEqual([])
    expect(chooseChanges([change(1, 1, 0, 0)], [{ first: 1, last: 1 }], 3).partial).toEqual([change(1, 1, 0, 0)])
    expect(chooseChanges([change(4, 4, 3, 0)], [{ first: 3, last: 3 }], 3).partial).toEqual([change(4, 4, 3, 0)])
  })

  it('chooses nothing of a change the selections do not touch, the others kept apart', () => {
    const first = change(2, 2, 2, 2)
    const second = change(8, 8, 8, 9)
    expect(chooseChanges([first, second], [{ first: 3, last: 7 }], 12)).toEqual({ partial: [], whole: [] })
    expect(chooseChanges([first, second], [{ first: 2, last: 2 }, { first: 9, last: 9 }], 12)).toEqual({ partial: [first, change(8, 8, 9, 9)], whole: [first, second] })
  })
})

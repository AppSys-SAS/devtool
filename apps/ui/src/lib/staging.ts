import type { GitLineChange } from '@appsys-sas/devtool-shared'

/** Whole lines of the text after a diff, from a first to a last, numbered from 1. */
export interface LineRange {
  first: number
  last: number
}

/** What a selection chooses of a diff: the parts of its changes it covers, and the changes it touches as a whole. */
export interface DiffChoice {
  /** Staged or unstaged: the lines of each change covered, as VS Code stages selected ranges. */
  partial: GitLineChange[]
  /** Thrown away: each change touched, whole, as VS Code reverts selected ranges. */
  whole: GitLineChange[]
}

/** Choosing nothing. */
export const NO_CHOICE: DiffChoice = { partial: [], whole: [] }

/**
 * Turns selections of the text after a diff into the whole lines they cover, a cursor covering its line, the ranges
 * that overlap or follow each other joined.
 * @param selections The selections, as the lines they start and end on.
 * @returns The ranges, in order.
 */
export function toLineRanges (selections: readonly LineRange[]): LineRange[] {
  const sorted = selections.map(selection => ({ first: Math.min(selection.first, selection.last), last: Math.max(selection.first, selection.last) })).sort((a, b) => a.first - b.first)
  const result: LineRange[] = []
  for (const range of sorted) {
    const previous = result.at(-1)
    if (previous && range.first <= previous.last + 1) {
      previous.last = Math.max(previous.last, range.last)
    } else {
      result.push({ ...range })
    }
  }
  return result
}

/**
 * Tells whether a range of lines touches a change: one of the lines it adds, or, for a change that only removes lines,
 * the place they were, at the end of the line before or the start of the line after.
 * @param change The change.
 * @param range The lines.
 * @param lineCount How many lines the text after has.
 * @returns True when it touches it.
 */
function touches (change: GitLineChange, range: LineRange, lineCount: number): boolean {
  if (change.modifiedEndLineNumber !== 0) {
    return range.first <= change.modifiedEndLineNumber && range.last >= change.modifiedStartLineNumber
  }
  const before = change.modifiedStartLineNumber
  if (before === 0) {
    return range.first <= 1
  }
  if (before >= lineCount) {
    return range.last >= lineCount
  }
  return range.first <= before + 1 && range.last >= before
}

/**
 * Gives the part of a change a range of lines covers, as VS Code intersects a change with a selected range: a change
 * that only removes lines whole; else the lines it adds within the range, with the lines it removes at the same places
 * when it removes as many lines as it adds, else with all the lines it removes.
 * @param change The change.
 * @param range The lines.
 * @param lineCount How many lines the text after has.
 * @returns The part covered, null when the range does not touch the change.
 */
export function intersectChange (change: GitLineChange, range: LineRange, lineCount: number): GitLineChange | null {
  if (!touches(change, range, lineCount)) {
    return null
  }
  if (change.modifiedEndLineNumber === 0) {
    return change
  }
  const first = Math.max(range.first, change.modifiedStartLineNumber)
  const last = Math.min(range.last, change.modifiedEndLineNumber)
  if (change.originalEndLineNumber - change.originalStartLineNumber === change.modifiedEndLineNumber - change.modifiedStartLineNumber) {
    const delta = first - change.modifiedStartLineNumber
    return {
      originalStartLineNumber: change.originalStartLineNumber + delta,
      originalEndLineNumber: change.originalStartLineNumber + delta + last - first,
      modifiedStartLineNumber: first,
      modifiedEndLineNumber: last
    }
  }
  return { ...change, modifiedStartLineNumber: first, modifiedEndLineNumber: last }
}

/**
 * Gives what selections choose of the changes of a diff.
 * @param changes The changes, in order.
 * @param selections The selections of the text after, a cursor counting for its line.
 * @param lineCount How many lines the text after has.
 * @returns The parts covered and the changes touched.
 */
export function chooseChanges (changes: readonly GitLineChange[], selections: readonly LineRange[], lineCount: number): DiffChoice {
  const ranges = toLineRanges(selections)
  return {
    partial: changes.flatMap(change => {
      const covered = ranges.map(range => intersectChange(change, range, lineCount)).find(part => part !== null)
      return covered ? [covered] : []
    }),
    whole: changes.filter(change => ranges.some(range => touches(change, range, lineCount)))
  }
}

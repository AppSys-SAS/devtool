import { describe, expect, it } from 'vitest'
import type { GitLineChange } from '@appsys-sas/devtool-shared'
import { applyLineChanges, invertLineChange } from '../../src/staging.js'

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

describe('a content built from the changes chosen', () => {
  const original = 'a\nb\nc\nd\ne\n'
  const modified = 'a\nB\nc\nd\nE\nF\n'
  const changes = [change(2, 2, 2, 2), change(5, 5, 5, 6)]

  it('makes the changes chosen only, the others left as they were', () => {
    expect(applyLineChanges(original, modified, changes)).toBe(modified)
    expect(applyLineChanges(original, modified, [changes[0]])).toBe('a\nB\nc\nd\ne\n')
    expect(applyLineChanges(original, modified, [changes[1]])).toBe('a\nb\nc\nd\nE\nF\n')
    expect(applyLineChanges(original, modified, [])).toBe(original)
  })

  it('undoes changes once turned around, from the text after', () => {
    expect(applyLineChanges(modified, original, changes.map(invertLineChange))).toBe(original)
    expect(applyLineChanges(modified, original, [invertLineChange(changes[1])])).toBe('a\nB\nc\nd\ne\n')
  })

  it('keeps the end of a file with no final line break, changed, added to or removed from', () => {
    expect(applyLineChanges('one\nold', 'one\nnew', [change(2, 2, 2, 2)])).toBe('one\nnew')
    expect(applyLineChanges('a', 'a\nb', [change(1, 0, 2, 2)])).toBe('a\nb')
    expect(applyLineChanges('a\nb', 'a', [change(2, 2, 1, 0)])).toBe('a')
    expect(applyLineChanges('a\nb\nc\n', 'a\n', [change(2, 3, 1, 0)])).toBe('a\n')
    expect(applyLineChanges('a\nb', '', [change(1, 2, 0, 0)])).toBe('')
  })

  it('adds lines at the start, and keeps the line breaks of each line, CRLF and lone carriage returns included', () => {
    expect(applyLineChanges('b\n', 'a\nb\n', [change(0, 0, 1, 1)])).toBe('a\nb\n')
    expect(applyLineChanges('a\r\nb\r\nc\r\n', 'a\r\nB\r\nc\r\n', [change(2, 2, 2, 2)])).toBe('a\r\nB\r\nc\r\n')
    expect(applyLineChanges('a\rb\rc', 'a\rB\rc', [change(2, 2, 2, 2)])).toBe('a\rB\rc')
    expect(applyLineChanges('a\nb\r\nc', 'a\nB\r\nc', [change(2, 2, 2, 2)])).toBe('a\nB\r\nc')
  })

  it('refuses changes that do not fit the two texts', () => {
    expect(() => applyLineChanges(original, modified, [change(2, 9, 2, 2)])).toThrow(/do not fit/)
    expect(() => applyLineChanges(original, modified, [change(5, 5, 5, 6), change(2, 2, 2, 2)])).toThrow(/do not fit/)
    expect(() => applyLineChanges(original, modified, [change(2, 2, 2, 2), change(2, 2, 2, 2)])).toThrow(/do not fit/)
    expect(() => applyLineChanges(original, modified, [change(1.5, 2, 2, 2)])).toThrow(/do not fit/)
  })
})

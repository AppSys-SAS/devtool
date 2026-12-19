import { describe, expect, it } from 'vitest'
import { DEFAULT_LIST_REFRESH, LIST_REFRESHES, refreshedEntries } from '@/lib/forge-refresh'

describe('a list read again', () => {
  it('takes the first page read now and keeps the entries read before beyond it, once each, while the list goes on', () => {
    const known = [1, 2, 3, 4, 5, 6]
    expect(refreshedEntries([7, 1, 2], true, known, entry => entry)).toEqual([7, 1, 2, 4, 5, 6])
    expect(refreshedEntries([1, 5, 2], true, known, entry => entry)).toEqual([1, 5, 2, 4, 6])
    expect(refreshedEntries([2, 3], true, [1, 2], entry => entry)).toEqual([2, 3])
  })

  it('keeps nothing read before once the first page read now is the whole list', () => {
    expect(refreshedEntries([7, 1], false, [1, 2, 3, 4], entry => entry)).toEqual([7, 1])
    expect(refreshedEntries([], false, [1, 2, 3], entry => entry)).toEqual([])
  })

  it('offers off and intervals with values a select takes, the default among them', () => {
    expect(LIST_REFRESHES.every(entry => entry.value !== '')).toBe(true)
    expect(LIST_REFRESHES.map(entry => entry.value)).toContain(DEFAULT_LIST_REFRESH)
    expect(LIST_REFRESHES[0].seconds).toBe(0)
  })
})

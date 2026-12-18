import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keptUntilReload } from '@/stores/git'

/** The storage of the session of the browser tab, as a map. */
let stored: Map<string, string>
/** The most characters the storage holds, past which a write is refused as a browser refuses it. */
let room: number
/** What runs as the tab is left. */
let leaving: (() => void)[]

beforeEach(() => {
  stored = new Map()
  room = Infinity
  leaving = []
  vi.stubGlobal('sessionStorage', {
    get length () {
      return stored.size
    },
    key: (index: number) => [...stored.keys()][index] ?? null,
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > room) {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      }
      stored.set(key, value)
    },
    removeItem: (key: string) => void stored.delete(key)
  })
  vi.stubGlobal('addEventListener', (type: string, listener: () => void) => {
    if (type === 'pagehide') {
      leaving.push(listener)
    }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('keptUntilReload', () => {
  it('gives back after a reload the entries held as the tab was left, taken out of the storage once read', () => {
    const before = keptUntilReload<string>('kept', 'v1')
    before.value = { a: 'one', b: 'two' }
    for (const leave of leaving) {
      leave()
    }

    const after = keptUntilReload<string>('kept', 'v1')
    expect(after.value).toEqual({ a: 'one', b: 'two' })
    expect([...stored.keys()]).toEqual([])
  })

  it('never gives back entries another version of the interface wrote, and takes them out of the storage', () => {
    const before = keptUntilReload<string>('kept', 'v1')
    before.value = { a: 'one' }
    for (const leave of leaving) {
      leave()
    }

    expect(keptUntilReload<string>('kept', 'v2').value).toEqual({})
    expect([...stored.keys()]).toEqual([])
  })

  it('leaves out the entries kept first once the storage cannot hold them all, and keeps nothing it cannot read back', () => {
    const before = keptUntilReload<string>('kept', 'v1')
    before.value = { old: 'x'.repeat(40), mid: 'y'.repeat(40), last: 'z'.repeat(40) }
    room = 60
    for (const leave of leaving) {
      leave()
    }
    expect(keptUntilReload<string>('kept', 'v1').value).toEqual({ last: 'z'.repeat(40) })

    const refused = keptUntilReload<string>('refused', 'v1')
    refused.value = { only: 'w'.repeat(80) }
    for (const leave of leaving) {
      leave()
    }
    expect(stored.has('refused:v1')).toBe(false)
    expect(keptUntilReload<string>('refused', 'v1').value).toEqual({})

    stored.set('broken:v1', '{not json')
    expect(keptUntilReload<string>('broken', 'v1').value).toEqual({})
  })
})

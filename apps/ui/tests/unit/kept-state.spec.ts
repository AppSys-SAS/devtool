import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isStringList, isText, useKeptState } from '@/composables/useKeptState'

/** The storage of the session of the browser tab, as a map. */
let stored: Map<string, string>

beforeEach(() => {
  stored = new Map()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * Runs a function in an effect scope, as a component would, the scope stopped afterwards.
 * @param run The function.
 * @returns What it returns.
 */
function scoped<T> (run: () => T): T {
  const scope = effectScope()
  const result = scope.run(run) as T
  scope.stop()
  return result
}

describe('a state of the screen kept for the session', () => {
  it('reads back the value kept under its name, as a reload shows it, and forgets a value back at first', () => {
    scoped(() => {
      const filter = useKeptState(() => 'files:acme', () => '', isText)
      filter.value = 'src'
    })

    expect(scoped(() => useKeptState(() => 'files:acme', () => '', isText).value)).toBe('src')

    scoped(() => {
      useKeptState(() => 'files:acme', () => '', isText).value = ''
    })
    expect([...stored.keys()].filter(key => key.endsWith('files:acme'))).toEqual([])
  })

  it('follows its name, each name keeping its own value, and leaves out a value read back of another form', () => {
    const scope = effectScope()
    scope.run(() => {
      const repository = ref('one')
      const closed = useKeptState(() => `folders:${repository.value}`, (): string[] => [], isStringList)
      closed.value = ['src']
      repository.value = 'two'
      expect(closed.value).toEqual([])
      closed.value = ['docs']
      repository.value = 'one'
      expect(closed.value).toEqual(['src'])
    })
    scope.stop()

    stored.set('devtool-state:folders:three', JSON.stringify('not a list'))
    expect(scoped(() => useKeptState(() => 'folders:three', (): string[] => [], isStringList).value)).toEqual([])
  })

  it('keeps a bounded number of states, those changed least lately dropped first', () => {
    scoped(() => {
      for (let index = 0; index < 600; index += 1) {
        useKeptState(() => `state:${index}`, () => '', isText).value = 'set'
      }
    })

    const kept = [...stored.keys()].filter(key => key.startsWith('devtool-state:state:'))
    expect(kept).toHaveLength(500)
    expect(stored.has('devtool-state:state:0')).toBe(false)
    expect(stored.has('devtool-state:state:599')).toBe(true)
  })
})

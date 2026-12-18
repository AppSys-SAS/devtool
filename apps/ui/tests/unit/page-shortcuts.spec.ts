import { describe, expect, it } from 'vitest'
import { comboLabel, comboName, keyName, matchShortcut, type PageShortcut } from '@/lib/page-shortcuts'

const press = (key: string, held: { shift?: boolean, meta?: boolean, ctrl?: boolean, alt?: boolean } = {}): string | null =>
  keyName({ key, shiftKey: held.shift === true, metaKey: held.meta === true, ctrlKey: held.ctrl === true, altKey: held.alt === true })

/**
 * Makes a shortcut that does nothing.
 * @param keys Its keys.
 * @returns The shortcut.
 */
function shortcut (...keys: string[]): PageShortcut {
  return { keys, label: keys.join(' or '), group: 'Page', run: () => undefined }
}

describe('the keys of the shortcuts of a page', () => {
  it('names a letter in lower case, with Shift when held, and any other character as typed', () => {
    expect([press('r'), press('D', { shift: true }), press(']'), press('?', { shift: true }), press(';')]).toEqual(['r', 'shift+d', ']', '?', ';'])
  })

  it('names no key held with Command, Control or Option, nor a key typing no character', () => {
    expect([press('k', { meta: true }), press('k', { ctrl: true }), press('k', { alt: true }), press('Enter'), press('ArrowDown'), press(' ')]).toEqual([null, null, null, null, null, null])
  })
})

describe('the keys pressed with Command or Control', () => {
  const combo = (code: string, key: string, held: { shift?: boolean, alt?: boolean, meta?: boolean } = { meta: true }): string | null =>
    comboName({ code, key, shiftKey: held.shift === true, metaKey: held.meta !== false, ctrlKey: false, altKey: held.alt === true })

  it('names them by the place of the key, whatever character Shift or Option makes', () => {
    expect([combo('KeyB', 'b'), combo('KeyS', 'S', { shift: true }), combo('KeyC', 'ç', { alt: true }), combo('Digit7', '/', { shift: true }), combo('Period', '>', { shift: true }), combo('Enter', 'Enter')])
      .toEqual(['mod+b', 'mod+shift+s', 'mod+alt+c', 'mod+shift+7', 'mod+shift+.', 'mod+enter'])
  })

  it('names nothing without Command nor Control', () => {
    expect(combo('KeyB', 'b', { meta: false })).toBeNull()
  })

  it('names a letter by its character on any layout, and nothing typed with AltGr', () => {
    expect(comboName({ code: 'KeyN', key: 'b', shiftKey: false, metaKey: true, ctrlKey: false, altKey: false })).toBe('mod+b')
    expect(comboName({ code: 'Digit4', key: '{', shiftKey: false, metaKey: false, ctrlKey: true, altKey: true, getModifierState: key => key === 'AltGraph' })).toBeNull()
  })

  it('shows them as a Mac does', () => {
    expect([comboLabel('mod+b'), comboLabel('mod+shift+s'), comboLabel('mod+alt+0'), comboLabel('mod+enter')]).toEqual(['⌘B', '⌘⇧S', '⌘⌥0', '⌘↩'])
  })
})

describe('the shortcut a key makes', () => {
  const quote = shortcut('r')
  const reference = shortcut('c r')
  const next = shortcut(']', 'j')
  const all = [quote, reference, next]

  it('runs a key alone, or any of its keys', () => {
    expect(matchShortcut(all, [], 'r')).toEqual({ shortcut: quote, pending: [] })
    expect(matchShortcut(all, [], 'j')).toEqual({ shortcut: next, pending: [] })
  })

  it('waits for the next key of a sequence, then runs it', () => {
    expect(matchShortcut(all, [], 'c')).toEqual({ shortcut: null, pending: ['c'] })
    expect(matchShortcut(all, ['c'], 'r')).toEqual({ shortcut: reference, pending: [] })
  })

  it('starts over from the key alone when the sequence makes nothing', () => {
    expect(matchShortcut(all, ['c'], 'j')).toEqual({ shortcut: next, pending: [] })
    expect(matchShortcut(all, ['c'], 'x')).toEqual({ shortcut: null, pending: [] })
  })
})

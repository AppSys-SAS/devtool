/** A key pressed, as a keyboard event tells it. */
export interface KeyPress {
  key: string
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
}

/** A shortcut of a page: the keys giving it, what it does and where the help shows it. */
export interface PageShortcut {
  /**
   * The keys giving it, each a sequence of keys pressed one after the other, separated by spaces: a character (`r`,
   * `]`, `?`), or a letter with Shift (`shift+d`).
   */
  keys: string[]
  label: string
  /** The part of the help it is listed in. */
  group: string
  /** Whether it applies now, always when none is given. */
  available?: () => boolean
  run: () => void
}

/**
 * Names a key pressed for a shortcut of a page: a letter in lower case, with `shift+` when Shift is held, any other
 * character as it is typed.
 * @param press The key pressed.
 * @returns Its name, null for a key held with Command, Control or Option, or a key typing no character.
 */
export function keyName (press: KeyPress): string | null {
  if (press.metaKey || press.ctrlKey || press.altKey || [...press.key].length !== 1 || press.key === ' ') {
    return null
  }
  const lower = press.key.toLowerCase()
  return lower !== press.key.toUpperCase() ? `${press.shiftKey ? 'shift+' : ''}${lower}` : press.key
}

/** The keys whose physical place names them in {@link comboName}, by the code of the place. */
const KEY_PLACES: Record<string, string> = { Enter: 'enter', Period: '.', Comma: ',', Slash: '/' }

/**
 * Names a key pressed with Command or Control, as `mod+shift+alt+<key>`: a letter by its character, as the rich editor
 * reads it, unless Option changes it; a digit or a sign by its place on the keyboard, which Shift does not change.
 * @param press The key pressed, with the code of its place, and how it tells AltGr held.
 * @returns Its name, null for a key pressed without Command nor Control, with AltGr, or with no name.
 */
export function comboName (press: KeyPress & { code: string, getModifierState?: (key: string) => boolean }): string | null {
  const place = /^(?:Key([A-Z])|Digit(\d))$/.exec(press.code)
  const letter = !press.altKey && /^[a-z]$/i.test(press.key) ? press.key.toLowerCase() : null
  const key = letter ?? (place ? (place[1] ?? place[2]).toLowerCase() : KEY_PLACES[press.code])
  if (!(press.metaKey || press.ctrlKey) || !key || press.getModifierState?.('AltGraph') === true) {
    return null
  }
  return ['mod', press.shiftKey && 'shift', press.altKey && 'alt', key].filter(Boolean).join('+')
}

/**
 * Writes keys named as {@link comboName} names them as a Mac shows them, such as `⌘⇧S`.
 * @param combo The keys.
 * @returns The keys shown.
 */
export function comboLabel (combo: string): string {
  const symbols: Record<string, string> = { mod: '⌘', shift: '⇧', alt: '⌥', enter: '↩' }
  return combo.split('+').map(part => symbols[part] ?? part.toUpperCase()).join('')
}

/** What the keys pressed so far give: the shortcut they make, or the keys kept waiting for the next one. */
export interface ShortcutMatch {
  shortcut: PageShortcut | null
  pending: string[]
}

/**
 * Finds the shortcut a key makes with the keys pressed before it, keeping them while a longer sequence may still come,
 * starting over from the key alone when they make nothing.
 * @param shortcuts The shortcuts that apply.
 * @param pending The keys pressed before, waiting for this one.
 * @param key The name of the key pressed.
 * @returns The shortcut made, or the keys to keep waiting.
 */
export function matchShortcut (shortcuts: readonly PageShortcut[], pending: readonly string[], key: string): ShortcutMatch {
  for (const typed of pending.length ? [[...pending, key], [key]] : [[key]]) {
    const sequence = typed.join(' ')
    const exact = shortcuts.find(shortcut => shortcut.keys.includes(sequence))
    const longer = shortcuts.some(shortcut => shortcut.keys.some(keys => keys.startsWith(`${sequence} `)))
    if (exact && !longer) {
      return { shortcut: exact, pending: [] }
    }
    if (longer) {
      return { shortcut: null, pending: typed }
    }
  }
  return { shortcut: null, pending: [] }
}

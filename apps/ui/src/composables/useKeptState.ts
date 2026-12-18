import { type Ref, shallowRef, watch } from 'vue'

/** The prefix of the names the states of the screen are kept under for the session of the browser tab. */
const PREFIX = 'devtool-state:'

/** The name of the list of the states kept, those changed least lately first. */
const INDEX = `${PREFIX}index`

/** The most states of the screen kept for the session, those changed least lately dropped first. */
const KEPT_STATES = 500

/**
 * Tells whether a value read back is a boolean.
 * @param value The value.
 * @returns Whether it is one.
 */
export function isBoolean (value: unknown): value is boolean {
  return typeof value === 'boolean'
}

/**
 * Tells whether a value read back is a text.
 * @param value The value.
 * @returns Whether it is one.
 */
export function isText (value: unknown): value is string {
  return typeof value === 'string'
}

/**
 * Tells whether a value read back is a text or null.
 * @param value The value.
 * @returns Whether it is one.
 */
export function isTextOrNull (value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

/**
 * Tells whether a value read back is a list of texts.
 * @param value The value.
 * @returns Whether it is one.
 */
export function isStringList (value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string')
}

/**
 * Reads a state kept for the session of the browser tab.
 * @param key The name of the state.
 * @returns The value kept, undefined when none is or it cannot be read.
 */
function readKept (key: string): unknown {
  try {
    const text = globalThis.sessionStorage?.getItem(PREFIX + key)
    return text === null || text === undefined ? undefined : JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * Keeps a state for the session of the browser tab, dropping those changed least lately past {@link KEPT_STATES}; a
 * state equal to its value at first is not kept.
 * @param key The name of the state.
 * @param value The value, undefined to forget it.
 */
function writeKept (key: string, value: unknown): void {
  try {
    const storage = globalThis.sessionStorage
    if (!storage) {
      return
    }
    const read: unknown = JSON.parse(storage.getItem(INDEX) ?? '[]')
    const index = (Array.isArray(read) ? read : []).filter((entry): entry is string => typeof entry === 'string' && entry !== key)
    if (value === undefined) {
      storage.removeItem(PREFIX + key)
    } else {
      storage.setItem(PREFIX + key, JSON.stringify(value))
      index.push(key)
    }
    for (const old of index.splice(0, Math.max(0, index.length - KEPT_STATES))) {
      storage.removeItem(PREFIX + old)
    }
    storage.setItem(INDEX, JSON.stringify(index))
  } catch {
    globalThis.sessionStorage?.removeItem(PREFIX + key)
  }
}

/**
 * Gives a state of the screen kept for the session of the browser tab, so that a reload shows the screen as it was:
 * read back under its name, the name possibly following what the screen shows (a repository, an item), and kept each
 * time it is replaced, so a value is replaced rather than changed in place, and holds only what JSON keeps (arrays,
 * not sets); a value read back of another form is left out.
 * @param key The name of the state, followed when it changes.
 * @param initial Gives the value before any is kept.
 * @param valid Tells whether a value read back has the expected form.
 * @returns The value.
 */
export function useKeptState<T> (key: () => string, initial: () => T, valid: (value: unknown) => value is T): Ref<T> {
  /**
   * Reads the value kept under a name, or the value at first.
   * @param name The name.
   * @returns The value.
   */
  const load = (name: string): T => {
    const read = readKept(name)
    return read !== undefined && valid(read) ? read : initial()
  }
  let name = key()
  const value = shallowRef<T>(load(name))
  let loading = false
  watch(key, next => {
    name = next
    loading = true
    value.value = load(next)
    loading = false
  }, { flush: 'sync' })
  watch(value, next => {
    if (!loading) {
      writeKept(name, JSON.stringify(next) === JSON.stringify(initial()) ? undefined : next)
    }
  }, { flush: 'sync' })
  return value
}

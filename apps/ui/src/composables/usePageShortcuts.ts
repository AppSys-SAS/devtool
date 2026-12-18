import { onActivated, onDeactivated, onScopeDispose, ref, type Ref } from 'vue'
import { defaultDocument, useEventListener } from '@vueuse/core'
import { keyName, matchShortcut, type PageShortcut } from '@/lib/page-shortcuts'

/** How long the next key of a sequence is waited for, in milliseconds. */
const SEQUENCE_WAIT_MS = 1000

/** The elements whose keys are their own: fields, the rich editor and the code editors. */
const OWN_KEYS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], .monaco-editor'

/** A window or a menu open in front of the page, which then takes the keys. */
const IN_FRONT = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]'

/**
 * Gives a page shortcuts of single keys or sequences of keys, while it is shown: never while a field, the rich editor
 * or a code editor has the focus, nor while a window or a menu is open, nor with Command, Control or Option held.
 * @param shortcuts The shortcuts of the page, read at each key.
 * @param shown The element of the page, the shortcuts applying while it is in view.
 * @returns The keys of a sequence pressed so far.
 */
export function usePageShortcuts (shortcuts: () => readonly PageShortcut[], shown: Ref<HTMLElement | null>): Ref<string[]> {
  const pending = ref<string[]>([])
  const active = ref(true)
  let waiting: ReturnType<typeof setTimeout> | null = null
  onActivated(() => {
    active.value = true
  })
  onDeactivated(() => {
    active.value = false
    pending.value = []
  })
  onScopeDispose(() => {
    if (waiting !== null) {
      clearTimeout(waiting)
    }
  })

  useEventListener(defaultDocument, 'keydown', (event: KeyboardEvent) => {
    const page = shown.value
    const key = keyName(event)
    if (waiting !== null) {
      clearTimeout(waiting)
      waiting = null
    }
    if (!active.value || !page?.isConnected || !page.offsetParent || event.defaultPrevented || event.isComposing || key === null
      || (event.target instanceof Element && event.target.closest(OWN_KEYS)) || defaultDocument?.querySelector(IN_FRONT)) {
      pending.value = []
      return
    }
    const found = matchShortcut(shortcuts().filter(shortcut => shortcut.available?.() ?? true), pending.value, key)
    pending.value = found.pending
    if (found.pending.length) {
      event.preventDefault()
      waiting = setTimeout(() => {
        pending.value = []
      }, SEQUENCE_WAIT_MS)
    }
    if (found.shortcut) {
      event.preventDefault()
      found.shortcut.run()
    }
  })

  return pending
}

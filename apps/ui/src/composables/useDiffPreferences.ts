import { useLocalStorage } from '@vueuse/core'
import type { Ref } from 'vue'

/** How diffs are shown, kept between visits and shared by every diff. */
export interface DiffPreferences {
  /** Whether only the changes are shown, the unchanged lines between them folded. */
  collapsed: Ref<boolean>
  /** Whether the lines enclosing the top of the view, its hierarchy, stay shown at the top as it scrolls. */
  sticky: Ref<boolean>
  /** Whether changes of the spaces at the start and the end of lines are left out of the diff. */
  ignoreWhitespace: Ref<boolean>
}

/**
 * Gives the preferences of the diffs.
 * @returns The preferences.
 */
export function useDiffPreferences (): DiffPreferences {
  return {
    collapsed: useLocalStorage('devtool-diff-collapsed', false),
    sticky: useLocalStorage('devtool-diff-sticky', true),
    ignoreWhitespace: useLocalStorage('devtool-diff-ignore-whitespace', false)
  }
}

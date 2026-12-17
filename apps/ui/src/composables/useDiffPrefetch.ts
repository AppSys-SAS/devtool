import { watch } from 'vue'
import type { GitDiffTarget } from '@appsys-sas/devtool-shared'
import gitStore, { diffKey } from '@/stores/git'
import wsStore from '@/stores/ws'

/**
 * Reads ahead the diffs of the files next to the one shown in a list, once its own diff is read, so that moving to
 * either shows at once; a diff read already is not asked again.
 * @param targets The files of the list, in the order shown.
 * @param shown The file shown, null for none.
 */
export function useDiffPrefetch (targets: () => readonly GitDiffTarget[], shown: () => GitDiffTarget | null): void {
  watch(() => {
    const target = shown()
    return target && gitStore.diffs.value[diffKey(target)] ? diffKey(target) : null
  }, key => {
    if (key === null) {
      return
    }
    const list = targets()
    const index = list.findIndex(target => diffKey(target) === key)
    for (const next of index === -1 ? [] : [list[index + 1], list[index - 1]]) {
      if (next && !gitStore.diffs.value[diffKey(next)]) {
        wsStore.gitDiffRead(next)
      }
    }
  })
}

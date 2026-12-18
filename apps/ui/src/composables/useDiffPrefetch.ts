import { watch } from 'vue'
import type { GitDiffTarget } from '@appsys-sas/devtool-shared'
import gitStore, { diffKey } from '@/stores/git'
import wsStore from '@/stores/ws'

/** How the diffs of a list are named, told read and asked for. */
export interface DiffReader<T> {
  /** Names the diff of a file, the same name for the same diff. */
  keyOf: (target: T) => string
  /** Tells whether the diff of a file is read already. */
  isRead: (target: T) => boolean
  /** Asks for the diff of a file. */
  read: (target: T) => void
}

/**
 * Reads ahead the diffs of the files after the one shown in a list and of the file before it, once its own diff is
 * read, so that moving to them shows at once; a diff read already is not asked again.
 * @param targets The files of the list, in the order shown.
 * @param shown The file shown, null for none.
 * @param reader How the diffs are named, told read and asked for, by default those of the repositories.
 * @param ahead How many files after the one shown are read ahead.
 */
export function useDiffPrefetch<T = GitDiffTarget> (targets: () => readonly T[], shown: () => T | null, reader?: DiffReader<T>, ahead = 1): void {
  const diffs = reader ?? {
    keyOf: (target: T) => diffKey(target as GitDiffTarget),
    isRead: (target: T) => !!gitStore.diffs.value[diffKey(target as GitDiffTarget)],
    read: (target: T) => wsStore.gitDiffRead(target as GitDiffTarget)
  }
  watch(() => {
    const target = shown()
    return target && diffs.isRead(target) ? diffs.keyOf(target) : null
  }, key => {
    if (key === null) {
      return
    }
    const list = targets()
    const index = list.findIndex(target => diffs.keyOf(target) === key)
    for (const next of index === -1 ? [] : [...list.slice(index + 1, index + 1 + ahead), list[index - 1]]) {
      if (next !== undefined && !diffs.isRead(next)) {
        diffs.read(next)
      }
    }
  })
}

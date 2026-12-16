import type { RemovableRef } from '@vueuse/core'
import { useLocalStorage } from '@vueuse/core'

/** How the history of the Git page looks, as the view options of the log of JetBrains IDEs set it. */
export interface GitTreeView {
  /** Whether the lines between commits far apart are drawn whole, else only near their two ends. */
  longEdges: boolean
  /** Whether a commit shows its first reference only, the others counted. */
  compactReferences: boolean
  /** Whether a tag shows its name, else its icon, the name on hover. */
  tagNames: boolean
  /** Whether the references come before the message, else after it. */
  referencesLeft: boolean
  author: boolean
  date: boolean
  hash: boolean
  /** Whether the commits of the user are in bold. */
  myCommits: boolean
  /** Whether merge commits are greyed. */
  mergeCommits: boolean
  /** Whether the commits the main folder has checked out stand out. */
  currentBranch: boolean
  /** Whether the commits come by commit date, else the commits of a branch together. */
  dateOrder: boolean
  /** Whether only the first parent of each commit is followed. */
  firstParent: boolean
}

/** The view options of the history: every reference shown whole before the message with the hash, the rest as JetBrains IDEs set it. */
export const DEFAULT_TREE_VIEW: GitTreeView = {
  longEdges: false,
  compactReferences: false,
  tagNames: true,
  referencesLeft: true,
  author: true,
  date: true,
  hash: true,
  myCommits: true,
  mergeCommits: true,
  currentBranch: true,
  dateOrder: false,
  firstParent: false
}

/**
 * Gives the view options of the history, kept in the browser, the options added since taking their default.
 * @returns The options.
 */
export function useGitTreeView (): RemovableRef<GitTreeView> {
  return useLocalStorage<GitTreeView>('devtool-git-tree-view', { ...DEFAULT_TREE_VIEW }, { mergeDefaults: true })
}

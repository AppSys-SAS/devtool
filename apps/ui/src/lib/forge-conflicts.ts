import type { GitActionState } from '@appsys-sas/devtool-shared'

/** Where bringing the branch a pull request merges into stands: not started, fetching it, merging it, or done. */
export type MergeStep = 'idle' | 'fetch' | 'merge' | 'done'

/**
 * Tells what comes next while the branch a pull request merges into is brought into its branch checked out: fetch it
 * from the main working tree once the checkout succeeded, merge it in the checkout of the pull request once fetched,
 * then open the conflicts the merge stopped on; each step only once the one before succeeded.
 * @param step Where it stands.
 * @param main The last command of the main working tree, which checks the pull request out and fetches.
 * @param there The last command of the checkout the pull request is checked out in, the main working tree or a worktree.
 * @returns The next step, the command to run then, and whether to open the conflicts; the same step when nothing is due.
 */
export function nextMergeStep (step: MergeStep, main: GitActionState | null | undefined, there: GitActionState | null | undefined): { step: MergeStep, run: 'fetch' | 'merge' | null, conflicts: boolean } {
  if (step === 'idle' && main?.action === 'requestCheckout' && main.status === 'succeeded') {
    return { step: 'fetch', run: 'fetch', conflicts: false }
  }
  if (step === 'fetch' && main?.action === 'fetch' && main.status === 'succeeded') {
    return { step: 'merge', run: 'merge', conflicts: false }
  }
  if (step === 'merge' && there?.action === 'merge' && there.status !== 'running') {
    return { step: 'done', run: null, conflicts: there.status === 'conflicts' }
  }
  return { step, run: null, conflicts: false }
}

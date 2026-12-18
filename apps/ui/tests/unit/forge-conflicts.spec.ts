import { describe, expect, it } from 'vitest'
import type { GitActionState } from '@appsys-sas/devtool-shared'
import { nextMergeStep } from '@/lib/forge-conflicts'

/**
 * Makes the state of a command of a checkout.
 * @param action The kind of command.
 * @param status Where it stands.
 * @returns The state.
 */
function state (action: GitActionState['action'], status: GitActionState['status']): GitActionState {
  return { action, status, label: '', folder: '/repo', output: '', startedAt: 0, endedAt: null }
}

describe('bringing the branch a pull request merges into', () => {
  it('fetches it once the checkout succeeded, merges it once fetched, then opens the conflicts', () => {
    expect(nextMergeStep('idle', state('requestCheckout', 'running'), null)).toEqual({ step: 'idle', run: null, conflicts: false })
    expect(nextMergeStep('idle', state('requestCheckout', 'succeeded'), null)).toEqual({ step: 'fetch', run: 'fetch', conflicts: false })
    expect(nextMergeStep('fetch', state('fetch', 'running'), null)).toEqual({ step: 'fetch', run: null, conflicts: false })
    expect(nextMergeStep('fetch', state('fetch', 'succeeded'), state('requestCheckout', 'succeeded'))).toEqual({ step: 'merge', run: 'merge', conflicts: false })
    expect(nextMergeStep('merge', null, state('merge', 'running'))).toEqual({ step: 'merge', run: null, conflicts: false })
    expect(nextMergeStep('merge', null, state('merge', 'conflicts'))).toEqual({ step: 'done', run: null, conflicts: true })
  })

  it('reads the fetch from the main working tree, a worktree holding only the merge', () => {
    expect(nextMergeStep('fetch', state('requestCheckout', 'succeeded'), state('fetch', 'succeeded'))).toEqual({ step: 'fetch', run: null, conflicts: false })
    expect(nextMergeStep('merge', state('fetch', 'succeeded'), state('merge', 'conflicts'))).toEqual({ step: 'done', run: null, conflicts: true })
  })

  it('stops at a step that failed, and never runs a step twice', () => {
    expect(nextMergeStep('idle', state('requestCheckout', 'failed'), null)).toEqual({ step: 'idle', run: null, conflicts: false })
    expect(nextMergeStep('fetch', state('fetch', 'failed'), null)).toEqual({ step: 'fetch', run: null, conflicts: false })
    expect(nextMergeStep('merge', null, state('merge', 'succeeded'))).toEqual({ step: 'done', run: null, conflicts: false })
    expect(nextMergeStep('fetch', state('requestCheckout', 'succeeded'), state('requestCheckout', 'succeeded'))).toEqual({ step: 'fetch', run: null, conflicts: false })
    expect(nextMergeStep('done', null, state('merge', 'conflicts'))).toEqual({ step: 'done', run: null, conflicts: false })
  })
})

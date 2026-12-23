import { describe, expect, it, vi } from 'vitest'
import type { ForgeJob } from '@appsys-sas/devtool-shared'
import { forgeOperation, forgeTarget } from '@/lib/forge'

vi.mock('@/router', () => ({ default: { push: vi.fn() } }))

/**
 * Makes a job where it stands.
 * @param state Where the job stands.
 * @returns The job.
 */
function job (state: ForgeJob['state']): ForgeJob {
  return { state } as ForgeJob
}

describe('what a link of a forge leads to', () => {
  it('is an item or a commit of any repository, never a file whose path reads as one', () => {
    const target = (path: string): unknown => forgeTarget(`https://forge.example.dev${path}`)?.target ?? null

    expect(target('/acme/tools/shop/-/work_items/12#note_3')).toEqual({ path: 'acme/tools/shop', kind: 'issues', id: '12' })
    expect(target('/acme/shop/pull/7')).toEqual({ path: 'acme/shop', kind: 'pullRequests', id: '7' })
    expect(target('/acme/shop/-/merge_requests/7/diffs?commit_id=1a2b3c4d')).toEqual({ path: 'acme/shop', kind: 'commits', id: '1a2b3c4d' })
    expect(target('/acme/shop/-/blob/main/docs/issues/1')).toBeNull()
    expect(target('/acme/shop/blob/main/docs/pull/2/notes')).toBeNull()
    expect(target('/acme/shop/-/issues/new')).toBeNull()
  })
})

describe('the operations on a job or a pipeline', () => {
  it('runs a job that passed again, and retries one that failed', () => {
    expect(forgeOperation('retry', job('success')).label).toBe('Run again')
    expect(forgeOperation('retry', job('failure')).label).toBe('Retry')
    expect(forgeOperation('play', job('manual')).label).toBe('Run')
    expect(forgeOperation('cancel', job('running')).label).toBe('Cancel')
  })

  it('names what an operation does to the whole pipeline', () => {
    expect(['retry', 'rerun', 'cancel'].map(operation => forgeOperation(operation as 'retry' | 'rerun' | 'cancel', null).label)).toEqual(['Retry failed jobs', 'Re-run all jobs', 'Cancel pipeline'])
  })
})

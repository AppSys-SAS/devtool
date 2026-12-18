import { describe, expect, it, vi } from 'vitest'
import type { ForgeJob } from '@appsys-sas/devtool-shared'
import { forgeOperation } from '@/lib/forge'

vi.mock('@/router', () => ({ default: { push: vi.fn() } }))

/**
 * Makes a job where it stands.
 * @param state Where the job stands.
 * @returns The job.
 */
function job (state: ForgeJob['state']): ForgeJob {
  return { state } as ForgeJob
}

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

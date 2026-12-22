import { LIST_PAGE_SIZE, type ForgePipelinesPayload, type ForgePipelineTarget } from '@appsys-sas/devtool-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const sent: [string, unknown][] = []
const ready = ref(true)

vi.mock('@/stores/ws', () => ({ default: { ready, send: (type: string, data: unknown) => sent.push([type, data]) } }))

const { default: forgeListsStore } = await import('@/stores/forge-lists')

/**
 * Writes the pipelines the server sends.
 * @param target Whose pipelines they are.
 * @param count How many were asked for.
 * @param ids The identifiers of the pipelines.
 * @returns The payload.
 */
function payload (target: ForgePipelineTarget, count: number, ids: string[]): ForgePipelinesPayload {
  return { key: 'main/pulls', target, cached: false, error: null, pipelines: ids.map(id => ({ id }) as ForgePipelinesPayload['pipelines'][number]), count, more: true, startable: true }
}

/**
 * Gives the identifiers of the pipelines kept.
 * @param target Whose pipelines they are.
 * @returns The identifiers, undefined while none was read.
 */
function kept (target: ForgePipelineTarget): string[] | undefined {
  return forgeListsStore.pipelinesOf('main/pulls', target)?.pipelines.map(pipeline => pipeline.id)
}

afterEach(() => {
  ready.value = true
})

describe('the pipelines read by pages', () => {
  it('takes at first the count the server read last, asks one more page each time, and takes only the answer to the count asked last', () => {
    forgeListsStore.readPipelines('main/pulls', 7)
    expect(sent.at(-1)).toEqual(['forgePipelinesRead', { key: 'main/pulls', target: 7, count: undefined }])
    forgeListsStore.loadPipelines(payload(7, LIST_PAGE_SIZE, ['P_1']))
    expect(forgeListsStore.readingPipelines('main/pulls', 7)).toBe(false)

    forgeListsStore.readPipelines('main/pulls', 7, true)
    expect(forgeListsStore.readingPipelines('main/pulls', 7)).toBe(true)
    forgeListsStore.loadPipelines(payload(7, 2 * LIST_PAGE_SIZE, ['P_2', 'P_1']))
    forgeListsStore.loadPipelines(payload(7, LIST_PAGE_SIZE, ['P_1']))

    expect(kept(7)).toEqual(['P_2', 'P_1'])
    expect(forgeListsStore.readingPipelines('main/pulls', 7)).toBe(false)

    forgeListsStore.readPipelines('main/pulls', 7)
    expect(sent.map(([, data]) => (data as { count?: number }).count)).toEqual([undefined, 2 * LIST_PAGE_SIZE, 2 * LIST_PAGE_SIZE])
  })

  it('ends the wait on an answer telling why the pipelines could not be read, keeping those read before, and waits again while they are read again', () => {
    forgeListsStore.readPipelines('main/pulls', 8)
    forgeListsStore.loadPipelines(payload(8, LIST_PAGE_SIZE, ['P_1']))
    forgeListsStore.readPipelines('main/pulls', 8, true)
    forgeListsStore.loadPipelines({ ...payload(8, 2 * LIST_PAGE_SIZE, []), error: 'GitHub 502: Bad Gateway', more: false, startable: false })

    expect(forgeListsStore.readingPipelines('main/pulls', 8)).toBe(false)
    expect(forgeListsStore.pipelinesOf('main/pulls', 8)).toMatchObject({ error: 'GitHub 502: Bad Gateway', more: true, startable: true, count: 2 * LIST_PAGE_SIZE })
    expect(kept(8)).toEqual(['P_1'])

    forgeListsStore.readPipelines('main/pulls', 8)
    expect(sent.at(-1)).toEqual(['forgePipelinesRead', { key: 'main/pulls', target: 8, count: 2 * LIST_PAGE_SIZE }])
    expect(forgeListsStore.readingPipelines('main/pulls', 8)).toBe(true)
    forgeListsStore.loadPipelines(payload(8, 2 * LIST_PAGE_SIZE, ['P_2', 'P_1']))
    expect(forgeListsStore.readingPipelines('main/pulls', 8)).toBe(false)
  })

  it('keeps apart those of a pull request, of a branch named by the same number and of the whole repository', () => {
    for (const [target, id] of [[9, 'request'], ['9', 'branch'], [null, 'whole']] as const) {
      forgeListsStore.readPipelines('main/pulls', target)
      forgeListsStore.loadPipelines(payload(target, LIST_PAGE_SIZE, [id]))
    }

    expect([9, '9', null].map(kept)).toEqual([['request'], ['branch'], ['whole']])
  })
})

describe('what is done to the pipelines of a branch', () => {
  it('ends with what was read again shown at that moment, or with why it was refused', async () => {
    const show = vi.fn()
    const done = forgeListsStore.actOnPipelines('main/pulls', 'main', { type: 'pipeline', pipelineId: 'P_1', operation: 'retry' })
    const { id } = sent.at(-1)?.[1] as { id: number }

    expect(sent.at(-1)).toEqual(['forgePipelineAction', { key: 'main/pulls', target: 'main', id, action: { type: 'pipeline', pipelineId: 'P_1', operation: 'retry' } }])
    expect(forgeListsStore.holdWhileActing('main/pulls', 'main', show)).toBe(true)
    expect(forgeListsStore.holdWhileActing('main/pulls', 'other', vi.fn())).toBe(false)
    expect(show).not.toHaveBeenCalled()
    forgeListsStore.loadAction({ key: 'main/pulls', number: null, id, error: null })
    expect(await done).toBeNull()
    expect(show).toHaveBeenCalledOnce()

    const refused = forgeListsStore.actOnPipelines('main/pulls', null, { type: 'startPipeline', branch: 'main', workflow: null, inputs: {} })
    forgeListsStore.loadAction({ key: 'main/pulls', number: null, id: (sent.at(-1)?.[1] as { id: number }).id, error: 'GitLab 403: Forbidden' })
    expect(await refused).toBe('GitLab 403: Forbidden')
  })

  it('is refused at once, as the read of the workflows, while the devtool is not connected, and once the connection closes', async () => {
    const reading = forgeListsStore.readWorkflows('main/pulls', 'main')
    expect(sent.at(-1)).toMatchObject(['forgeWorkflowsRead', { key: 'main/pulls', branch: 'main' }])
    forgeListsStore.disconnected()
    expect(await reading).toMatchObject({ workflows: null, error: expect.stringContaining('closed') as unknown })

    ready.value = false
    const before = sent.length
    expect(await forgeListsStore.actOnPipelines('main/pulls', null, { type: 'startPipeline', branch: 'main', workflow: null, inputs: {} })).toContain('not connected')
    expect(await forgeListsStore.readWorkflows('main/pulls', 'main')).toMatchObject({ workflows: null, error: expect.stringContaining('not connected') as unknown })
    expect(sent).toHaveLength(before)
  })

  it('takes the workflows of the read they answer', async () => {
    const reading = forgeListsStore.readWorkflows('main/pulls', 'main')
    const { id } = sent.at(-1)?.[1] as { id: number }
    const workflows = [{ id: '1', name: 'Deploy', inputs: [] }]

    forgeListsStore.loadWorkflows({ key: 'main/pulls', id: id + 1, workflows: [], error: null })
    forgeListsStore.loadWorkflows({ key: 'main/pulls', id, workflows, error: null })

    expect((await reading).workflows).toEqual(workflows)
  })
})

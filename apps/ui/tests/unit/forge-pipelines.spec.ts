import { LIST_PAGE_SIZE, type ForgePipelinesPayload } from '@appsys-sas/devtool-shared'
import { describe, expect, it, vi } from 'vitest'

const sent: [string, unknown][] = []

vi.mock('@/stores/ws', () => ({ default: { send: (type: string, data: unknown) => sent.push([type, data]) } }))

const { default: forgeListsStore } = await import('@/stores/forge-lists')

/**
 * Writes the pipelines of a pull request the server sends.
 * @param count How many were asked for.
 * @param ids The identifiers of the pipelines.
 * @returns The payload.
 */
function payload (count: number, ids: string[]): ForgePipelinesPayload {
  return { key: 'main/pulls', number: 7, cached: false, error: null, pipelines: ids.map(id => ({ id }) as ForgePipelinesPayload['pipelines'][number]), count, more: true }
}

describe('the pipelines of a pull request read by pages', () => {
  it('takes at first the count the server read last, asks one more page each time, and takes only the answer to the count asked last', () => {
    forgeListsStore.readPipelines('main/pulls', 7)
    expect(sent.at(-1)).toEqual(['forgePipelinesRead', { key: 'main/pulls', number: 7, count: undefined }])
    forgeListsStore.loadPipelines(payload(LIST_PAGE_SIZE, ['P_1']))
    expect(forgeListsStore.readingPipelines('main/pulls', 7)).toBe(false)

    forgeListsStore.readPipelines('main/pulls', 7, true)
    expect(forgeListsStore.readingPipelines('main/pulls', 7)).toBe(true)
    forgeListsStore.loadPipelines(payload(2 * LIST_PAGE_SIZE, ['P_2', 'P_1']))
    forgeListsStore.loadPipelines(payload(LIST_PAGE_SIZE, ['P_1']))

    expect(forgeListsStore.pipelinesOf('main/pulls', 7)?.pipelines.map(pipeline => pipeline.id)).toEqual(['P_2', 'P_1'])
    expect(forgeListsStore.readingPipelines('main/pulls', 7)).toBe(false)

    forgeListsStore.readPipelines('main/pulls', 7)
    expect(sent.map(([, data]) => (data as { count?: number }).count)).toEqual([undefined, 2 * LIST_PAGE_SIZE, 2 * LIST_PAGE_SIZE])
  })

  it('ends the wait on an answer telling why the pipelines could not be read, keeping those read before, and waits again while they are read again', () => {
    forgeListsStore.readPipelines('main/pulls', 8)
    forgeListsStore.loadPipelines({ ...payload(LIST_PAGE_SIZE, ['P_1']), number: 8 })
    forgeListsStore.readPipelines('main/pulls', 8, true)
    forgeListsStore.loadPipelines({ ...payload(2 * LIST_PAGE_SIZE, []), number: 8, error: 'GitHub 502: Bad Gateway', more: false })

    expect(forgeListsStore.readingPipelines('main/pulls', 8)).toBe(false)
    expect(forgeListsStore.pipelinesOf('main/pulls', 8)).toMatchObject({ error: 'GitHub 502: Bad Gateway', more: true, count: 2 * LIST_PAGE_SIZE })
    expect(forgeListsStore.pipelinesOf('main/pulls', 8)?.pipelines.map(pipeline => pipeline.id)).toEqual(['P_1'])

    forgeListsStore.readPipelines('main/pulls', 8)
    expect(sent.at(-1)).toEqual(['forgePipelinesRead', { key: 'main/pulls', number: 8, count: 2 * LIST_PAGE_SIZE }])
    expect(forgeListsStore.readingPipelines('main/pulls', 8)).toBe(true)
    forgeListsStore.loadPipelines({ ...payload(2 * LIST_PAGE_SIZE, ['P_2', 'P_1']), number: 8 })
    expect(forgeListsStore.readingPipelines('main/pulls', 8)).toBe(false)
  })
})

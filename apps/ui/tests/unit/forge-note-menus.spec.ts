import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sent: [string, unknown][] = []
const ready = ref(true)

vi.mock('@/stores/ws', () => ({ default: { ready, send: (type: string, data: unknown) => sent.push([type, data]) } }))

const { default: forgeListsStore } = await import('@/stores/forge-lists')

beforeEach(() => {
  sent.length = 0
  ready.value = true
})

describe('an issue opened from a comment', () => {
  it('waits for the answer of its own creation', async () => {
    const created = forgeListsStore.createIssue('main/issues', 'Broken link', '> quote')
    const [[type, data]] = sent as [[string, { id: number }]]
    expect(type).toBe('forgeIssueCreate')

    forgeListsStore.loadIssueCreated({ key: 'main/issues', id: data.id + 1, issue: null, error: 'other' })
    forgeListsStore.loadIssueCreated({ key: 'main/issues', id: data.id, issue: { number: 12, url: 'https://example.dev/12' }, error: null })

    expect(await created).toMatchObject({ issue: { number: 12 }, error: null })
    expect(data).toMatchObject({ key: 'main/issues', title: 'Broken link', body: '> quote' })
  })

  it('tells why when the devtool is not connected, or the connection closes before the answer', async () => {
    ready.value = false
    expect(await forgeListsStore.createIssue('main/issues', 'Title', '')).toMatchObject({ issue: null, error: 'The devtool is not connected' })
    expect(sent).toEqual([])

    ready.value = true
    const created = forgeListsStore.createIssue('main/issues', 'Title', '')
    forgeListsStore.disconnected()
    expect(await created).toMatchObject({ issue: null, error: 'The connection to the devtool closed before the forge answered' })
  })
})

describe('the versions of a comment', () => {
  it('reads them again each time, waiting until the answer', () => {
    forgeListsStore.readNoteVersions('main/pulls', 'IC_1')
    expect(forgeListsStore.noteVersions.value['main/pulls\0IC_1']).toBeNull()

    forgeListsStore.loadNoteVersions({ key: 'main/pulls', noteId: 'IC_1', versions: [], error: null })
    forgeListsStore.readNoteVersions('main/pulls', 'IC_1')

    expect(sent).toEqual([['forgeNoteVersionsRead', { key: 'main/pulls', noteId: 'IC_1' }], ['forgeNoteVersionsRead', { key: 'main/pulls', noteId: 'IC_1' }]])
    expect(forgeListsStore.noteVersions.value['main/pulls\0IC_1']).toBeNull()
  })

  it('tells why when the devtool is not connected, or the connection closes before the answer', () => {
    ready.value = false
    forgeListsStore.readNoteVersions('main/pulls', 'IC_2')
    expect(forgeListsStore.noteVersions.value['main/pulls\0IC_2']).toMatchObject({ error: 'The devtool is not connected' })

    ready.value = true
    forgeListsStore.readNoteVersions('main/pulls', 'IC_3')
    forgeListsStore.disconnected()
    expect(forgeListsStore.noteVersions.value['main/pulls\0IC_3']).toEqual({ key: 'main/pulls', noteId: 'IC_3', versions: [], error: 'The connection to the devtool closed before the forge answered' })
  })
})

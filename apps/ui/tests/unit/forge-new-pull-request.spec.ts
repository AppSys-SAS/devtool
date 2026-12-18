import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ForgePullRequestInput } from '@appsys-sas/devtool-shared'

const sent: [string, unknown][] = []
const ready = ref(true)

vi.mock('@/stores/ws', () => ({ default: { ready, send: (type: string, data: unknown) => sent.push([type, data]) } }))

const { default: forgeListsStore } = await import('@/stores/forge-lists')

beforeEach(() => {
  sent.length = 0
  ready.value = true
})

const INPUT: ForgePullRequestInput = { source: 'fix-login', target: 'main', title: 'Fix login', body: '', draft: false, assignees: [], reviewers: [], labels: [], milestone: null, removeSourceBranch: false, squash: false, mergeAfter: null, template: null }

describe('the form of a new pull request', () => {
  it('waits for the answer of its own read, the branches sent', async () => {
    const read = forgeListsStore.readPullRequestForm('main/pulls', 'fix-login', null)
    const [[type, data]] = sent as [[string, { id: number }]]
    expect(type).toBe('forgePullRequestFormRead')
    expect(data).toMatchObject({ key: 'main/pulls', source: 'fix-login', target: null })

    forgeListsStore.loadPullRequestForm({ key: 'main/pulls', id: data.id + 1, canCreate: false, error: 'other' } as never)
    forgeListsStore.loadPullRequestForm({ key: 'main/pulls', id: data.id, canCreate: true, error: null } as never)

    expect(await read).toMatchObject({ canCreate: true, error: null })
  })

  it('tells why when the devtool is not connected, or the connection closes before the answer', async () => {
    ready.value = false
    expect(await forgeListsStore.readPullRequestForm('main/pulls', null, null)).toMatchObject({ canCreate: false, error: 'The devtool is not connected' })
    expect(sent).toEqual([])

    ready.value = true
    const read = forgeListsStore.readPullRequestForm('main/pulls', null, null)
    forgeListsStore.disconnected()
    expect(await read).toMatchObject({ canCreate: false, error: 'The connection to the devtool closed before the forge answered' })
  })
})

describe('the branch of an issue', () => {
  it('waits for the answer of its own request, and tells why when the connection closes before it', async () => {
    const made = forgeListsStore.createIssueBranch('main/issues', 12)
    const [[type, data]] = sent as [[string, { id: number }]]
    expect(type).toBe('forgeIssueBranchCreate')
    expect(data).toMatchObject({ key: 'main/issues', number: 12 })

    forgeListsStore.loadIssueBranch({ key: 'main/issues', id: data.id + 1, branch: 'other', created: true, error: null })
    forgeListsStore.loadIssueBranch({ key: 'main/issues', id: data.id, branch: '12-fix', created: false, error: null })
    expect(await made).toMatchObject({ branch: '12-fix', created: false })

    const lost = forgeListsStore.createIssueBranch('main/issues', 12)
    forgeListsStore.disconnected()
    expect(await lost).toMatchObject({ branch: null, error: 'The connection to the devtool closed before the forge answered' })
  })
})

describe('a pull request opened from the devtool', () => {
  it('waits for the answer of its own creation, with the pull request opened before when its fields are set again', async () => {
    const created = forgeListsStore.createPullRequest('main/pulls', INPUT, 7)
    const [[type, data]] = sent as [[string, { id: number }]]
    expect(type).toBe('forgePullRequestCreate')
    expect(data).toMatchObject({ key: 'main/pulls', input: INPUT, number: 7 })

    forgeListsStore.loadPullRequestCreated({ key: 'main/pulls', id: data.id + 1, pullRequest: null, failures: [], error: 'other' })
    forgeListsStore.loadPullRequestCreated({ key: 'main/pulls', id: data.id, pullRequest: { number: 7, url: 'https://example.dev/7' }, failures: ['Reviewers: refused'], error: null })

    expect(await created).toMatchObject({ pullRequest: { number: 7 }, failures: ['Reviewers: refused'] })
  })

  it('tells why when the devtool is not connected, or the connection closes before the answer', async () => {
    ready.value = false
    expect(await forgeListsStore.createPullRequest('main/pulls', INPUT, null)).toMatchObject({ pullRequest: null, error: 'The devtool is not connected' })

    ready.value = true
    const created = forgeListsStore.createPullRequest('main/pulls', INPUT, null)
    forgeListsStore.disconnected()
    expect(await created).toMatchObject({ pullRequest: null, failures: [], error: 'The connection to the devtool closed before the forge answered' })
  })
})

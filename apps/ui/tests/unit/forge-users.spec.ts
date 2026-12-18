import { describe, expect, it, vi } from 'vitest'

const sent: [string, unknown][] = []

vi.mock('@/stores/ws', () => ({ default: { send: (type: string, data: unknown) => sent.push([type, data]) } }))

const { default: forgeListsStore } = await import('@/stores/forge-lists')

describe('the persons asked of the forge', () => {
  it('asks a person once while the answer is awaited, again after a failure, never after an answer', () => {
    forgeListsStore.readUser('main/pulls', 'grace')
    forgeListsStore.readUser('main/pulls', 'grace')
    expect(sent).toEqual([['forgeUserRead', { key: 'main/pulls', username: 'grace' }]])

    forgeListsStore.loadUser({ key: 'main/pulls', username: 'grace', user: null, error: 'unavailable' })
    forgeListsStore.readUser('main/pulls', 'grace')
    expect(sent).toHaveLength(2)

    forgeListsStore.loadUser({ key: 'main/pulls', username: 'grace', user: null, error: null })
    forgeListsStore.readUser('main/pulls', 'grace')
    expect(sent).toHaveLength(2)
    expect(forgeListsStore.userOf('main/pulls', 'grace')).toEqual({ key: 'main/pulls', username: 'grace', user: null, error: null })
  })

  it('asks again a person awaited when the connection closed', () => {
    forgeListsStore.readUser('main/pulls', 'ada')
    forgeListsStore.disconnected()
    forgeListsStore.readUser('main/pulls', 'ada')
    expect(sent.filter(([, data]) => (data as { username: string }).username === 'ada')).toHaveLength(2)
  })
})

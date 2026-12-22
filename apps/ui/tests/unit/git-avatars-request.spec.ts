import { nextTick } from 'vue'
import type { GitAvatar, GitAvatarAuthor } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { requests, avatars } = await vi.hoisted(async () => {
  const { shallowRef } = await import('vue')
  return { requests: [] as { repository: string, authors: GitAvatarAuthor[] }[], avatars: shallowRef<Record<string, Record<string, GitAvatar & { at: number }>>>({}) }
})

vi.mock('@/stores/ws', () => ({ default: { gitAvatarsRead: (repository: string, authors: GitAvatarAuthor[]) => requests.push({ repository, authors }) } }))
vi.mock('@/stores/git', () => ({ default: { avatars } }))

/**
 * Loads the pictures of the authors of a repository afresh.
 * @param repository The identifier of the repository.
 * @returns The pictures and how to ask for more.
 */
async function avatarsOf (repository: string): Promise<ReturnType<(typeof import('@/composables/useGitAvatars'))['useGitAvatars']>> {
  return (await import('@/composables/useGitAvatars')).useGitAvatars(repository)
}

/**
 * Names authors by their emails, each named after the part before its `@`.
 * @param emails The emails.
 * @returns The authors.
 */
function authors (...emails: string[]): GitAvatarAuthor[] {
  return emails.map(email => ({ email, name: email.split('@')[0] }))
}

const stored = new Map<string, string>()

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  requests.length = 0
  avatars.value = {}
  stored.clear()
  /** A storage kept in memory. */
  class MemoryStorage {
    /**
     * Reads a value.
     * @param key The key.
     * @returns The value, null when none is stored.
     */
    getItem (key: string): string | null {
      return stored.get(key) ?? null
    }

    /**
     * Stores a value.
     * @param key The key.
     * @param value The value.
     */
    setItem (key: string, value: string): void {
      stored.set(key, value)
    }

    /**
     * Forgets a value.
     * @param key The key.
     */
    removeItem (key: string): void {
      stored.delete(key)
    }
  }
  const storage = new MemoryStorage()
  vi.stubGlobal('document', { createElement: () => ({}) })
  vi.stubGlobal('Storage', MemoryStorage)
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true, localStorage: storage })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('asking for the pictures of authors', () => {
  it('gathers the authors wanted together, emails in lower case with their names, fifty at most a request, each once', async () => {
    const shop = await avatarsOf('shop')
    shop.want(authors('Ada@example.dev', 'bob@example.dev'))
    shop.want(authors('ada@example.dev', ...Array.from({ length: 60 }, (_, index) => `dev${index}@example.dev`)))
    expect(requests).toEqual([])
    vi.advanceTimersByTime(60)

    expect(requests.map(request => request.authors.length)).toEqual([50, 12])
    expect(requests[0].authors.slice(0, 2)).toEqual([{ email: 'ada@example.dev', name: 'Ada' }, { email: 'bob@example.dev', name: 'bob' }])
    shop.want(authors('ada@example.dev'))
    vi.advanceTimersByTime(60)
    expect(requests).toHaveLength(2)
  })

  it('asks again after a while for an author not answered, never for one answered', async () => {
    const shop = await avatarsOf('shop')
    shop.want(authors('ada@example.dev', 'bob@example.dev'))
    vi.advanceTimersByTime(60)
    avatars.value = { shop: { 'ada@example.dev': { url: null, username: null, at: Date.now() } } }

    vi.advanceTimersByTime(61_000)
    shop.want(authors('ada@example.dev', 'bob@example.dev'))
    vi.advanceTimersByTime(60)
    expect(requests.map(request => request.authors.map(author => author.email))).toEqual([['ada@example.dev', 'bob@example.dev'], ['bob@example.dev']])
  })

  it('keeps the authors read in the browser for a day, shown at once and not asked again, then asked again as one kept without a username, an author without a picture never kept', async () => {
    const now = Date.now()
    stored.set('devtool-git-avatars', JSON.stringify({
      shop: {
        'ada@example.dev': { url: 'https://avatars.example.dev/ada', username: 'ada', at: now - 60_000 },
        'robot@example.dev': { url: 'https://avatars.example.dev/robot', username: null, at: now - 60_000 },
        'old@example.dev': { url: 'https://avatars.example.dev/old', username: 'old', at: now - 2 * 24 * 60 * 60 * 1000 },
        'bad@example.dev': { url: 'http://avatars.example.dev/bad', username: 'bad', at: now },
        'unnamed@example.dev': { url: 'https://avatars.example.dev/unnamed', at: now }
      }
    }))
    const shop = await avatarsOf('shop')
    expect(shop.avatars.value).toMatchObject({ 'ada@example.dev': { url: 'https://avatars.example.dev/ada', username: 'ada' }, 'robot@example.dev': { username: null } })
    expect(Object.keys(shop.avatars.value)).toHaveLength(2)
    shop.want(authors('ada@example.dev', 'robot@example.dev', 'old@example.dev', 'bad@example.dev', 'unnamed@example.dev'))
    vi.advanceTimersByTime(60)
    expect(requests.map(request => request.authors.map(author => author.email))).toEqual([['old@example.dev', 'bad@example.dev', 'unnamed@example.dev']])

    const read = Date.now()
    avatars.value = { shop: { 'bob@example.dev': { url: 'https://avatars.example.dev/bob', username: 'bob', at: read }, 'old@example.dev': { url: 'https://avatars.example.dev/old', username: 'old', at: read }, 'none@example.dev': { url: null, username: 'none', at: read } } }
    await nextTick()
    await nextTick()
    const kept = JSON.parse(stored.get('devtool-git-avatars') ?? '{}') as Record<string, Record<string, GitAvatar & { at: number }>>
    expect(Object.keys(kept.shop).sort()).toEqual(['ada@example.dev', 'bob@example.dev', 'old@example.dev', 'robot@example.dev'])
    expect(kept.shop['bob@example.dev']).toMatchObject({ url: 'https://avatars.example.dev/bob', username: 'bob' })
    expect(kept.shop['old@example.dev'].at).toBeGreaterThanOrEqual(now)
  })

  it('asks again for an author whose answer read in this page is older than a day, an answer read since never dated again', async () => {
    const blog = await avatarsOf('blog')
    const day = 24 * 60 * 60 * 1000
    const old = Date.now() - 2 * day
    avatars.value = { blog: { 'ada@example.dev': { url: 'https://avatars.example.dev/ada', username: 'ada', at: old } } }
    await nextTick()
    expect(blog.avatars.value).toEqual({})
    blog.want(authors('ada@example.dev'))
    vi.advanceTimersByTime(60)
    expect(requests.map(request => request.authors.map(author => author.email))).toEqual([['ada@example.dev']])

    avatars.value = { blog: { ...avatars.value.blog, 'bob@example.dev': { url: 'https://avatars.example.dev/bob', username: 'bob', at: Date.now() } } }
    await nextTick()
    await nextTick()
    const kept = JSON.parse(stored.get('devtool-git-avatars') ?? '{}') as Record<string, Record<string, { url: string | null, at: number }>>
    expect(Object.keys(kept.blog)).toEqual(['bob@example.dev'])
  })
})

import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'devtool-git-ref-visibility'
let stored: Map<string, string>

/**
 * Loads the visibility of the references of a repository, from what the browser keeps.
 * @param repository The identifier of the repository.
 * @returns Its visibility.
 */
async function visibilityOf (repository: string): Promise<ReturnType<(typeof import('@/composables/useGitRefVisibility'))['useGitRefVisibility']>> {
  return (await import('@/composables/useGitRefVisibility')).useGitRefVisibility(repository)
}

beforeEach(() => {
  vi.resetModules()
  stored = new Map()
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
  vi.stubGlobal('document', { createElement: () => ({}) })
  vi.stubGlobal('Storage', MemoryStorage)
  vi.stubGlobal('localStorage', new MemoryStorage())
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true, localStorage })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the references a history hides or shows alone', () => {
  it('hides a whole group by its pattern, a remote by its name, and shows one hidden by a group only with the group', async () => {
    const refs = await visibilityOf('shop')
    refs.setHidden('tag', '*', true)
    refs.setHidden('remote', 'origin/*', true)

    expect(refs.isHidden('tag', 'v1.0')).toBe(true)
    expect(refs.isHiddenByGroup('tag', 'v1.0')).toBe(true)
    expect(refs.isHidden('remote', 'origin/feat/a')).toBe(true)
    expect(refs.isHidden('remote', 'upstream/main')).toBe(false)
    expect(refs.isHidden('local', 'main')).toBe(false)
    refs.setHidden('tag', 'v1.0', false)
    expect(refs.isHidden('tag', 'v1.0')).toBe(true)
    refs.showAll()
    expect(refs.isHidden('tag', 'v1.0')).toBe(false)

    refs.setHidden('remote', 'team/upstream/*', true)
    expect(refs.isHiddenByGroup('remote', 'team/upstream/main')).toBe(true)
    expect(refs.isHidden('remote', 'team/main')).toBe(false)
  })

  it('keeps each repository apart, and forgets a repository that hides and shows alone nothing', async () => {
    const shop = await visibilityOf('shop')
    const blog = await visibilityOf('blog')
    shop.setSolo('local', 'feat', true)
    blog.setHidden('local', 'old', true)

    expect(shop.isSolo('local', 'feat')).toBe(true)
    expect(blog.isSolo('local', 'feat')).toBe(false)
    expect(shop.isHidden('local', 'old')).toBe(false)
    shop.setOwn(true)
    blog.setOwn(true)
    expect(shop.visibility.value.own).toBe(true)
    expect(blog.visibility.value.own).toBe(false)
    shop.leaveSolo()
    expect(shop.visibility.value.own).toBe(false)
    await nextTick()
    expect(JSON.parse(stored.get(KEY) ?? '{}')).toEqual({ blog: { hidden: { local: ['old'], remote: [], tag: [] }, solo: { local: [], remote: [], tag: [] }, own: false } })
  })

  it('reads what the browser keeps malformed as nothing, and leaves out every name git could not take', async () => {
    const spaced = `v${String.fromCharCode(0xa0)}1`
    stored.set(KEY, JSON.stringify({ shop: { hidden: { local: ['--all', 'ok', 7, `a${String.fromCharCode(1)}b`], remote: 'origin/*', tag: ['*', 'a b', 'a:b', spaced] }, solo: { local: ['*', 'feat'], remote: [], tag: [] }, own: 'yes' } }))
    const refs = await visibilityOf('shop')
    expect(refs.visibility.value).toEqual({ hidden: { local: ['ok'], remote: [], tag: ['*', spaced] }, solo: { local: ['feat'], remote: [], tag: [] }, own: false })

    vi.resetModules()
    stored.set(KEY, 'null')
    const empty = await visibilityOf('shop')
    expect(empty.hiddenCount.value).toBe(0)
    empty.setHidden('local', 'main', true)
    expect(empty.isHidden('local', 'main')).toBe(true)
  })
})

import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const { saved, ready } = await vi.hoisted(async () => {
  const { ref, shallowRef } = await import('vue')
  return { saved: shallowRef<unknown[]>([]), ready: ref(true) }
})
vi.mock('@/stores/git', () => ({
  default: {
    saved,
    takeSaved: () => {
      const answers = saved.value
      if (answers.length) {
        saved.value = []
      }
      return answers
    }
  }
}))
vi.mock('@/stores/ws', () => ({ default: { ready } }))

const { draftKey, useGitDrafts } = await import('@/composables/useGitDrafts')

/**
 * Gives the answer of the server to a write of a file of the shop.
 * @param file The path of the file.
 * @param written The fingerprint of the file written, null when refused.
 * @returns The answer.
 */
function answer (file: string, written: string | null): unknown {
  return { repository: 'shop', checkout: '/work/shop', path: file, written }
}

describe('the edits of files not written yet', () => {
  it('keeps the fingerprint the edits started from, takes the one of each file written, and lets them go', async () => {
    const { drafts, saving, keep, drop, startSaving, isWritten } = useGitDrafts()
    const key = draftKey('shop', '/work/shop', 'a.txt')
    const other = draftKey('shop', '/work/shop', 'b.txt')
    expect(key).not.toBe(draftKey('shop', '/work/shop/.worktrees/feat', 'a.txt'))

    keep(key, 'one', 'first')
    keep(key, 'two', 'second')
    expect(drafts.value[key]).toEqual({ text: 'two', written: 'first' })

    startSaving(key, 'two')
    expect(saving.value).toEqual({ [key]: 'two' })
    saved.value = [answer('a.txt', null)]
    await nextTick()
    expect(saving.value).toEqual({})
    expect(drafts.value[key]).toEqual({ text: 'two', written: 'first' })
    expect(isWritten(key)).toBe(false)

    keep(other, 'b', 'b-first')
    startSaving(key, 'two')
    startSaving(other, 'b')
    keep(key, 'three', 'ignored')
    saved.value = [answer('a.txt', 'after'), answer('b.txt', 'b-after')]
    await nextTick()
    expect(saving.value).toEqual({})
    expect(drafts.value[key]).toEqual({ text: 'three', written: 'after' })
    expect(drafts.value[other]).toEqual({ text: 'b', written: 'b-after' })
    expect([isWritten(key), isWritten(other)]).toEqual([false, true])
    keep(key, 'two', 'ignored')
    expect(isWritten(key)).toBe(true)

    drop(key)
    keep(key, 'two', 'again')
    expect(isWritten(key)).toBe(false)

    startSaving(key, 'two')
    ready.value = false
    await nextTick()
    expect(saving.value).toEqual({})
    drop(key)
    expect(drafts.value[key]).toBeUndefined()
  })
})

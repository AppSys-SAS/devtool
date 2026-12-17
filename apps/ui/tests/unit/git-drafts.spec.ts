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
    ready.value = true
    await nextTick()
  })

  it('takes the file read again as the one the edits start from when it holds a write whose answer was lost', async () => {
    const { drafts, keep, startSaving, isWritten, settle } = useGitDrafts()
    const key = draftKey('shop', '/work/shop', 'c.txt')
    keep(key, 'sent', 'first')
    startSaving(key, 'sent')
    ready.value = false
    await nextTick()
    keep(key, 'typed after', 'ignored')

    settle(key, 'sent', 'second')
    expect(drafts.value[key]).toEqual({ text: 'typed after', written: 'second' })
    settle(key, 'other', 'third')
    expect(drafts.value[key]?.written).toBe('second')
    keep(key, 'sent', 'ignored')
    expect(isWritten(key)).toBe(true)

    const lost = draftKey('shop', '/work/shop', 'd.txt')
    keep(lost, 'sent', 'first')
    startSaving(lost, 'sent')
    ready.value = true
    await nextTick()
    ready.value = false
    await nextTick()
    settle(lost, 'not written', 'second')
    expect(drafts.value[lost]).toEqual({ text: 'sent', written: 'first' })
    ready.value = true
    await nextTick()
  })
})

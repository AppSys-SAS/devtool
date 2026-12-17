import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const { saved, ready, gitSaveFile } = await vi.hoisted(async () => {
  const { ref, shallowRef } = await import('vue')
  const { vi: mocks } = await import('vitest')
  return { saved: shallowRef<unknown[]>([]), ready: ref(true), gitSaveFile: mocks.fn() }
})
vi.mock('@/stores/git', () => ({
  default: {
    saved,
    forgetResult: () => undefined,
    takeSaved: () => {
      const answers = saved.value
      if (answers.length) {
        saved.value = []
      }
      return answers
    }
  }
}))
vi.mock('@/stores/ws', () => ({ default: { ready, gitSaveFile } }))

const { draftKey, useGitDrafts } = await import('@/composables/useGitDrafts')

/**
 * Gives the answer of the server to a write of a file of the shop.
 * @param file The path of the file.
 * @param written The fingerprint of the file written, null when refused.
 * @param checkout The folder of the checkout.
 * @returns The answer.
 */
function answer (file: string, written: string | null, checkout = '/work/shop'): unknown {
  return { repository: 'shop', checkout, path: file, written }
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

    const refused = startSaving(key, 'two')
    expect(saving.value).toEqual({ [key]: 'two' })
    saved.value = [answer('a.txt', null)]
    await nextTick()
    await expect(refused).resolves.toBe(false)
    expect(saving.value).toEqual({})
    expect(drafts.value[key]).toEqual({ text: 'two', written: 'first' })
    expect(isWritten(key)).toBe(false)

    keep(other, 'b', 'b-first')
    const both = [startSaving(key, 'two'), startSaving(other, 'b')]
    keep(key, 'three', 'ignored')
    saved.value = [answer('a.txt', 'after'), answer('b.txt', 'b-after')]
    await nextTick()
    await expect(Promise.all(both)).resolves.toEqual([true, true])
    expect(saving.value).toEqual({})
    expect(drafts.value[key]).toEqual({ text: 'three', written: 'after' })
    expect(drafts.value[other]).toEqual({ text: 'b', written: 'b-after' })
    expect([isWritten(key), isWritten(other)]).toEqual([false, true])
    keep(key, 'two', 'ignored')
    expect(isWritten(key)).toBe(true)

    drop(key)
    keep(key, 'two', 'again')
    expect(isWritten(key)).toBe(false)

    const lostWrite = startSaving(key, 'two')
    ready.value = false
    await nextTick()
    await expect(lostWrite).resolves.toBe(false)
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
    void startSaving(key, 'sent')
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
    void startSaving(lost, 'sent')
    ready.value = true
    await nextTick()
    ready.value = false
    await nextTick()
    settle(lost, 'not written', 'second')
    expect(drafts.value[lost]).toEqual({ text: 'sent', written: 'first' })
    ready.value = true
    await nextTick()
  })

  it('writes the edits of files of a checkout, waiting for a write already sent, and tells whether every one was written', async () => {
    const { keep, startSaving, saveDrafts, draftedFiles } = useGitDrafts()
    const store = '/work/store'
    keep(draftKey('shop', store, 'e.txt'), 'e', 'e-first')
    keep(draftKey('shop', store, 'f.txt'), 'f', 'f-first')
    keep(draftKey('shop', '/work/other', 'g.txt'), 'g', 'g-first')
    expect(draftedFiles('shop', store).sort()).toEqual(['e.txt', 'f.txt'])

    const sent = startSaving(draftKey('shop', store, 'f.txt'), 'f')
    gitSaveFile.mockClear()
    const all = saveDrafts('shop', store, ['e.txt', 'f.txt'])
    await vi.waitFor(() => expect(gitSaveFile.mock.calls).toEqual([['shop', store, 'e.txt', 'e', 'e-first']]))
    saved.value = [answer('f.txt', null, store)]
    await nextTick()
    await expect(sent).resolves.toBe(false)
    expect(gitSaveFile).toHaveBeenCalledTimes(1)
    saved.value = [answer('e.txt', 'e-after', store)]
    await nextTick()
    await vi.waitFor(() => expect(gitSaveFile.mock.calls[1]).toEqual(['shop', store, 'f.txt', 'f', 'f-first']))
    saved.value = [answer('f.txt', null, store)]
    await nextTick()
    await expect(all).resolves.toBe(false)

    const again = saveDrafts('shop', store, ['f.txt'])
    saved.value = [answer('f.txt', 'f-after', store)]
    await nextTick()
    await expect(again).resolves.toBe(true)

    keep(draftKey('shop', store, 'e.txt'), 'e typed after', 'ignored')
    const running = startSaving(draftKey('shop', store, 'e.txt'), 'e')
    keep(draftKey('shop', store, 'e.txt'), 'e typed later', 'ignored')
    gitSaveFile.mockClear()
    const latest = saveDrafts('shop', store, ['e.txt'])
    expect(gitSaveFile).not.toHaveBeenCalled()
    saved.value = [answer('e.txt', 'e-second', store)]
    await nextTick()
    await expect(running).resolves.toBe(true)
    await vi.waitFor(() => expect(gitSaveFile.mock.calls).toEqual([['shop', store, 'e.txt', 'e typed later', 'e-second']]))
    saved.value = [answer('e.txt', 'e-third', store)]
    await nextTick()
    await expect(latest).resolves.toBe(true)

    const sentFirst = startSaving(draftKey('shop', store, 'e.txt'), 'e typed later')
    keep(draftKey('shop', store, 'e.txt'), 'e typed last', 'ignored')
    gitSaveFile.mockClear()
    const together = [saveDrafts('shop', store, ['e.txt']), saveDrafts('shop', store, ['e.txt'])]
    saved.value = [answer('e.txt', 'e-fourth', store)]
    await nextTick()
    await expect(sentFirst).resolves.toBe(true)
    await vi.waitFor(() => expect(gitSaveFile.mock.calls).toEqual([['shop', store, 'e.txt', 'e typed last', 'e-fourth']]))
    saved.value = [answer('e.txt', 'e-fifth', store)]
    await nextTick()
    await expect(Promise.all(together)).resolves.toEqual([true, true])
    expect(gitSaveFile).toHaveBeenCalledTimes(1)

    ready.value = false
    await nextTick()
    gitSaveFile.mockClear()
    await expect(saveDrafts('shop', store, ['e.txt'])).resolves.toBe(false)
    expect(gitSaveFile).not.toHaveBeenCalled()
    ready.value = true
    await nextTick()
  })
})

import { describe, expect, it } from 'vitest'
import { useConfirm } from '@/composables/useConfirm'

const QUESTION = { title: 'Close?', body: 'It closes.', confirmLabel: 'Close' }

describe('a confirmation', () => {
  it('answers yes from its button, even when the click closes the dialog before confirming', async () => {
    const { asked, open, confirm, accept } = useConfirm()

    const answer = confirm(QUESTION)
    expect(asked.value).toEqual(QUESTION)
    expect(open.value).toBe(true)
    open.value = false
    accept()

    expect(await answer).toBe(true)
    expect(open.value).toBe(false)
  })

  it('answers no when the dialog closes without confirming, and when another question replaces it', async () => {
    const { open, confirm } = useConfirm()

    const closed = confirm(QUESTION)
    open.value = false
    expect(await closed).toBe(false)
    expect(open.value).toBe(false)

    const replaced = confirm(QUESTION)
    const next = confirm({ ...QUESTION, title: 'Lock?' })
    expect(await replaced).toBe(false)
    open.value = false
    expect(await next).toBe(false)
  })
})

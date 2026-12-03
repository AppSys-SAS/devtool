import { describe, expect, it } from 'vitest'
import { replaceEmojiShortcodes } from '@/lib/emoji'

describe('replaceEmojiShortcodes', () => {
  it.each([
    [':book:', '📖'],
    ['Done :white_check_mark: and shipped', 'Done ✅ and shipped'],
    [':tada::tada:', '🎉🎉'],
    ['::book::', ':📖:'],
    ['(:rocket:)', '(🚀)'],
    [':+1: :-1: :t-rex:', '👍 👎 🦖'],
    ['line\n:warning:\n', 'line\n⚠️\n']
  ])('replaces the shortcodes of %j', (text, expected) => {
    expect(replaceEmojiShortcodes(text)).toBe(expected)
  })

  it.each([
    ':not_an_emoji:',
    ':constructor: :__proto__: :toString: :hasOwnProperty:',
    'at 10:100:30',
    'word:smile: and :smile:word',
    'é:book: and :book:1',
    ':BOOK:',
    'book: and :book'
  ])('leaves %j as it is', text => {
    expect(replaceEmojiShortcodes(text)).toBe(text)
  })
})

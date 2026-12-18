import { describe, expect, it } from 'vitest'
import { insertTemplate } from '@/lib/forge-insert'

/**
 * Writes a template in a text and marks what is chosen afterwards with brackets.
 * @param text The text, `|` standing for the caret or `[` and `]` for the text chosen.
 * @param template The template.
 * @param fill How the text chosen fills it.
 * @returns The text written, `|` for the caret or `[` and `]` around what is chosen.
 */
function written (text: string, template: string, fill?: Parameters<typeof insertTemplate>[4]): string {
  const start = text.includes('|') ? text.indexOf('|') : text.indexOf('[')
  const plain = text.replace(/[|[\]]/g, '')
  const end = text.includes('|') ? start : text.indexOf(']') - 1
  const result = insertTemplate(plain, start, end, template, fill)
  return result.selectionStart === result.selectionEnd
    ? `${result.text.slice(0, result.selectionStart)}|${result.text.slice(result.selectionStart)}`
    : `${result.text.slice(0, result.selectionStart)}[${result.text.slice(result.selectionStart, result.selectionEnd)}]${result.text.slice(result.selectionEnd)}`
}

describe('a template of Markdown written in a text', () => {
  it('writes a block at the start without a blank line before it', () => {
    expect(written('|', '```\n{}\n```\n')).toBe('```\n|\n```\n')
  })

  it('starts a block after a blank line when text comes before it, whatever ends that text', () => {
    expect(written('Intro|', '---\n\n{}')).toBe('Intro\n\n---\n\n|')
    expect(written('Intro\n|', '---\n\n{}')).toBe('Intro\n\n---\n\n|')
    expect(written('Intro\n\n|', '---\n\n{}')).toBe('Intro\n\n---\n\n|')
    expect(written('Intro|', '\n| Header |\n| ------ |\n| {} |\n')).toBe('Intro\n\n| Header |\n| ------ |\n| | |\n')
  })

  it('ends the line of a block when text follows it', () => {
    expect(written('|after', '```\n{}\n```')).toBe('```\n|\n```\nafter')
    expect(written('|\nafter', '```\n{}\n```')).toBe('```\n|\n```\nafter')
  })

  it('writes the text chosen in place of its mark, chosen afterwards', () => {
    expect(written('a [code] b', '`{}`')).toBe('a `[code]` b')
  })

  it('takes the last mark for the text chosen, keeping the code of a suggestion holding one', () => {
    expect(written('|', '```suggestion\nconst a = {}\n```\n{}')).toBe('```suggestion\nconst a = {}\n```\n|')
  })

  it('writes a template without a mark whole, the text chosen after it', () => {
    expect(written('a |', '---')).toBe('a ---|')
    expect(written('a [xy] b', '---')).toBe('a ---[xy] b')
  })

  it('writes and chooses a placeholder when no text is chosen, each line of the text chosen prefixed', () => {
    expect(written('|', '> [!NOTE]\n{}\n', { lines: '> ', placeholder: 'Note' })).toBe('> [!NOTE]\n> [Note]\n')
    expect(written('[one\ntwo]', '> [!NOTE]\n{}\n', { lines: '> ', placeholder: 'Note' })).toBe('> [!NOTE]\n> [one\n> two]\n')
  })
})

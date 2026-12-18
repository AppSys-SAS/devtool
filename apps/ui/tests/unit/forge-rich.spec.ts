import { describe, expect, it } from 'vitest'
import { getSchema, type JSONContent } from '@tiptap/core'
import { MarkdownManager } from '@tiptap/markdown'
import { forgeRichExtensions, isForgeReference, markdownSegments, writeMarkdown } from '@/lib/forge-rich'

const markdown = new MarkdownManager({ extensions: forgeRichExtensions('Write'), markedOptions: { gfm: true } })

/**
 * Reads a text in Markdown into the rich editor, then writes it back.
 * @param text The text.
 * @returns The text written back.
 */
function roundTrip (text: string): string {
  return markdown.serialize(markdown.parse(text)).trim()
}

describe('the Markdown of the rich editor', () => {
  it.each([
    ['labels, milestones, issues, merge requests and people', 'See ~bug, ~"code::to-review", %v2, %"Sprint 3", #12, !34 and @ada.'],
    ['a block of details', '<details>\n<summary>More</summary>\n\nInside\n\n</details>'],
    ['an HTML comment', '<!-- hidden -->'],
    ['an HTML element over blank lines', '<blockquote>\nFirst line\n\n</blockquote>\n\nAfter'],
    ['a quote holding details and Markdown', '<blockquote>\nIntro\n<p>\n<details>\n<summary>More</summary>\n\n- `a`\n- `b`\n\n</details>\n</p>\n</blockquote>'],
    ['HTML inside a line', 'Press <kbd>Ctrl</kbd> now'],
    ['a multiline quote of GitLab', '>>>\nQuoted\n\nstill quoted\n>>>'],
    ['a table of contents of GitLab', '[[_TOC_]]'],
    ['a block of math', '$$\na^2 + b_1\n$$'],
    ['math of GitLab inside a line', 'Area $`\\pi r^2`$ here'],
    ['math of GitHub inside a line', 'Area $a_1 * b_2$ here'],
    ['a task list', '- [ ] todo\n- [x] done'],
    ['a suggestion', '```suggestion:-0+0\nconst a = 1\n```'],
    ['an alert', '> [!NOTE]\n> Read this first'],
    ['a link whose text looks like an alert', 'See [!Note](https://example.dev) here'],
    ['a diagram', '```mermaid\ngraph TD;\n    A-->B;\n```'],
    ['a horizontal rule', 'Above\n\n---\n\nBelow']
  ])('keeps %s as written', (_name, text) => {
    expect(roundTrip(text)).toBe(text)
  })

  it('reads the kind of an alert as one piece to choose, written back as it was typed', () => {
    const quote = markdown.parse('> [!warning]\n> Careful').content?.[0]
    expect(quote?.content?.[0]?.content?.[0]).toEqual({ type: 'forgeAlertKind', attrs: { kind: 'warning' } })
    expect(roundTrip('> [!warning]\n> Careful')).toBe('> [!warning]\n> Careful')
  })

  it('keeps details with attributes as written', () => {
    expect(roundTrip('<details open>\n<summary>S</summary>\n\nbody\n\n</details>')).toBe('<details open>\n<summary>S</summary>\n\nbody\n\n</details>')
  })

  it('leaves dollars that are not math as text', () => {
    expect(roundTrip('Costs $5 and $10')).toBe('Costs $5 and $10')
  })

  describe('written back by blocks', () => {
    const schema = getSchema(forgeRichExtensions('Write'))
    const text = [
      'Use snake_case and https://example.dev/a_b_c here.',
      '',
      '* first',
      '* second',
      '',
      '1) one',
      '',
      'line\\',
      'next',
      '',
      '<details open>',
      '<summary>S</summary>',
      '',
      'body',
      '',
      '</details>',
      '',
      '    indented code',
      '',
      'Last paragraph.',
      ''
    ].join('\n')

    /**
     * Reads a text into the rich editor as the editor holds it.
     * @param markdownText The text.
     * @returns The content of the editor.
     */
    function read (markdownText: string): JSONContent {
      return schema.nodeFromJSON(markdown.parse(markdownText)).toJSON() as JSONContent
    }

    it('writes a text left alone exactly as it was', () => {
      const written = markdownSegments(markdown, schema, text)
      expect(writeMarkdown(markdown, read(text), written)).toBe(text)
    })

    it('writes again only the block the person changed', () => {
      const written = markdownSegments(markdown, schema, text)
      const doc = read(text)
      const last = doc.content?.at(-1)
      if (last?.content?.[0]) {
        last.content[0].text = 'Changed paragraph.'
      }
      expect(writeMarkdown(markdown, doc, written)).toBe(text.replace('Last paragraph.', 'Changed paragraph.'))
    })
  })

  it('tells a whole reference from other text', () => {
    expect(['~bug', '~"a b"', '%v2', '#12', '!34', '@ada.lovelace'].map(isForgeReference)).toEqual([true, true, true, true, true, true])
    expect(['~', '#', 'bug', '#12 and', ':smile:'].map(isForgeReference)).toEqual([false, false, false, false, false])
  })
})

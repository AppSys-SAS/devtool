import { describe, expect, it } from 'vitest'
import MarkdownIt from 'markdown-it'
import { markdownAlerts } from '@/lib/markdown-alerts'

const markdown = new MarkdownIt()
markdown.core.ruler.after('inline', 'alerts', markdownAlerts)

describe('the alerts of a Markdown text', () => {
  it('writes an alert as the forges render it, its marker followed by its text', () => {
    expect(markdown.render('> [!WARNING]\n> Careful')).toBe('<div class="markdown-alert markdown-alert-warning">\n<p class="markdown-alert-title">Warning</p>\n<p>Careful</p>\n</div>\n')
  })

  it('leaves no empty paragraph when the marker is alone on its line', () => {
    expect(markdown.render('> [!note]\n>\n> Read this')).toBe('<div class="markdown-alert markdown-alert-note">\n<p class="markdown-alert-title">Note</p>\n<p>Read this</p>\n</div>\n')
    expect(markdown.render('> [!TIP]')).toBe('<div class="markdown-alert markdown-alert-tip">\n<p class="markdown-alert-title">Tip</p>\n</div>\n')
    expect(markdown.render('> [!NOTE]  \n> Read this')).toBe('<div class="markdown-alert markdown-alert-note">\n<p class="markdown-alert-title">Note</p>\n<p>Read this</p>\n</div>\n')
  })

  it('closes the alert itself, a quote inside it kept as a quote', () => {
    expect(markdown.render('> [!CAUTION]\n> Before\n> > Inner\n\nAfter')).toBe('<div class="markdown-alert markdown-alert-caution">\n<p class="markdown-alert-title">Caution</p>\n<p>Before</p>\n<blockquote>\n<p>Inner</p>\n</blockquote>\n</div>\n<p>After</p>\n')
  })

  it('keeps a quote without a marker as a quote', () => {
    expect(markdown.render('> [!UNKNOWN] text')).toBe('<blockquote>\n<p>[!UNKNOWN] text</p>\n</blockquote>\n')
  })
})

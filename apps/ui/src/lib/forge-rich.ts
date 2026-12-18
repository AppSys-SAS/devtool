import { type AnyExtension, type Attribute, type JSONContent, type MarkdownLexerConfiguration, type MarkdownParseHelpers, type MarkdownRendererHelpers, type MarkdownToken, generateJSON, mergeAttributes, Node, type NodeViewRenderer } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import { Markdown, type MarkdownManager } from '@tiptap/markdown'
import type { Schema } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'

/** A reference of a forge at the start of a text: a label, a milestone, an issue, a merge request or a person. */
const REFERENCE = /^(?:~"[^"\n]+"|~[\w.:/-]*\w|%"[^"\n]+"|%[\w.-]*\w|[#!]\d+|@\w(?:[\w.-]*\w)?)/

/** The characters starting a reference of a forge. */
const REFERENCE_START = /[~%#!@]/

/**
 * A block kept as it was written, because Markdown would write it again otherwise: an HTML comment, an HTML element up
 * to its closing tag, blank lines included, else a line starting an HTML block and the lines up to the next blank line,
 * a multiline quote of GitLab (`>>>`), a table of contents (`[[_TOC_]]`, `[TOC]`) or a block of math (`$$`).
 */
const RAW_BLOCK = /^(?:<!--[\s\S]*?-->[^\n]*|<(?!details>)([a-zA-Z][\w-]*)\b[^\n]*?(?:\n[\s\S]*?)?<\/\1>[^\n]*|<\/?(?!details>)[a-zA-Z][^\n]*(?:\n(?![ \t]*\n)[^\n]*)*|>>>[^\n]*\n[\s\S]*?\n>>>[ \t]*|\[\[_TOC_\]\][ \t]*|\[TOC\][ \t]*|\$\$[\s\S]*?\$\$[ \t]*)(?:\n|$)/

/**
 * The HTML elements wrapping Markdown that the rich editor edits as their content when written without attributes, as
 * the forges render the Markdown inside them: a quote, a paragraph or a division.
 */
const HTML_WRAPPERS = new Set(['blockquote', 'p', 'div'])

/** Where a block kept as it was written may start: at the start of a line. */
const RAW_BLOCK_START = /(^|\n)(?:<(?:!--|\/?[a-zA-Z])|>>>|\[\[_TOC_\]\]|\[TOC\]|\$\$)/

/** A piece of a line kept as it was written: an HTML comment or tag, or math (`` $`x`$ `` of GitLab, `$x$` of GitHub). */
const RAW_INLINE = /^(?:<!--[\s\S]*?-->|<\/?[a-zA-Z][^>\n]*>|\$`[^`\n]+`\$|\$(?![\s$])[^$\n]*[^\s$\\]\$|\$[^\s$]\$)/

/** The kinds of alert both forges render, by the word of their marker. */
export const ALERT_KINDS = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as const

/** The marker of the kind of an alert (`[!NOTE]`), not the text of a link. */
const ALERT_MARK = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?![([])/i

/** A block of details: its summary, then its content in Markdown. */
const DETAILS = /^<details>\s*\n?<summary>([\s\S]*?)<\/summary>\s*\n([\s\S]*?)\n?<\/details>[^\n]*(?:\n|$)/

/**
 * Tells whether a text is one whole reference of a forge, kept as one piece of the text in the rich editor.
 * @param text The text.
 * @returns Whether it is.
 */
export function isForgeReference (text: string): boolean {
  return REFERENCE.exec(text)?.[0] === text
}

/**
 * Tells whether the text before a place ends a word, a reference only starting after a space or at the start.
 * @param tokens The tokens read before the place in the line.
 * @returns Whether a reference may start there.
 */
function atWordStart (tokens: MarkdownToken[]): boolean {
  const before = tokens.at(-1)
  return !before || !/[^\s([{]$/.test(before.raw ?? '')
}

/**
 * A reference of a forge (`~label`, `~"scoped::label"`, `%milestone`, `#12`, `!12`, `@person`), kept whole as one piece
 * of the text and written back exactly as it was typed.
 */
export const ForgeReference = Node.create({
  name: 'forgeReference',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes () {
    return { text: { default: '' } }
  },

  parseHTML () {
    return [{ tag: 'span[data-forge-reference]', getAttrs: element => ({ text: element.getAttribute('data-forge-reference') ?? '' }) }]
  },

  renderHTML ({ node }) {
    return ['span', { 'data-forge-reference': node.attrs.text as string, 'class': 'forge-rich-reference' }, node.attrs.text as string]
  },

  renderText ({ node }) {
    return node.attrs.text as string
  },

  markdownTokenizer: {
    name: 'forgeReference',
    level: 'inline',
    start: (source: string) => source.search(REFERENCE_START),
    tokenize: (source: string, tokens: MarkdownToken[]) => {
      const found = atWordStart(tokens) ? REFERENCE.exec(source) : null
      return found ? { type: 'forgeReference', raw: found[0], text: found[0] } : undefined
    }
  },

  parseMarkdown: (token: MarkdownToken) => ({ type: 'forgeReference', attrs: { text: token.text ?? '' } }),

  renderMarkdown: (node: JSONContent) => String(node.attrs?.text ?? '')
})

/** A block of details with its summary, its content edited as the rest of the text. */
export const ForgeDetails = Node.create({
  name: 'forgeDetails',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes () {
    return { summary: { default: 'Details' } }
  },

  parseHTML () {
    return [{ tag: 'details', getAttrs: element => ({ summary: element.querySelector('summary')?.textContent ?? 'Details' }), contentElement: 'div' }]
  },

  renderHTML ({ node }) {
    return ['details', { open: '', class: 'forge-rich-details' }, ['summary', { contenteditable: 'false' }, node.attrs.summary as string], ['div', 0]]
  },

  markdownTokenizer: {
    name: 'forgeDetails',
    level: 'block',
    start: (source: string) => source.indexOf('<details>'),
    tokenize: (source: string, _tokens: MarkdownToken[], lexer: MarkdownLexerConfiguration) => {
      const found = DETAILS.exec(source)
      return found ? { type: 'forgeDetails', raw: found[0], summary: found[1].trim(), tokens: lexer.blockTokens(found[2].trim()) } : undefined
    }
  },

  parseMarkdown: (token: MarkdownToken, helpers: MarkdownParseHelpers) => ({
    type: 'forgeDetails',
    attrs: { summary: String(token.summary ?? 'Details') },
    content: helpers.parseChildren(token.tokens ?? [])
  }),

  renderMarkdown: (node: JSONContent, helpers: MarkdownRendererHelpers) =>
    `<details>\n<summary>${String(node.attrs?.summary ?? '')}</summary>\n\n${helpers.renderChildren(node.content ?? [], '\n\n')}\n\n</details>`
})

/** A block kept as it was written, such as raw HTML or the multiline quotes of GitLab, shown as its text. */
export const ForgeRawBlock = Node.create({
  name: 'forgeRawBlock',
  group: 'block',
  atom: true,

  addAttributes () {
    return { raw: { default: '' } }
  },

  parseHTML () {
    return [{ tag: 'pre[data-forge-raw]', getAttrs: element => ({ raw: element.textContent }) }]
  },

  renderHTML ({ node }) {
    return ['pre', { 'data-forge-raw': '', 'class': 'forge-rich-raw' }, node.attrs.raw as string]
  },

  markdownTokenizer: {
    name: 'forgeRawBlock',
    level: 'block',
    start: (source: string) => {
      const found = RAW_BLOCK_START.exec(source)
      return found ? found.index + found[1].length : -1
    },
    tokenize: (source: string, _tokens: MarkdownToken[], lexer: MarkdownLexerConfiguration) => {
      const found = RAW_BLOCK.exec(source)
      if (!found) {
        return undefined
      }
      const text = found[0].replace(/\n$/, '')
      const wrapper = found[1]?.toLowerCase()
      const inner = wrapper && HTML_WRAPPERS.has(wrapper) ? new RegExp(String.raw`^<${wrapper}>([\s\S]*)</${wrapper}>[ \t]*$`, 'i').exec(text)?.[1] : undefined
      return inner === undefined
        ? { type: 'forgeRawBlock', raw: found[0], text }
        : { type: 'forgeRawBlock', raw: found[0], text, wrapper, tokens: lexer.blockTokens(inner.trim()) }
    }
  },

  parseMarkdown: (token: MarkdownToken) => ({ type: 'forgeRawBlock', attrs: { raw: token.text ?? '' } }),

  renderMarkdown: (node: JSONContent) => String(node.attrs?.raw ?? '')
})

/** The kind of an alert at the start of a quote (`[!NOTE]`), written back as it was typed. */
export const ForgeAlertKind = Node.create({
  name: 'forgeAlertKind',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes () {
    return { kind: { default: 'NOTE' } }
  },

  parseHTML () {
    return [{
      tag: 'span[data-alert-kind]',
      getAttrs: element => {
        const kind = element.getAttribute('data-alert-kind') ?? ''
        return ALERT_MARK.test(`[!${kind}]`) ? { kind } : false
      }
    }]
  },

  renderHTML ({ node }) {
    return ['span', { 'data-alert-kind': String(node.attrs.kind).toUpperCase(), 'class': 'forge-rich-alert-kind' }, `[!${String(node.attrs.kind)}]`]
  },

  renderText ({ node }) {
    return `[!${String(node.attrs.kind)}]`
  },

  markdownTokenizer: {
    name: 'forgeAlertKind',
    level: 'inline',
    start: (source: string) => source.indexOf('[!'),
    tokenize: (source: string) => {
      const found = ALERT_MARK.exec(source)
      return found ? { type: 'forgeAlertKind', raw: found[0], text: found[1] } : undefined
    }
  },

  parseMarkdown: (token: MarkdownToken) => ({ type: 'forgeAlertKind', attrs: { kind: token.text ?? 'NOTE' } }),

  renderMarkdown: (node: JSONContent) => `[!${String(node.attrs?.kind ?? 'NOTE')}]`
})

/** A piece of a line kept as it was written, such as an HTML tag or math, shown as its text. */
export const ForgeRawInline = Node.create({
  name: 'forgeRawInline',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes () {
    return { raw: { default: '' } }
  },

  parseHTML () {
    return [{ tag: 'code[data-forge-raw]', getAttrs: element => ({ raw: element.textContent }) }]
  },

  renderHTML ({ node }) {
    return ['code', { 'data-forge-raw': '', 'class': 'forge-rich-raw' }, node.attrs.raw as string]
  },

  renderText ({ node }) {
    return node.attrs.raw as string
  },

  markdownTokenizer: {
    name: 'forgeRawInline',
    level: 'inline',
    start: (source: string) => source.search(/<(?:!--|\/?[a-zA-Z])|\$/),
    tokenize: (source: string) => {
      const found = RAW_INLINE.exec(source)
      return found ? { type: 'forgeRawInline', raw: found[0], text: found[0] } : undefined
    }
  },

  parseMarkdown: (token: MarkdownToken) => ({ type: 'forgeRawInline', attrs: { raw: token.text ?? '' } }),

  renderMarkdown: (node: JSONContent) => String(node.attrs?.raw ?? '')
})

/** How the rich editor shows what it keeps as written: images from where they are served, HTML as it is rendered. */
export interface ForgeRichDisplay {
  /**
   * Gives the address an image is shown from, the address written in the text being kept.
   * @param src The address written in the text.
   * @returns The address shown.
   */
  imageAddress: (src: string) => string
  /**
   * Renders raw HTML kept in the text as it is shown, sanitized.
   * @param html The HTML written in the text.
   * @returns The HTML shown.
   */
  html: (html: string) => string
  /** Shows the kind of an alert, to choose it among the others; none shows its marker as written. */
  alertKind?: NodeViewRenderer
}

/** The HTML elements the rich editor edits as its own content, nothing of them lost once written back in Markdown. */
const EDITABLE_TAGS = new Set(['blockquote', 'p', 'br', 'strong', 'b', 'em', 'i', 's', 'del', 'code', 'pre', 'ul', 'ol', 'li', 'a', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'])

/** The attributes of those elements the rich editor keeps. */
const EDITABLE_ATTRIBUTES = new Set(['href', 'src', 'alt', 'title'])

/**
 * Tells whether a block of HTML is made only of elements and attributes the rich editor edits as its own content.
 * @param html The HTML.
 * @returns Whether it is.
 */
function editableHtml (html: string): boolean {
  const tags = [...html.matchAll(/<\/?([a-zA-Z][\w-]*)([^>]*)>/g)]
  return !html.includes('<!--') && tags.length > 0 && tags.every(([, name, attributes]) =>
    EDITABLE_TAGS.has(name.toLowerCase()) && [...attributes.matchAll(/([\w-]+)\s*=/g)].every(([, attribute]) => EDITABLE_ATTRIBUTES.has(attribute.toLowerCase())))
}

/**
 * Shows a piece of the text kept as it was written: HTML rendered as the forge shows it, anything else, an HTML comment
 * included, as its text.
 * @param inline Whether it sits inside a line.
 * @param display How HTML is rendered, none to show it as its text.
 * @returns The node view.
 */
function rawView (inline: boolean, display: ForgeRichDisplay | null): NodeViewRenderer {
  return ({ node }) => {
    const raw = String(node.attrs.raw ?? '')
    const dom = document.createElement(inline ? 'span' : 'div')
    dom.contentEditable = 'false'
    if (display && /^<(?!!--)/.test(raw.trim())) {
      dom.className = 'forge-rich-html'
      dom.dataset.forgeRaw = raw
      dom.innerHTML = display.html(raw)
    } else {
      dom.className = 'forge-rich-raw'
      dom.textContent = raw
    }
    return { dom }
  }
}

/**
 * Gives the extensions of the rich editor of the texts of forges: GitHub Flavored Markdown read and written, tables,
 * task lists, images, and the references, details, raw HTML, math and GitLab quotes of forges kept as they were written.
 * @param placeholder What the empty editor invites to write.
 * @param display How images and raw HTML are shown, none to show them as written.
 * @returns The extensions.
 */
export function forgeRichExtensions (placeholder: string, display: ForgeRichDisplay | null = null): AnyExtension[] {
  const extensions: AnyExtension[] = [
    StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
    TableKit,
    TaskList,
    TaskItem.configure({ nested: true }),
    Image.extend({
      addAttributes () {
        const inherited: Record<string, Attribute> = this.parent?.() ?? {}
        return { ...inherited, src: { ...inherited.src, parseHTML: (element: HTMLElement) => element.getAttribute('data-forge-src') ?? element.getAttribute('src') } }
      },

      renderHTML ({ HTMLAttributes }) {
        const src = String(HTMLAttributes.src ?? '')
        return ['img', mergeAttributes(HTMLAttributes, { 'src': display ? display.imageAddress(src) : src, 'data-forge-src': src })]
      }
    }),
    ForgeReference,
    ForgeDetails,
    ForgeRawBlock.extend({
      addNodeView: () => rawView(false, display),
      parseMarkdown: (token: MarkdownToken, helpers: MarkdownParseHelpers) => {
        const raw = String(token.text ?? '')
        if (display && token.wrapper && Array.isArray(token.tokens)) {
          const inner = helpers.parseChildren(token.tokens)
          const content = inner.length ? inner : [{ type: 'paragraph' }]
          return token.wrapper === 'blockquote' ? { type: 'blockquote', content } : content
        }
        const content = display && editableHtml(raw) ? (generateJSON(raw, extensions) as JSONContent).content : undefined
        return content?.length ? content : { type: 'forgeRawBlock', attrs: { raw } }
      }
    }),
    ForgeRawInline.extend({ addNodeView: () => rawView(true, display) }),
    ForgeAlertKind.extend({ addNodeView: () => display?.alertKind ?? null }),
    Placeholder.configure({ placeholder }),
    Markdown.configure({ markedOptions: { gfm: true } })
  ]
  return extensions
}

/** The levels of heading the style of a block may take in the composer, from 1, the biggest. */
export const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const

/** A block of a text in Markdown as it was written, with the blocks of the rich editor it reads as. */
export interface MarkdownSegment {
  /** The blocks it reads as, each as JSON. */
  nodes: string[]
  /** Its text as it was written, with the blank lines after it. */
  raw: string
}

/**
 * Splits a text in Markdown in the blocks it was written as, each with the blocks of the rich editor it reads as, so
 * that the blocks the person did not change are written back exactly as they were.
 * @param manager The Markdown of the rich editor.
 * @param schema The schema of the rich editor, giving the blocks as the editor holds them.
 * @param markdown The text.
 * @returns The text before the first block, and the blocks.
 */
export function markdownSegments (manager: MarkdownManager, schema: Schema, markdown: string): { lead: string, segments: MarkdownSegment[] } {
  let lead = ''
  const segments: MarkdownSegment[] = []
  for (const token of manager.instance.lexer(markdown)) {
    const last = segments.at(-1)
    if (token.type === 'space') {
      if (last) {
        last.raw += token.raw
      } else {
        lead += token.raw
      }
      continue
    }
    const nodes = (manager.parse(token.raw.replace(/\n+$/, '')).content ?? []).map(node => JSON.stringify(schema.nodeFromJSON(node).toJSON()))
    segments.push({ nodes, raw: token.raw })
  }
  return { lead, segments }
}

/**
 * Writes the content of the rich editor in Markdown: each block the person did not change exactly as it was written,
 * the others as the editor writes them.
 * @param manager The Markdown of the rich editor.
 * @param doc The content of the rich editor.
 * @param written The text the content was read from, split in its blocks.
 * @returns The text.
 */
export function writeMarkdown (manager: MarkdownManager, doc: JSONContent, written: { lead: string, segments: MarkdownSegment[] }): string {
  const nodes = (doc.content ?? []).map(node => JSON.stringify(node))
  const used = new Set<number>()
  let text = written.lead
  let index = 0
  let rewritten = false
  while (index < nodes.length) {
    const found = written.segments.findIndex((segment, place) => !used.has(place) && segment.nodes.length > 0 && segment.nodes.every((node, offset) => nodes[index + offset] === node))
    if (found !== -1) {
      used.add(found)
      text += written.segments[found].raw
      index += written.segments[found].nodes.length
      continue
    }
    const block = manager.serialize({ type: 'doc', content: [doc.content?.[index] ?? {}] }).replace(/\n+$/, '')
    text = `${text.trim() ? text.replace(/\n*$/, '\n\n') : text}${block}\n\n`
    index += 1
    rewritten = true
  }
  return rewritten ? text.replace(/\n{2,}$/, '\n') : text
}

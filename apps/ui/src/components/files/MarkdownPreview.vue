<script setup lang="ts">
import { computed, ref } from 'vue'
import { computedAsync } from '@vueuse/core'
import MarkdownIt from 'markdown-it'
import { type ForgeSuggestion, splitFrontMatter } from '@appsys-sas/devtool-shared'
import { replaceEmojiShortcodes } from '@/lib/emoji'
import type { EditorTheme } from '@/lib/palettes'
import { markdownAlerts } from '@/lib/markdown-alerts'
import { markdownTasks, TASK_BOXES } from '@/lib/markdown-tasks'
import { drawMermaid } from '@/lib/mermaid'
import { adoptForgeHtml, purify, showSuggestions } from '@/lib/sanitize'
import appearanceStore from '@/stores/appearance'

const props = defineProps<{
  /** The Markdown text, its HTML kept once sanitized, its task lists shown as checkboxes, its alerts as callouts, its emoji shortcodes as emoji and its YAML front matter left out. */
  source: string
  /** HTML a forge rendered, shown in place of the Markdown text once sanitized. */
  html?: string
  /** The address the links and images of the HTML of a forge are relative to. */
  baseUrl?: string
  /** The address of the devtool serving each file uploaded to the forge, by its path among the uploads, `<secret>/<name>`. */
  media?: Record<string, string>
  /** Whether the text sits inside a block that gives its own margins, as a comment. */
  compact?: boolean
  /** The changes of the code suggestions of the HTML of a forge, drawn in place of their new lines alone. */
  suggestions?: readonly Pick<ForgeSuggestion, 'from' | 'to'>[]
  /**
   * Saves a task checked or unchecked, given its place among the tasks, whether it is done and how many tasks show, and
   * tells whether it was saved; the tasks are read-only without it.
   */
  check?: (index: number, checked: boolean, total: number) => Promise<boolean>
}>()

const markdown = new MarkdownIt({ html: true, linkify: true })
markdown.core.ruler.after('inline', 'task-lists', markdownTasks)
markdown.core.ruler.after('inline', 'alerts', markdownAlerts)

/** The languages whose tokens come from a language service started by an editor, colored with a close grammar. */
const COLORIZED_AS: Record<string, string> = { json: 'javascript' }

/**
 * Tells whether an element shows code or a URL, whose shortcodes are kept as written.
 * @param element The element.
 * @returns Whether the shortcodes of its text are kept.
 */
function keepsShortcodes (element: Element): boolean {
  return element.matches('code, pre, kbd, samp, tt')
    || (element.matches('a') && element.textContent === markdown.normalizeLinkText(element.getAttribute('href') ?? ''))
}

/**
 * Replaces the emoji shortcodes of the text of an HTML document, inside its raw HTML too, outside its code and its URLs.
 * @param root The parsed HTML document.
 */
function replaceEmojis (root: DocumentFragment): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => node instanceof Element && keepsShortcodes(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  })
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? ''
      const replaced = replaceEmojiShortcodes(text)
      if (replaced !== text) {
        node.textContent = replaced
      }
    }
  }
}

/**
 * Colors the fenced code blocks of an HTML document with the editor tokenizer of their language, leaving the unknown languages as plain text.
 * @param root The parsed HTML document.
 * @param theme The editor theme the colors come from.
 */
async function highlight (root: DocumentFragment, theme: EditorTheme): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLElement>('pre > code[class*="language-"]')]
  if (blocks.length === 0) return
  const monaco = await import('@/lib/monaco')
  monaco.applyEditorTheme(theme)
  await Promise.all(blocks.map(async block => {
    const language = monaco.languageNamed(/language-(\S+)/.exec(block.className)?.[1] ?? '')
    if (language) {
      block.innerHTML = await monaco.editor.colorize(block.textContent.replace(/\n$/, ''), COLORIZED_AS[language] ?? language, {})
    }
  }))
}

/**
 * Renders a Markdown text, or takes the HTML a forge rendered, to HTML with its emoji shortcodes replaced, its Mermaid
 * diagrams drawn and its code blocks colored, before sanitizing.
 * @param source The Markdown text.
 * @param html The HTML a forge rendered, in place of the text, undefined for none.
 * @param theme The editor theme the code colors come from.
 * @param dark Whether the page is dark, the diagrams drawn for it.
 * @param checkable Whether its tasks can be checked.
 * @returns The rendered HTML, not sanitized yet.
 */
async function render (source: string, html: string | undefined, theme: EditorTheme, dark: boolean, checkable: boolean): Promise<string> {
  const template = document.createElement('template')
  if (html === undefined) {
    template.innerHTML = markdown.render(splitFrontMatter(source).body)
    replaceEmojis(template.content)
  } else {
    template.innerHTML = html
    adoptForgeHtml(template.content, props.baseUrl, props.media)
    showSuggestions(template.content, props.suggestions ?? [])
  }
  if (checkable) {
    template.content.querySelectorAll(TASK_BOXES).forEach(box => box.removeAttribute('disabled'))
  }
  await drawMermaid(template.content, dark)
  await highlight(template.content, theme)
  return template.innerHTML
}

const codeColors = computed(() => {
  const surface = appearanceStore.editorTheme.value.surface
  return surface ? { '--code-background': surface.background, '--code-foreground': surface.foreground } : {}
})

const rendered = computedAsync(
  async () => purify.sanitize(await render(props.source, props.html, appearanceStore.editorTheme.value, appearanceStore.mode.value === 'dark', props.check !== undefined)),
  ''
)

/** Whether a task is being saved, the others waiting for it. */
const saving = ref(false)

/**
 * Saves the task whose box was just checked or unchecked, the box put back when it is not saved.
 * @param event The change of the box.
 */
async function toggleBox (event: Event): Promise<void> {
  const box = event.target
  if (!(box instanceof HTMLInputElement) || !(event.currentTarget instanceof Element) || !box.matches(TASK_BOXES)) {
    return
  }
  const boxes = [...event.currentTarget.querySelectorAll(TASK_BOXES)]
  const { checked } = box
  let saved = false
  if (props.check && !saving.value) {
    saving.value = true
    try {
      saved = await props.check(boxes.indexOf(box), checked, boxes.length)
    } finally {
      saving.value = false
    }
  }
  if (!saved) {
    box.checked = !checked
  }
}
</script>

<template>
  <!-- eslint-disable vue/no-v-html -- the HTML is sanitized by DOMPurify -->
  <div
    class="markdown-preview overflow-auto text-sm"
    :class="compact ? 'py-1' : 'px-6 py-4'"
    :style="codeColors"
    :aria-busy="saving"
    @change="toggleBox"
    v-html="rendered"
  />
  <!-- eslint-enable vue/no-v-html -->
</template>

<style scoped>
.markdown-preview :deep(:is(h1, h2, h3, h4, h5, h6)) {
  margin: 1.25em 0 0.75em;
  font-weight: 600;
  line-height: 1.3;
}
.markdown-preview :deep(h1) {
  font-size: 1.5em;
}
.markdown-preview :deep(h2) {
  font-size: 1.25em;
}
.markdown-preview :deep(h3) {
  font-size: 1.1em;
}
.markdown-preview :deep(h5) {
  font-size: 0.875em;
}
.markdown-preview :deep(h6) {
  font-size: 0.85em;
  color: var(--muted-foreground);
}
.markdown-preview :deep(:is(p, ul, ol, dl, pre, table, blockquote, details)) {
  margin: 0 0 0.75em;
}
.markdown-preview :deep(:is(ul, ol) :is(ul, ol)) {
  margin: 0;
}
.markdown-preview :deep(dd) {
  padding: 0 1em;
}
.markdown-preview :deep(:is(ul, ol)) {
  padding-left: 1.5em;
}
.markdown-preview :deep(ul) {
  list-style: disc;
}
.markdown-preview :deep(ol) {
  list-style: decimal;
}
.markdown-preview :deep(a:not(.gl-label-link)) {
  text-decoration: underline;
}
.markdown-preview :deep(code) {
  border-radius: 0.25rem;
  background: var(--muted);
  padding: 0.1em 0.3em;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.9em;
}
.markdown-preview :deep(pre) {
  overflow-x: auto;
  border-radius: 0.375rem;
  background: var(--code-background, var(--muted));
  color: var(--code-foreground);
  padding: 0.75em 1em;
}
.markdown-preview :deep(pre code) {
  background: none;
  padding: 0;
}
.markdown-preview :deep(blockquote) {
  border-left: 3px solid var(--border);
  padding-left: 1em;
  color: var(--muted-foreground);
}
.markdown-preview :deep(.markdown-mermaid) {
  margin: 0 0 0.75em;
  overflow-x: auto;
}
.markdown-preview :deep(.markdown-mermaid svg) {
  max-width: 100%;
  height: auto;
}
.markdown-preview :deep(.markdown-alert) {
  --alert: var(--alert-note);
  margin: 0 0 0.75em;
  border-left: 3px solid var(--alert);
  padding: 0.25em 0 0.25em 1em;
}
.markdown-preview :deep(.markdown-alert > :last-child) {
  margin-bottom: 0;
}
.markdown-preview :deep(.markdown-alert-title) {
  margin-bottom: 0.25em;
  color: var(--alert);
  font-weight: 600;
}
.markdown-preview :deep(.markdown-alert-title svg) {
  display: none;
}
.markdown-preview :deep(.markdown-alert-tip) {
  --alert: var(--alert-tip);
}
.markdown-preview :deep(.markdown-alert-important) {
  --alert: var(--alert-important);
}
.markdown-preview :deep(.markdown-alert-warning) {
  --alert: var(--alert-warning);
}
.markdown-preview :deep(.markdown-alert-caution) {
  --alert: var(--alert-caution);
}
.markdown-preview :deep(:is(th, td)) {
  border: 1px solid var(--border);
  padding: 0.25em 0.5em;
}
.markdown-preview :deep(.js-suggested-changes-blob) {
  margin: 0.5em 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 0.375rem;
}
.markdown-preview :deep(.js-suggested-changes-blob .border-bottom) {
  padding: 0.25em 0.75em;
  border-bottom: 1px solid var(--border);
  color: var(--muted-foreground);
  font-size: 0.85em;
}
.markdown-preview :deep(.js-suggested-changes-blob table) {
  width: 100%;
  margin: 0;
  border-collapse: collapse;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.85em;
}
.markdown-preview :deep(.js-suggested-changes-blob :is(td, tr)) {
  border: 0;
}
.markdown-preview :deep(.js-suggested-changes-blob .blob-num) {
  display: none;
}
.markdown-preview :deep(.js-suggested-changes-blob .blob-code-inner) {
  position: relative;
  padding: 0 0.75em 0 1.5em;
  white-space: pre-wrap;
}
.markdown-preview :deep(.js-suggested-changes-blob .blob-code-deletion) {
  background: color-mix(in oklab, var(--destructive) 15%, transparent);
}
.markdown-preview :deep(.js-suggested-changes-blob .blob-code-addition) {
  background: color-mix(in oklab, #3fb950 18%, transparent);
}
.markdown-preview :deep(.js-suggested-changes-blob .blob-code-deletion)::before {
  content: '-';
  margin-left: -1em;
  position: absolute;
}
.markdown-preview :deep(.js-suggested-changes-blob .blob-code-addition)::before {
  content: '+';
  margin-left: -1em;
  position: absolute;
}
.markdown-preview :deep(hr) {
  margin: 1em 0;
  border-color: var(--border);
}
.markdown-preview :deep(> :first-child) {
  margin-top: 0;
}
.markdown-preview :deep(img) {
  display: inline;
  max-width: 100%;
}
.markdown-preview :deep(img:not([align])) {
  vertical-align: baseline;
}
.markdown-preview :deep(summary) {
  cursor: pointer;
}
.markdown-preview :deep(li.task-list-item) {
  position: relative;
  list-style: none;
}
.markdown-preview :deep(li.task-list-item > input),
.markdown-preview :deep(li.task-list-item > p:first-child > input:first-child) {
  position: absolute;
  top: calc(0.5lh - 0.5em);
  left: -1.4em;
  width: 1em;
  height: 1em;
  margin: 0;
}
.markdown-preview :deep(.task-list-item-checkbox:enabled) {
  cursor: pointer;
}
.markdown-preview[aria-busy="true"] :deep(.task-list-item-checkbox:enabled) {
  cursor: progress;
  opacity: 0.5;
}
</style>

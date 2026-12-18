<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import type { ChainedCommands, Editor } from '@tiptap/core'
import { EditorContent, useEditor, VueNodeViewRenderer } from '@tiptap/vue-3'
import ForgeAlertKind from '@/components/forge/ForgeAlertKind.vue'
import { forgeRichExtensions, type HEADING_LEVELS, isForgeReference, markdownSegments, writeMarkdown } from '@/lib/forge-rich'
import { forgeAddress, forgeHtml } from '@/lib/sanitize'

/** What the buttons of the toolbar do to the text, in the rich editor. */
export type ForgeRichCommand = 'bold' | 'italic' | 'strike' | 'quote' | 'code' | 'bulletList' | 'orderedList' | 'taskList' | 'table' | 'details'

/** The text typed before the caret in its paragraph, from which a suggestion may start. */
export interface ForgeRichTyping {
  before: string
}

const props = defineProps<{
  /** The text, in Markdown. */
  modelValue: string
  /** What the empty editor invites to write. */
  placeholder: string
  /** Whether files pasted or dropped are taken, given to the parent rather than written. */
  takesFiles: boolean
  /** The address the links and images of the text are relative to. */
  baseUrl?: string
  /** The address of the devtool serving each file uploaded to the forge, by its path among the uploads. */
  media: Record<string, string>
  /**
   * Gives a key pressed to the parent first.
   * @param event The key pressed.
   * @returns Whether the parent took it, the editor then ignoring it.
   */
  handleKey: (event: KeyboardEvent) => boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  /** The text before the caret changed, null when text is chosen. */
  'typing': [typing: ForgeRichTyping | null]
  /** Files were pasted or dropped. */
  'files': [files: File[]]
  /** The editor lost the focus. */
  'blur': [event: FocusEvent]
  /** The buttons of the toolbar whose style applies where the caret is, and the level of heading of its block, null for normal text. */
  'active': [commands: (ForgeRichCommand | 'link')[], level: number | null]
}>()

/** What tells whether each button of the toolbar applies where the caret is: a mark or a node of the editor. */
const ACTIVE_WHEN: Record<ForgeRichCommand | 'link', string> = {
  bold: 'bold',
  italic: 'italic',
  strike: 'strike',
  quote: 'blockquote',
  code: 'code',
  link: 'link',
  bulletList: 'bulletList',
  orderedList: 'orderedList',
  taskList: 'taskList',
  table: 'table',
  details: 'forgeDetails'
}

/** The Markdown the editor holds, as last read from it or given to it. */
let written = props.modelValue

/** The text given to the editor split in its blocks, written back as they were while the person leaves them alone. */
let source: ReturnType<typeof markdownSegments> | null = null

/**
 * Splits a text given to the editor in its blocks.
 * @param current The editor.
 * @param text The text, in Markdown.
 * @returns Its blocks, null without the Markdown of the editor.
 */
function segmentsOf (current: Editor, text: string): ReturnType<typeof markdownSegments> | null {
  return current.markdown ? markdownSegments(current.markdown, current.schema, text) : null
}

/** The character standing for a piece of the text that is not text, such as a reference, in the text before the caret. */
const OBJECT = String.fromCodePoint(0xfffc)

const editor = useEditor({
  extensions: forgeRichExtensions(props.placeholder, {
    imageAddress: src => forgeAddress(src, props.baseUrl, props.media),
    html: raw => forgeHtml(raw, props.baseUrl, props.media),
    alertKind: VueNodeViewRenderer(ForgeAlertKind)
  }),
  content: props.modelValue,
  contentType: 'markdown',
  editorProps: {
    attributes: { 'class': 'forge-rich-content min-h-24 max-h-[60vh] overflow-y-auto px-3 py-2 text-sm leading-relaxed outline-none', 'aria-label': props.placeholder },
    handleKeyDown: (_view, event) => props.handleKey(event),
    handlePaste: (_view, event) => takeFiles(event.clipboardData?.files),
    handleDrop: (_view, event) => takeFiles((event as DragEvent).dataTransfer?.files)
  },
  onCreate: ({ editor: created }) => {
    source = segmentsOf(created, props.modelValue)
  },
  onUpdate: ({ editor: changed }) => {
    written = source && changed.markdown ? writeMarkdown(changed.markdown, changed.getJSON(), source) : changed.getMarkdown()
    emit('update:modelValue', written)
    tellTyping()
  },
  onSelectionUpdate: () => {
    tellTyping()
  },
  onBlur: ({ event }) => {
    emit('blur', event)
  }
})

/**
 * Gives the parent the files pasted or dropped when it takes them.
 * @param files The files given, none for text.
 * @returns Whether files were taken, the editor then writing nothing.
 */
function takeFiles (files: FileList | null | undefined): boolean {
  const given = [...(files ?? [])]
  if (!given.length || !props.takesFiles) {
    return false
  }
  emit('files', given)
  return true
}

/**
 * Tells the parent the text typed before the caret in its paragraph, and the buttons whose style applies there.
 */
function tellTyping (): void {
  const current = editor.value
  if (current) {
    const level = [1, 2, 3, 4, 5, 6].find(candidate => current.isActive('heading', { level: candidate })) ?? null
    emit('active', (Object.keys(ACTIVE_WHEN) as (keyof typeof ACTIVE_WHEN)[]).filter(command => current.isActive(ACTIVE_WHEN[command])), level)
  }
  const state = current?.state
  if (!state?.selection.empty) {
    emit('typing', null)
    return
  }
  const { $from } = state.selection
  emit('typing', { before: $from.parent.textBetween(0, $from.parentOffset, '\n', OBJECT) })
}

watch(() => props.modelValue, value => {
  if (value !== written && editor.value) {
    written = value
    editor.value.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
    source = segmentsOf(editor.value, value)
  }
})

watch(() => props.media, () => {
  const root = editor.value?.view.dom
  for (const image of root?.querySelectorAll<HTMLImageElement>('img[data-forge-src]') ?? []) {
    image.src = forgeAddress(image.dataset.forgeSrc ?? '', props.baseUrl, props.media)
  }
  for (const shown of root?.querySelectorAll<HTMLElement>('.forge-rich-html[data-forge-raw]') ?? []) {
    shown.innerHTML = forgeHtml(shown.dataset.forgeRaw ?? '', props.baseUrl, props.media)
  }
})

onBeforeUnmount(() => {
  editor.value?.destroy()
})

/**
 * Writes a text in a paragraph of its own at the start of the text chosen, which is kept, the caret after it: the text
 * before and after it in its paragraph each left in a paragraph of their own.
 * @param text The text.
 */
function startLine (text: string): void {
  const current = editor.value
  if (!current) {
    return
  }
  const { from, $from } = current.state.selection
  const following = $from.parentOffset < $from.parent.content.size
  const chain = current.chain().focus().setTextSelection(from)
  const started = $from.parentOffset === 0 ? chain : chain.splitBlock()
  started.insertContent(text).run()
  if (following) {
    const end = current.state.selection.from
    current.chain().splitBlock().setTextSelection(end).run()
  }
}

/**
 * Runs a button of the toolbar on the text chosen.
 * @param command What the button does.
 */
function run (command: ForgeRichCommand): void {
  const chain = editor.value?.chain().focus()
  if (!chain) {
    return
  }
  const commands: Record<ForgeRichCommand, () => ChainedCommands> = {
    bold: () => chain.toggleBold(),
    italic: () => chain.toggleItalic(),
    strike: () => chain.toggleStrike(),
    quote: () => chain.toggleBlockquote(),
    code: () => chain.toggleCode(),
    bulletList: () => chain.toggleBulletList(),
    orderedList: () => chain.toggleOrderedList(),
    taskList: () => chain.toggleTaskList(),
    table: () => chain.insertTable({ rows: 3, cols: 2, withHeaderRow: true }),
    details: () => chain.insertContent({ type: 'forgeDetails', attrs: { summary: 'Details' }, content: [{ type: 'paragraph' }] })
  }
  commands[command]().run()
}

/**
 * Gives the block where the caret is a style: normal text, or a heading.
 * @param level The level of heading, from 1, the biggest, null for normal text.
 */
function setLevel (level: typeof HEADING_LEVELS[number] | null): void {
  const chain = editor.value?.chain().focus()
  void (level === null ? chain?.setParagraph().run() : chain?.setHeading({ level }).run())
}

/**
 * Makes the text chosen a link, or writes the address as a link when no text is chosen.
 * @param href The address.
 */
function link (href: string): void {
  const current = editor.value
  if (!current) {
    return
  }
  if (current.state.selection.empty) {
    current.chain().focus().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run()
  } else {
    current.chain().focus().setLink({ href }).run()
  }
}

/**
 * Writes Markdown where the caret is.
 * @param markdown The Markdown.
 */
function insertMarkdown (markdown: string): void {
  editor.value?.chain().focus().insertContent(markdown, { contentType: 'markdown' }).run()
}

/**
 * Writes a suggestion in place of the characters typed for it before the caret: a reference as one piece of the text.
 * @param length How many characters before the caret were typed for it.
 * @param text The suggestion, as it is written in Markdown, empty to only remove what was typed.
 */
function replaceTyped (length: number, text: string): void {
  const current = editor.value
  if (!current) {
    return
  }
  const end = current.state.selection.from
  const reference = text.trim()
  const content = isForgeReference(reference)
    ? [{ type: 'forgeReference', attrs: { text: reference } }, { type: 'text', text: ' ' }]
    : text ? [{ type: 'text', text }] : []
  current.chain().focus().deleteRange({ from: end - length, to: end }).insertContent(content).run()
}

/**
 * Tells where a character typed before the caret in its paragraph is drawn on the screen.
 * @param offset Its place in the text before the caret.
 * @returns Its box on the screen, null without an editor.
 */
function coordsAt (offset: number): { left: number, top: number, bottom: number } | null {
  const current = editor.value
  if (!current) {
    return null
  }
  const { $from } = current.state.selection
  return current.view.coordsAtPos($from.start() + offset)
}

/**
 * Puts the focus in the editor.
 * @param end Whether the caret moves to the end of the text, rather than staying where it was.
 */
function focus (end = false): void {
  editor.value?.commands.focus(end ? 'end' : null)
}

defineExpose({ run, setLevel, link, insertMarkdown, replaceTyped, startLine, coordsAt, focus })
</script>

<template>
  <EditorContent
    :editor="editor"
    class="forge-rich"
  />
</template>

<style scoped>
.forge-rich :deep(.forge-rich-content > * + *) {
  margin-top: 0.75em;
}
.forge-rich :deep(:is(h1, h2, h3, h4, h5, h6)) {
  font-weight: 600;
  line-height: 1.3;
}
.forge-rich :deep(h1) {
  font-size: 1.5em;
}
.forge-rich :deep(h2) {
  font-size: 1.25em;
}
.forge-rich :deep(h3) {
  font-size: 1.1em;
}
.forge-rich :deep(:is(ul, ol)) {
  padding-left: 1.5em;
}
.forge-rich :deep(ul) {
  list-style: disc;
}
.forge-rich :deep(ol) {
  list-style: decimal;
}
.forge-rich :deep(ul[data-type="taskList"]) {
  list-style: none;
  padding-left: 0.25em;
}
.forge-rich :deep(ul[data-type="taskList"] li) {
  display: flex;
  gap: 0.5em;
}
.forge-rich :deep(ul[data-type="taskList"] li > label) {
  flex-shrink: 0;
  margin-top: 0.15em;
}
.forge-rich :deep(ul[data-type="taskList"] li > div) {
  flex: 1;
}
.forge-rich :deep(a) {
  color: var(--primary);
  text-decoration: underline;
}
.forge-rich :deep(code) {
  border-radius: 0.25rem;
  background: var(--muted);
  padding: 0.1em 0.3em;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.9em;
}
.forge-rich :deep(pre) {
  overflow-x: auto;
  border-radius: 0.375rem;
  background: var(--muted);
  padding: 0.75em 1em;
}
.forge-rich :deep(pre code) {
  background: none;
  padding: 0;
}
.forge-rich :deep(blockquote) {
  border-left: 3px solid var(--border);
  padding-left: 1em;
  color: var(--muted-foreground);
}
.forge-rich :deep(blockquote:has(> p:first-child .forge-rich-alert-kind)) {
  border-left-color: var(--alert);
  color: inherit;
}
.forge-rich :deep(.forge-rich-alert-kind) {
  color: var(--alert);
}
.forge-rich :deep(blockquote:has(> p:first-child [data-alert-kind="NOTE"])) {
  --alert: var(--alert-note);
}
.forge-rich :deep(blockquote:has(> p:first-child [data-alert-kind="TIP"])) {
  --alert: var(--alert-tip);
}
.forge-rich :deep(blockquote:has(> p:first-child [data-alert-kind="IMPORTANT"])) {
  --alert: var(--alert-important);
}
.forge-rich :deep(blockquote:has(> p:first-child [data-alert-kind="WARNING"])) {
  --alert: var(--alert-warning);
}
.forge-rich :deep(blockquote:has(> p:first-child [data-alert-kind="CAUTION"])) {
  --alert: var(--alert-caution);
}
.forge-rich :deep(table) {
  border-collapse: collapse;
}
.forge-rich :deep(:is(th, td)) {
  min-width: 4em;
  border: 1px solid var(--border);
  padding: 0.25em 0.5em;
}
.forge-rich :deep(hr) {
  border-color: var(--border);
}
.forge-rich :deep(img) {
  display: inline;
  max-width: 100%;
}
.forge-rich :deep(.forge-rich-reference) {
  border-radius: 0.25rem;
  background: color-mix(in oklab, var(--primary) 12%, transparent);
  padding: 0 0.25em;
  color: var(--primary);
}
.forge-rich :deep(.forge-rich-raw) {
  border-radius: 0.25rem;
  color: var(--muted-foreground);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.9em;
  white-space: pre-wrap;
}
.forge-rich :deep(div.forge-rich-raw) {
  border: 1px dashed var(--border);
  padding: 0.5em 0.75em;
}
.forge-rich :deep(.forge-rich-html > :last-child) {
  margin-bottom: 0;
}
.forge-rich :deep(.forge-rich-details) {
  border: 1px solid var(--border);
  border-radius: 0.375rem;
  padding: 0.5em 0.75em;
}
.forge-rich :deep(.forge-rich-details summary) {
  cursor: default;
  font-weight: 600;
}
.forge-rich :deep(p.is-editor-empty:first-child::before) {
  float: left;
  height: 0;
  color: var(--muted-foreground);
  content: attr(data-placeholder);
  pointer-events: none;
}
</style>

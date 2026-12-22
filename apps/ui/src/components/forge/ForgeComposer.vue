<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useDebounceFn, useEventListener, useLocalStorage } from '@vueuse/core'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { AtSign, Bold, Check, ChevronDown, Code, FileDiff, GitMerge, Hash, Heading, Italic, Link, List, ListCollapse, ListOrdered, ListTodo, LoaderCircle, Maximize2, Minimize2, Minus, Paperclip, Plus, Shapes, SquareCode, SquareSlash, Strikethrough, Table, TableOfContents, TextQuote, TriangleAlert, Workflow } from '@lucide/vue'
import type { ForgeKind, ForgeOptionField } from '@appsys-sas/devtool-shared'
import MarkdownPreview from '@/components/files/MarkdownPreview.vue'
import Hint from '@/components/Hint.vue'
import GitExpandable from '@/components/git/GitExpandable.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import LoadMore from '@/components/LoadMore.vue'
import { commandCompletions, completionQuery, emojiCompletions, type ForgeCompletion, type ForgeCompletionKind, type ForgeCompletionQuery, quotedReference } from '@/lib/forge-completion'
import { caretRect } from '@/lib/caret'
import { insertTemplate } from '@/lib/forge-insert'
import { comboLabel, comboName } from '@/lib/page-shortcuts'
import { forgeReferenceIcon } from '@/lib/forge'
import { FORGE_ITEM_CONTEXT, type ForgeItemContext } from '@/lib/forge-context'
import { forgeUploads } from '@/lib/sanitize'
import ForgeRichEditor, { type ForgeRichCommand, type ForgeRichTyping } from '@/components/forge/ForgeRichEditor.vue'
import { HEADING_LEVELS } from '@/lib/forge-rich'
import forgeListsStore from '@/stores/forge-lists'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import ForgeSavedReplies from '@/components/forge/ForgeSavedReplies.vue'

/** What is sent with the text of a composer. */
export interface ForgeComposerOptions {
  /** Whether only the members of the project see it. */
  internal: boolean
  /** Whether the thread it answers is resolved, or opened again when resolved, with it. */
  resolve: boolean
  /** Whether it waits in the review of the person, sent with the review. */
  pending: boolean
  /** Whether it starts a thread that can be resolved rather than a plain comment. */
  thread: boolean
  /** Whether the item is closed, or opened again, once it is sent. */
  close: boolean
  /** The text the composer opened with, which the text sent replaces when it changes one. */
  base: string
}

/** The repository of a forge a composer writes for, and what its text is about. */
export type ForgeComposerRepository = Pick<ForgeItemContext, 'forgeKey' | 'provider' | 'kind' | 'baseUrl'>

const props = defineProps<{
  /** The words of the button sending the text. */
  submitLabel?: string
  /** The text, for a composer that is a field of a form, sending nothing itself. */
  modelValue?: string
  /** The repository written for, in place of the item of the page. */
  repository?: ForgeComposerRepository
  /** Whether it takes the whole height given, its text scrolling inside it, as a field of a form in a dialog. */
  fill?: boolean
  /** What the empty field invites to write. */
  placeholder?: string
  /** The text the field starts with. */
  initial?: string
  /** Whether the text may be marked as seen by the members of the project only. */
  internal?: boolean
  /** The words of the box resolving the thread answered with the text, none when there is no thread to resolve. */
  resolveLabel?: string
  /** Whether the composer may be closed without sending, showing a Cancel button. */
  cancellable?: boolean
  /** The words of the button keeping the text in the review of the person, none when it cannot wait in a review. */
  reviewLabel?: string
  /** Whether an empty text may be sent. */
  optional?: boolean
  /** The block suggesting a change of the code commented, offered by a button of the toolbar; none by default. */
  suggestion?: string
  /** Whether the text may start a thread instead of a plain comment, chosen next to the send button. */
  threadable?: boolean
  /** The words of the button sending the text then closing or reopening the item, none when it cannot. */
  closeLabel?: string
  /** The place the text is written in, under which the devtool keeps it until it is sent or cancelled; none keeps nothing. */
  draftSlot?: string
  /** Names the composer, whether it fills the window kept for the session under it; kept for the time it is shown when absent. */
  stateKey?: string
  /**
   * Sends the text; none for a composer that is a field of a form, which shows no buttons to send it.
   * @param body The text, in Markdown.
   * @param options What is sent with it.
   * @returns Why it was refused, empty when the person took it back, null once sent.
   */
  send?: (body: string, options: ForgeComposerOptions) => Promise<string | null>
}>()

const emit = defineEmits<{
  'cancel': []
  'sent': []
  'update:modelValue': [text: string]
}>()

/** A button of the toolbar: what it writes around the text chosen, or before each of its lines. */
interface Tool {
  label: string
  icon: typeof Bold
  /** Written before and after the text chosen. */
  around?: [string, string]
  /** Written before each line chosen, `{n}` standing for the number of the line. */
  lines?: string
  /** Written in place of the text chosen when there is none, then chosen. */
  placeholder?: string
  /** Written in place of the text chosen, `{}` standing for it. */
  insert?: string
  /** The keys giving it, as {@link keysOf} names them, the same as the rich editor gives it. */
  key?: string
  /** What it does in the rich editor, none for a button writing its text there as in the Markdown field. */
  rich?: ForgeRichCommand | 'link'
  /** The forges rendering what it writes, all when none is given. */
  providers?: string[]
  /** Whether {@link insert} is written on a line of its own at the caret, the caret after it. */
  lineStart?: boolean
}

/** The blocks of the menu of more options, as the forges render them. */
const MORE_TOOLS: Tool[] = [
  { label: 'Alert', icon: TriangleAlert, insert: '> [!NOTE]\n{}\n', lines: '> ', placeholder: 'Note' },
  { label: 'Code block', icon: SquareCode, insert: '```\n{}\n```\n', key: 'mod+alt+c' },
  { label: 'Horizontal rule', icon: Minus, insert: '---\n\n{}' },
  { label: 'Mermaid diagram', icon: Workflow, insert: '```mermaid\ngraph TD;\n    A-->B;\n```\n{}' },
  { label: 'PlantUML diagram', icon: Shapes, insert: '```plantuml\nAlice -> Bob: Hello\n```\n{}', providers: ['gitlab'] },
  { label: 'Table of contents', icon: TableOfContents, insert: '[[_TOC_]]\n{}', providers: ['gitlab'] }
]

const TOOLS: Tool[][] = [
  [
    { label: 'Bold', icon: Bold, around: ['**', '**'], key: 'mod+b', rich: 'bold' },
    { label: 'Italic', icon: Italic, around: ['_', '_'], key: 'mod+i', rich: 'italic' },
    { label: 'Strikethrough', icon: Strikethrough, around: ['~~', '~~'], key: 'mod+shift+s', rich: 'strike' }
  ],
  [
    { label: 'Quote', icon: TextQuote, lines: '> ', key: 'mod+shift+b', rich: 'quote' },
    { label: 'Code', icon: Code, around: ['`', '`'], key: 'mod+e', rich: 'code' },
    { label: 'Link', icon: Link, insert: '[{}](url)', key: 'mod+k', rich: 'link' }
  ],
  [
    { label: 'Bulleted list', icon: List, lines: '- ', key: 'mod+shift+8', rich: 'bulletList' },
    { label: 'Numbered list', icon: ListOrdered, lines: '{n}. ', key: 'mod+shift+7', rich: 'orderedList' },
    { label: 'Task list', icon: ListTodo, lines: '- [ ] ', key: 'mod+shift+9', rich: 'taskList' },
    { label: 'Table', icon: Table, insert: '\n| Header | Header |\n| ------ | ------ |\n| {} | Cell |\n', rich: 'table' },
    { label: 'Collapsible section', icon: ListCollapse, insert: '<details>\n<summary>Details</summary>\n\n{}\n\n</details>\n', rich: 'details' }
  ]
]

/** The buttons mentioning a person or referring to an item, by forge, as each forge writes its references. */
const REFERENCE_TOOLS: Record<string, Tool[]> = {
  github: [
    { label: 'Mention someone', icon: AtSign, insert: '@{}' },
    { label: 'Refer to an issue or a pull request', icon: Hash, insert: '#{}' },
    { label: 'Add a slash command', icon: SquareSlash, insert: '/', lineStart: true }
  ],
  gitlab: [
    { label: 'Mention someone', icon: AtSign, insert: '@{}' },
    { label: 'Refer to an issue', icon: Hash, insert: '#{}' },
    { label: 'Refer to a merge request', icon: GitMerge, insert: '!{}' },
    { label: 'Add a quick action', icon: SquareSlash, insert: '/', lineStart: true }
  ]
}

/** How the text is written: in the rich editor, or as Markdown. */
type ComposerMode = 'rich' | 'text'

/** How long after the last change the text being written is kept, in milliseconds. */
const DRAFT_KEEP_DELAY_MS = 500
/** The width and the most height of the list of suggestions, in pixels. */
const SUGGESTIONS_WIDTH = 448
const SUGGESTIONS_HEIGHT = 360

/** What the forge is asked for, by what a suggestion offers. */
const OPTION_FIELDS: Partial<Record<ForgeCompletionKind, ForgeOptionField>> = {
  users: 'users',
  labels: 'labels',
  milestones: 'milestones',
  issues: 'references',
  pullRequests: 'references',
  references: 'references'
}

const context = inject(FORGE_ITEM_CONTEXT, null)
/** The repository written for: the one given, else the one of the item of the page, null outside both. */
const forge = computed((): ForgeComposerRepository | null => props.repository ?? context)
/** Whether the text can only go into the review of the person, the composer giving no button sending it at once. */
const reviewOnly = computed(() => !props.submitLabel && props.reviewLabel !== undefined)
/** The groups of buttons of the toolbar, those referring to items written as the forge writes them. */
const tools = computed(() => [...TOOLS, REFERENCE_TOOLS[forge.value?.provider ?? ''] ?? REFERENCE_TOOLS.github])
/** The blocks of the menu of more options the forge renders. */
const moreTools = computed(() => MORE_TOOLS.filter(tool => !tool.providers || tool.providers.includes(forge.value?.provider ?? 'github')))
/** Whether the list of saved replies is open. */
const savedOpen = ref(false)
const field = useTemplateRef<HTMLTextAreaElement>('field')
/** The text the devtool keeps as being written in the place of the composer, null for none. */
const keptDraft = computed(() => (props.draftSlot && context ? context.draftOf(props.draftSlot) : null))
const body = ref(keptDraft.value ?? props.modelValue ?? props.initial ?? '')
/** Where the text a kept draft was started from is kept, in JSON as it may be empty, null for a text replacing none. */
const baseSlot = props.draftSlot && props.initial !== undefined ? `${props.draftSlot}:base` : null
/** The text the one written replaces, kept while the page reads a newer one. */
let base = replacedText()

/**
 * Gives the text the one written replaces: the one its kept draft was started from, else the one the composer opens
 * with.
 * @returns The text, empty for a text replacing none.
 */
function replacedText (): string {
  const kept = baseSlot && keptDraft.value !== null ? context?.draftOf(baseSlot) ?? null : null
  return kept === null ? props.initial ?? '' : JSON.parse(kept) as string
}

watch(() => props.modelValue, text => {
  if (text !== undefined && text !== body.value) {
    body.value = text
  }
})
watch(body, text => {
  if (text !== props.modelValue) {
    emit('update:modelValue', text)
  }
})
/** The timer writing the text being written once the person stops typing, null when nothing waits. */
let keeping: ReturnType<typeof setTimeout> | null = null
/** Whether the text changed since the composer opened, after which a text kept by the devtool no longer replaces it. */
let changed = false

/**
 * Keeps the text being written in the place of the composer at once, or forgets it when it is blank or the text the
 * composer started with.
 * @param text The text.
 */
function keepNow (text: string): void {
  if (keeping !== null) {
    clearTimeout(keeping)
    keeping = null
  }
  if (props.draftSlot && context) {
    const kept = text.trim() && text !== (props.initial ?? '') ? text : null
    if (baseSlot) {
      context.keepDraft(baseSlot, kept === null ? null : JSON.stringify(base))
    }
    context.keepDraft(props.draftSlot, kept)
  }
}
/** Whether the composer fills the window, kept under {@link props.stateKey} when given. */
const expanded = props.stateKey === undefined
  ? ref(false)
  : useKeptState(() => `forge-composer-expanded:${props.stateKey ?? ''}`, () => false, isBoolean)
/** Whether the composer takes the whole height given, its text scrolling inside it. */
const filling = computed(() => expanded.value || props.fill === true)
/** How the person writes, the last way chosen kept for the next composers. */
const mode = useLocalStorage<ComposerMode>('devtool-forge-composer-mode', 'text')
const richEditor = useTemplateRef<InstanceType<typeof ForgeRichEditor>>('richEditor')
const box = useTemplateRef<HTMLElement>('box')
/** The text typed before the caret in its paragraph of the rich editor, null when text is chosen there. */
const richTyping = ref<ForgeRichTyping | null>(null)
/** The address of the link being added in the rich editor, null when none is. */
const linkHref = ref<string | null>(null)
/** The address of the devtool serving each file uploaded to the forge the text links, as the forge last told them. */
const richMedia = ref<Record<string, string>>({})
/** The buttons of the toolbar whose style applies where the caret is in the rich editor. */
const richActive = ref<(ForgeRichCommand | 'link')[]>([])
/** The level of heading of the block where the caret is in the rich editor, null for normal text. */
const richLevel = ref<number | null>(null)
const asInternal = ref(false)
const resolve = ref(false)
const thread = ref(false)
const preview = ref(false)
const sending = ref(false)
const error = ref<string | null>(null)
/** The place typed at in the field. */
const caret = ref(0)
/** The suggestion chosen with the arrows among those shown. */
const active = ref(0)
/** Where the suggestion closed with Escape starts, null when none was. */
const dismissed = ref<number | null>(null)
const suggestionBox = useTemplateRef<HTMLElement>('suggestionBox')
const suggestionList = useTemplateRef<HTMLElement>('suggestionList')
/** The words typed in the search of the suggestions, null while it follows the text typed in the field. */
const listSearch = ref<string | null>(null)

/** The suggestion being typed, null when none is or it was closed. */
const query = computed((): ForgeCompletionQuery | null => {
  const provider = forge.value?.provider ?? null
  const typing = richTyping.value
  const found = preview.value
    ? null
    : mode.value === 'rich'
      ? typing && completionQuery(typing.before, typing.before.length, provider)
      : completionQuery(body.value, caret.value, provider)
  return found && found.start !== dismissed.value ? found : null
})

/** The words the suggestions are searched with: those of the search of the list, else those typed in the field. */
const searched = computed(() => listSearch.value ?? query.value?.search ?? '')

/** What the forge is asked for the suggestion being typed, none for suggestions known without it. */
const asked = computed(() => (query.value ? OPTION_FIELDS[query.value.kind] : undefined))

/** The suggestions for what is being typed, the forge read for people, labels, milestones and references. */
const completions = computed((): ForgeCompletion[] => {
  const typed = query.value
  const repository = forge.value
  if (!typed || !repository) {
    return []
  }
  const key = repository.forgeKey
  const gitlab = repository.provider === 'gitlab'
  switch (typed.kind) {
    case 'emoji':
      return emojiCompletions(searched.value)
    case 'commands':
      return commandCompletions(searched.value, repository.kind, repository.provider)
    case 'users':
      return (forgeListsStore.optionsOf(key, 'users')?.options ?? []).map(user => ({ text: `@${user.username} `, label: user.name, detail: `@${user.username}`, user }))
    case 'labels':
      return (forgeListsStore.optionsOf(key, 'labels')?.options ?? []).map(label => ({ text: quotedReference('~', label.name), label: label.name, detail: '', color: label.color }))
    case 'milestones':
      return (forgeListsStore.optionsOf(key, 'milestones')?.options ?? []).map(title => ({ text: quotedReference('%', title), label: title, detail: '' }))
    default: {
      const kinds = referenceKinds(typed.kind)
      const seen = new Set<string>()
      return (forgeListsStore.optionsOf(key, 'references')?.options ?? [])
        .filter(reference => kinds.includes(reference.kind) && !seen.has(`${reference.kind}${reference.number}`) && seen.add(`${reference.kind}${reference.number}`))
        .map(reference => {
          const mark = gitlab && reference.kind === 'pullRequests' ? '!' : '#'
          return { text: `${mark}${reference.number} `, label: reference.title, detail: `${mark}${reference.number}`, reference }
        })
    }
  }
})

/** The suggestions the forge answered last, for those it is asked for. */
const answered = computed(() => (asked.value && forge.value ? forgeListsStore.optionsOf(forge.value.forgeKey, asked.value) : null))

/** Whether the forge is reading suggestions for what is being typed. */
const reading = computed(() => asked.value !== undefined && forge.value !== null && forgeListsStore.readingOptions(forge.value.forgeKey, asked.value))

/**
 * Tells which kinds of items a suggestion of references offers.
 * @param kind What the suggestion offers.
 * @returns The kinds of items.
 */
function referenceKinds (kind: ForgeCompletionKind): ForgeKind[] {
  return kind === 'issues' || kind === 'pullRequests' ? [kind] : ['pullRequests', 'issues']
}

/** The position of the suggestions on the screen: under the character starting them, above when the room lacks below. */
const anchor = ref<{ left: number, top: number | null, bottom: number | null } | null>(null)

/**
 * Places the suggestions at the character starting what is being typed.
 */
function place (): void {
  const typed = query.value
  const rect = !typed
    ? null
    : mode.value === 'rich'
      ? richEditor.value?.coordsAt(typed.start) ?? null
      : field.value ? caretRect(field.value, typed.start) : null
  if (!rect) {
    anchor.value = null
    return
  }
  const below = window.innerHeight - rect.bottom
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - SUGGESTIONS_WIDTH - 8))
  anchor.value = below >= SUGGESTIONS_HEIGHT || below >= rect.top ? { left, top: rect.bottom + 4, bottom: null } : { left, top: null, bottom: window.innerHeight - rect.top + 4 }
}

watch([query, completions], place, { flush: 'post' })
useEventListener(window, 'resize', place)
useEventListener(window, 'scroll', place, { capture: true, passive: true })

const readOptions = useDebounceFn((key: string, field: ForgeOptionField, search: string, kinds: ForgeKind[] | null) => {
  forgeListsStore.readOptions(key, field, search, kinds)
}, 200)

watch(() => (query.value ? `${query.value.start}\n${query.value.kind}` : null), () => {
  listSearch.value = null
})

watch(() => (query.value ? `${query.value.kind}\n${searched.value}` : null), () => {
  active.value = 0
  const typed = query.value
  if (typed && asked.value && forge.value) {
    void readOptions(forge.value.forgeKey, asked.value, searched.value, asked.value === 'references' ? referenceKinds(typed.kind) : null)
  }
})

watch(active, async index => {
  await nextTick()
  suggestionList.value?.querySelectorAll('[role=option]')[index]?.scrollIntoView({ block: 'nearest' })
})

/**
 * Closes the suggestions when the focus leaves both the field and the suggestions.
 * @param event The focus leaving one of them.
 */
function blurred (event: FocusEvent): void {
  const next = event.relatedTarget instanceof Node ? event.relatedTarget : null
  if (next && (box.value?.contains(next) || suggestionBox.value?.contains(next))) {
    return
  }
  dismissed.value = query.value?.start ?? dismissed.value
}

watch(richTyping, typing => {
  if (dismissed.value !== null && (!typing || completionQuery(typing.before, typing.before.length, forge.value?.provider ?? null)?.start !== dismissed.value)) {
    dismissed.value = null
  }
})

/**
 * Keeps the place typed at in the field, opening again a suggestion closed once typing moved elsewhere.
 */
function track (): void {
  caret.value = field.value?.selectionStart ?? body.value.length
  if (dismissed.value !== null && completionQuery(body.value, caret.value, forge.value?.provider ?? null)?.start !== dismissed.value) {
    dismissed.value = null
  }
}

/**
 * Writes a suggestion in place of what was typed for it, the caret where a block marks it, then opens what the
 * suggestion opens.
 * @param completion The suggestion.
 */
async function complete (completion: ForgeCompletion): Promise<void> {
  const typed = query.value
  if (!typed) {
    return
  }
  const written = completion.block ? insertTemplate('', 0, 0, completion.text).text : completion.text
  savedOpen.value = completion.action === 'savedReplies'
  if (mode.value === 'rich') {
    const length = (richTyping.value?.before.length ?? typed.start) - typed.start
    richEditor.value?.replaceTyped(length, completion.block ? '' : written)
    if (completion.block) {
      richEditor.value?.insertMarkdown(written)
    }
    return
  }
  const rest = `${body.value.slice(0, typed.start)}${body.value.slice(caret.value)}`
  const inserted = completion.block
    ? insertTemplate(rest, typed.start, typed.start, completion.text)
    : { text: `${rest.slice(0, typed.start)}${written}${rest.slice(typed.start)}`, selectionStart: typed.start + written.length, selectionEnd: typed.start + written.length }
  body.value = inserted.text
  caret.value = inserted.selectionStart
  await nextTick()
  if (!savedOpen.value) {
    field.value?.focus()
  }
  field.value?.setSelectionRange(inserted.selectionStart, inserted.selectionEnd)
}

/**
 * Writes the text of a saved reply where the caret is, the caret then where the reply marks it with `%cursor%`.
 * @param content The text of the saved reply.
 */
async function insertSaved (content: string): Promise<void> {
  const marker = content.indexOf('%cursor%')
  const written = content.replaceAll('%cursor%', '')
  if (mode.value === 'rich') {
    richEditor.value?.insertMarkdown(written)
    return
  }
  const start = field.value?.selectionStart ?? body.value.length
  const end = field.value?.selectionEnd ?? body.value.length
  body.value = `${body.value.slice(0, start)}${written}${body.value.slice(end)}`
  const place = start + (marker === -1 ? written.length : marker)
  await nextTick()
  field.value?.focus()
  field.value?.setSelectionRange(place, place)
  track()
}

/**
 * Moves among the suggestions shown with the arrows, writes the one chosen with Enter or Tab, and closes them with
 * Escape.
 * @param event The key pressed.
 * @returns Whether the key went to the suggestions.
 */
function choose (event: KeyboardEvent): boolean {
  const shown = completions.value
  if (!shown.length || event.metaKey || event.ctrlKey || event.altKey) {
    return false
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    void complete(shown[Math.min(active.value, shown.length - 1)])
  } else if (event.key === 'Escape') {
    dismissed.value = query.value?.start ?? null
    if (mode.value === 'rich') {
      richEditor.value?.focus()
    } else {
      field.value?.focus()
    }
  } else {
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  return true
}

/**
 * Writes the Markdown of a button of the toolbar around the text chosen, keeping the text chosen.
 * @param tool The button.
 */
async function apply (tool: Tool): Promise<void> {
  if (mode.value === 'rich' && tool.lineStart && tool.insert) {
    richEditor.value?.startLine(tool.insert)
    return
  }
  if (mode.value === 'rich') {
    if (tool.rich === 'link') {
      linkHref.value = 'https://'
    } else if (tool.rich) {
      richEditor.value?.run(tool.rich)
    } else if (tool.insert?.includes('\n')) {
      richEditor.value?.insertMarkdown(insertTemplate('', 0, 0, tool.insert, { lines: tool.lines, placeholder: tool.placeholder }).text)
    } else if (tool.insert) {
      richEditor.value?.replaceTyped(0, insertTemplate('', 0, 0, tool.insert).text)
    }
    return
  }
  const element = field.value
  const start = element?.selectionStart ?? body.value.length
  const end = element?.selectionEnd ?? body.value.length
  if (tool.insert && tool.lineStart) {
    const lead = start > 0 && body.value[start - 1] !== '\n' ? '\n' : ''
    const trail = start < body.value.length && body.value[start] !== '\n' ? '\n' : ''
    const place = start + lead.length + tool.insert.length
    await write(`${body.value.slice(0, start)}${lead}${tool.insert}${trail}${body.value.slice(start)}`, place, place)
    return
  }
  if (tool.insert) {
    const inserted = insertTemplate(body.value, start, end, tool.insert, { lines: tool.lines, placeholder: tool.placeholder })
    await write(inserted.text, inserted.selectionStart, inserted.selectionEnd)
    return
  }
  const chosen = body.value.slice(start, end)
  let written = chosen
  let offset = 0
  if (tool.around) {
    written = `${tool.around[0]}${chosen}${tool.around[1]}`
    offset = tool.around[0].length
  } else if (tool.lines) {
    const pattern = tool.lines
    written = (chosen || '').split('\n').map((line, index) => `${pattern.replace('{n}', String(index + 1))}${line}`).join('\n')
    offset = written.length - chosen.length
  }
  await write(`${body.value.slice(0, start)}${written}${body.value.slice(end)}`, start + offset, start + offset + chosen.length)
}

/**
 * Replaces the text of the Markdown field, then gives it the focus with a part of it chosen.
 * @param text The text.
 * @param selectionStart Where the part chosen starts.
 * @param selectionEnd Where it ends, its start for the caret alone.
 */
async function write (text: string, selectionStart: number, selectionEnd: number): Promise<void> {
  body.value = text
  await nextTick()
  field.value?.focus()
  field.value?.setSelectionRange(selectionStart, selectionEnd)
  track()
}

/** Whether an entry of a menu of the toolbar was chosen, the text taking the focus back once the menu closes. */
let chosenInMenu = false

/**
 * Runs an entry chosen in a menu of the toolbar.
 * @param action What the entry does.
 */
function fromMenu (action: () => unknown): void {
  chosenInMenu = true
  action()
}

/**
 * Gives the focus back to where the text is written, keeping its caret, when a menu of the toolbar closes on an entry
 * chosen; the focus stays where it went otherwise.
 * @param event The closing of the menu.
 */
function menuClosed (event: Event): void {
  event.preventDefault()
  if (!chosenInMenu) {
    return
  }
  chosenInMenu = false
  if (mode.value === 'rich') {
    richEditor.value?.focus()
  } else {
    field.value?.focus()
  }
}

/** Whether the forge takes files attached to a text from its API. */
const attachable = computed(() => forge.value?.provider === 'gitlab')
const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
/** How many files are being sent. */
const uploading = ref(0)

/**
 * Sends files to the forge and links them in the text where the person typed, a mark standing in their place while
 * they are sent.
 * @param files The files.
 */
async function attach (files: File[]): Promise<void> {
  const key = forge.value?.forgeKey
  if (!key || !attachable.value) {
    return
  }
  if (mode.value === 'rich') {
    await Promise.all(files.map(async file => {
      uploading.value += 1
      const answer = await forgeListsStore.upload(key, file)
      uploading.value -= 1
      if (answer.markdown) {
        richEditor.value?.insertMarkdown(answer.markdown)
      }
      error.value = answer.error ?? error.value
    }))
    return
  }
  await Promise.all(files.map(async file => {
    const mark = `![Uploading ${file.name}...]()`
    const start = field.value?.selectionStart ?? body.value.length
    const end = field.value?.selectionEnd ?? body.value.length
    body.value = `${body.value.slice(0, start)}${mark}${body.value.slice(end)}`
    uploading.value += 1
    const answer = await forgeListsStore.upload(key, file)
    uploading.value -= 1
    body.value = body.value.replace(mark, answer.markdown ?? '')
    error.value = answer.error ?? error.value
  }))
}

/**
 * Attaches the files pasted or dropped in the field, letting text through.
 * @param files The files given, none for text.
 * @param event The paste or the drop.
 */
function take (files: FileList | null | undefined, event: Event): void {
  const given = [...(files ?? [])]
  if (given.length && attachable.value) {
    event.preventDefault()
    void attach(given)
  }
}

/** The text as the forge renders it for the preview, null until it answers or when it cannot. */
const rendered = ref<{ html: string, media: Record<string, string> } | null>(null)

watch(preview, async shown => {
  rendered.value = null
  const key = forge.value?.forgeKey
  if (!shown || !key || !body.value.trim()) {
    return
  }
  const text = body.value
  const answer = await forgeListsStore.renderMarkdown(key, text)
  if (preview.value && body.value === text && answer.html !== null) {
    rendered.value = { html: answer.html, media: answer.media }
  }
})

/**
 * Asks the forge where the devtool serves the files the text links that the rich editor shows and does not know yet.
 */
const readRichMedia = useDebounceFn(async () => {
  const unknown = forgeUploads(body.value).filter(path => !(path in richMedia.value))
  const key = forge.value?.forgeKey
  if (mode.value !== 'rich' || preview.value || !key || !unknown.length) {
    return
  }
  const answer = await forgeListsStore.renderMarkdown(key, unknown.map(path => `![](/uploads/${path})`).join('\n'))
  if (Object.keys(answer.media).length) {
    richMedia.value = { ...richMedia.value, ...answer.media }
  }
}, 300)

watch([mode, preview, body], () => {
  void readRichMedia()
}, { immediate: true })

/**
 * Gives the suggestions the keys moving among them, then runs what keys pressed with Cmd or Ctrl stand for, as the rich
 * editor does: sending, the preview, a style of the lines, or a button of the toolbar.
 * @param event The key pressed.
 */
function shortcut (event: KeyboardEvent): void {
  const combo = choose(event) ? null : comboName(event)
  const level = combo ? /^mod\+alt\+([0-6])$/.exec(combo) : null
  const tool = [...TOOLS.flat(), ...MORE_TOOLS].find(entry => entry.key === combo)
  if (combo === 'mod+enter') {
    void submit(reviewOnly.value)
  } else if (combo === 'mod+shift+p') {
    preview.value = !preview.value
  } else if (level) {
    void setLevel((Number(level[1]) || null) as typeof HEADING_LEVELS[number] | null)
  } else if (tool) {
    void apply(tool)
  } else {
    return
  }
  event.preventDefault()
}

/**
 * Adds a block at the end of the text, after a blank line, and puts the caret after it.
 * @param block The Markdown added.
 */
async function append (block: string): Promise<void> {
  preview.value = false
  body.value = body.value.trim() ? `${body.value.trimEnd()}\n\n${block}` : block
  await nextTick()
  if (mode.value === 'rich') {
    richEditor.value?.focus(true)
    return
  }
  field.value?.focus()
  field.value?.setSelectionRange(body.value.length, body.value.length)
}

/**
 * Gives the lines where the caret is, or the lines chosen, a style: normal text, or a heading of a level.
 * @param level The level of heading, from 1, the biggest, null for normal text.
 */
async function setLevel (level: typeof HEADING_LEVELS[number] | null): Promise<void> {
  if (mode.value === 'rich') {
    richEditor.value?.setLevel(level)
    return
  }
  const element = field.value
  const start = body.value.lastIndexOf('\n', (element?.selectionStart ?? body.value.length) - 1) + 1
  const ends = body.value.indexOf('\n', element?.selectionEnd ?? body.value.length)
  const end = ends === -1 ? body.value.length : ends
  const lines = body.value.slice(start, end).split('\n').map(line => `${level ? `${'#'.repeat(level)} ` : ''}${line.replace(/^#{1,6}\s+/, '')}`).join('\n')
  body.value = `${body.value.slice(0, start)}${lines}${body.value.slice(end)}`
  await nextTick()
  element?.focus()
  element?.setSelectionRange(start + lines.length, start + lines.length)
  track()
}

/**
 * Gives a key pressed in the rich editor to the suggestions, then sends the text with Cmd or Ctrl and Enter, shows the
 * preview with Cmd or Ctrl, Shift and P, and asks for the address of a link with Cmd or Ctrl and K; the editor itself
 * gives the styles of the text.
 * @param event The key pressed.
 * @returns Whether the key was taken here.
 */
function richKey (event: KeyboardEvent): boolean {
  if (choose(event)) {
    return true
  }
  const combo = comboName(event)
  if (combo === 'mod+enter') {
    void submit(reviewOnly.value)
  } else if (combo === 'mod+shift+p') {
    preview.value = true
  } else if (combo === 'mod+k') {
    linkHref.value = 'https://'
  } else {
    return false
  }
  event.preventDefault()
  return true
}

/**
 * Adds the link asked for to the rich editor, then closes its field.
 */
function addLink (): void {
  const href = linkHref.value?.trim()
  linkHref.value = null
  if (href && href !== 'https://') {
    richEditor.value?.link(href)
  }
}

/**
 * Gives the focus to where the text is written, the caret at its end.
 */
async function focusEnd (): Promise<void> {
  preview.value = false
  await nextTick()
  if (mode.value === 'rich') {
    richEditor.value?.focus(true)
    return
  }
  field.value?.focus()
  field.value?.setSelectionRange(body.value.length, body.value.length)
}

defineExpose({ append, focus: focusEnd })

/**
 * Sends the text, keeping it with the reason when the forge refuses it, emptying the field once sent; a text typed
 * meanwhile stays to be sent, replacing the one sent when the composer edits a text.
 * @param pending Whether it waits in the review of the person.
 * @param close Whether the item is closed, or opened again, once it is sent.
 */
async function submit (pending = false, close = false): Promise<void> {
  if (!props.send || (!body.value.trim() && !props.optional) || sending.value) {
    return
  }
  sending.value = true
  const sent = body.value
  error.value = await props.send(sent, { internal: asInternal.value, resolve: resolve.value, pending, thread: props.threadable === true && thread.value, close, base })
  sending.value = false
  if (error.value === null) {
    if (props.initial !== undefined) {
      base = sent
    }
    if (body.value === sent) {
      body.value = ''
    }
    keepNow(body.value)
    preview.value = false
    resolve.value = false
    if (!body.value.trim()) {
      emit('sent')
    }
  }
}

/**
 * Closes the composer without sending, forgetting the text being written.
 */
function cancel (): void {
  keepNow('')
  emit('cancel')
}

watch(keptDraft, draft => {
  if (draft !== null && !changed && body.value === (props.initial ?? '')) {
    base = replacedText()
    body.value = draft
  }
})
watch(body, text => {
  changed = true
  if (!props.draftSlot) {
    return
  }
  if (keeping !== null) {
    clearTimeout(keeping)
  }
  keeping = setTimeout(() => keepNow(text), DRAFT_KEEP_DELAY_MS)
})
onBeforeUnmount(() => {
  if (keeping !== null) {
    keepNow(body.value)
  }
  expanded.value = false
})
</script>

<template>
  <GitExpandable
    v-model:expanded="expanded"
    title="Write"
  >
    <div
      class="space-y-2"
      :class="[filling && 'flex min-h-0 flex-1 flex-col', expanded && 'p-4']"
    >
      <div
        ref="box"
        class="relative rounded-lg border bg-card focus-within:border-ring"
        :class="filling && 'flex min-h-0 flex-1 flex-col'"
      >
        <div class="group/toolbar relative flex items-center rounded-t-lg border-b bg-muted/40 py-1 pl-1.5 text-xs">
          <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-scroll pr-9 whitespace-nowrap *:shrink-0 [&::-webkit-scrollbar]:h-0.5 [&::-webkit-scrollbar-thumb]:border-0 [&::-webkit-scrollbar-thumb]:bg-transparent group-hover/toolbar:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/40">
            <button
              v-for="choice in (['rich', 'text'] as const)"
              :key="choice"
              type="button"
              class="rounded-md px-2.5 py-1"
              :class="!preview && mode === choice ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              :aria-pressed="!preview && mode === choice"
              @click="mode = choice; preview = false"
            >
              {{ choice === "rich" ? "Rich text" : "Markdown" }}
            </button>
            <button
              type="button"
              class="rounded-md px-2.5 py-1"
              :class="preview ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              :aria-pressed="preview"
              @click="preview = true"
            >
              Preview
            </button>
            <template v-if="!preview">
              <span class="mx-1 h-4 w-px bg-border" />
              <DropdownMenuRoot>
                <DropdownMenuTrigger as-child>
                  <button
                    type="button"
                    class="flex items-center gap-1 rounded-sm px-1.5 py-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                    aria-label="Text style"
                    @mousedown.prevent
                  >
                    <Heading class="size-3.5" />
                    <span v-if="mode === 'rich'">{{ richLevel ? `Heading ${richLevel}` : "Normal text" }}</span>
                    <ChevronDown class="size-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent
                    align="start"
                    :side-offset="4"
                    class="z-50 min-w-40 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
                    @close-auto-focus="menuClosed"
                  >
                    <p class="border-b px-2 pt-1 pb-1.5 text-xs font-semibold">
                      Text style
                    </p>
                    <DropdownMenuItem
                      v-for="level in [null, ...HEADING_LEVELS]"
                      :key="String(level)"
                      class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1 outline-none data-highlighted:bg-accent"
                      @select="fromMenu(() => setLevel(level))"
                    >
                      <Check
                        class="size-3.5 shrink-0"
                        :class="mode !== 'rich' || richLevel !== level ? 'invisible' : ''"
                      />
                      <span :class="level === null ? 'text-sm' : ['text-xl', 'text-lg', 'text-base', 'text-sm', 'text-xs', 'text-xs text-muted-foreground'][level - 1] + ' font-semibold'">
                        {{ level === null ? "Normal text" : `Heading ${level}` }}
                      </span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>
              <template
                v-for="(group, index) in tools"
                :key="index"
              >
                <span class="mx-1 h-4 w-px bg-border" />
                <Hint
                  v-for="tool in group"
                  :key="tool.label"
                  :label="tool.label"
                  :keys="tool.key ? comboLabel(tool.key) : undefined"
                >
                  <button
                    type="button"
                    class="rounded-sm p-1.5 hover:bg-accent hover:text-foreground"
                    :class="mode === 'rich' && tool.rich && richActive.includes(tool.rich) ? 'bg-accent text-foreground' : 'text-muted-foreground'"
                    :aria-label="tool.label"
                    :aria-pressed="mode === 'rich' && tool.rich ? richActive.includes(tool.rich) : undefined"
                    @mousedown.prevent
                    @click="apply(tool)"
                  >
                    <component
                      :is="tool.icon"
                      class="size-3.5"
                    />
                  </button>
                </Hint>
              </template>
              <span class="mx-1 h-4 w-px bg-border" />
              <DropdownMenuRoot>
                <DropdownMenuTrigger as-child>
                  <button
                    type="button"
                    class="flex items-center gap-0.5 rounded-sm p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    aria-label="More options"
                    @mousedown.prevent
                  >
                    <Plus class="size-3.5" />
                    <ChevronDown class="size-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent
                    align="start"
                    :side-offset="4"
                    class="z-50 min-w-48 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
                    @close-auto-focus="menuClosed"
                  >
                    <p class="border-b px-2 pt-1 pb-1.5 text-xs font-semibold">
                      More options
                    </p>
                    <DropdownMenuItem
                      v-for="tool in moreTools"
                      :key="tool.label"
                      class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1 text-sm outline-none data-highlighted:bg-accent"
                      @select="fromMenu(() => apply(tool))"
                    >
                      <component
                        :is="tool.icon"
                        class="size-3.5 shrink-0 text-muted-foreground"
                      />
                      {{ tool.label }}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>
              <ForgeSavedReplies
                v-if="forge"
                v-model:open="savedOpen"
                :forge-key="forge.forgeKey"
                :provider="forge.provider"
                :base-url="forge.baseUrl"
                @insert="content => insertSaved(content)"
              />
              <Hint
                v-if="suggestion !== undefined"
                label="Suggest a change of the code"
              >
                <button
                  type="button"
                  class="rounded-sm p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  aria-label="Suggest a change of the code"
                  @mousedown.prevent
                  @click="apply({ label: 'Suggestion', icon: FileDiff, insert: `${suggestion}{}` })"
                >
                  <FileDiff class="size-3.5" />
                </button>
              </Hint>
              <Hint :label="attachable ? 'Attach files, or paste or drop them in the text' : 'GitHub takes no attached files from its API: drop them on its page'">
                <span class="inline-flex">
                  <button
                    type="button"
                    class="rounded-sm p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent"
                    aria-label="Attach files"
                    :disabled="!attachable"
                    @mousedown.prevent
                    @click="fileInput?.click()"
                  >
                    <LoaderCircle
                      v-if="uploading"
                      class="size-3.5 animate-spin"
                    />
                    <Paperclip
                      v-else
                      class="size-3.5"
                    />
                  </button>
                </span>
              </Hint>
              <input
                ref="fileInput"
                type="file"
                multiple
                class="hidden"
                @change="event => { const input = event.target as HTMLInputElement; void attach([...(input.files ?? [])]); input.value = '' }"
              >
            </template>
          </div>
          <div class="absolute inset-y-0 right-0 rounded-tr-lg bg-card">
            <div class="flex h-full items-center rounded-tr-lg bg-muted/40 px-1.5 pb-0.5">
              <Hint :label="expanded ? 'Back to the page' : 'Full screen'">
                <button
                  type="button"
                  class="rounded-sm p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  :aria-label="expanded ? 'Back to the page' : 'Full screen'"
                  @mousedown.prevent
                  @click="expanded = !expanded"
                >
                  <component
                    :is="expanded ? Minimize2 : Maximize2"
                    class="size-3.5"
                  />
                </button>
              </Hint>
            </div>
          </div>
        </div>
        <form
          v-if="linkHref !== null && !preview && mode === 'rich'"
          class="flex items-center gap-2 border-b px-3 py-1.5 text-xs"
          @submit.prevent="addLink"
        >
          <Link class="size-3.5 shrink-0 text-muted-foreground" />
          <input
            v-model="linkHref"
            class="h-7 min-w-0 flex-1 rounded-sm border bg-transparent px-2 text-sm outline-none focus:border-ring"
            aria-label="Address of the link"
            autofocus
            @keydown.esc.prevent="linkHref = null; richEditor?.focus()"
          >
          <Button
            type="submit"
            size="sm"
            class="h-7"
          >
            Add link
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            class="h-7"
            @click="linkHref = null; richEditor?.focus()"
          >
            Cancel
          </Button>
        </form>
        <ForgeRichEditor
          v-if="!preview && mode === 'rich'"
          ref="richEditor"
          v-model="body"
          :class="filling && 'min-h-0 flex-1 overflow-auto [&_.forge-rich-content]:max-h-none [&_.forge-rich-content]:min-h-full'"
          :placeholder="placeholder ?? 'Write a comment'"
          :takes-files="attachable"
          :base-url="forge?.baseUrl"
          :media="richMedia"
          :handle-key="richKey"
          @typing="typing => richTyping = typing"
          @active="(commands, level) => { richActive = commands; richLevel = level }"
          @files="files => attach(files)"
          @blur="blurred"
        />
        <textarea
          v-else-if="!preview"
          ref="field"
          v-model="body"
          class="block min-h-24 w-full bg-transparent px-3 py-2 text-sm leading-relaxed field-sizing-content outline-none placeholder:text-muted-foreground"
          :class="filling ? 'flex-1' : 'max-h-[60vh] resize-y'"
          :placeholder="placeholder ?? 'Write a comment, in Markdown'"
          :aria-label="placeholder ?? 'Comment'"
          :aria-expanded="completions.length > 0"
          aria-autocomplete="list"
          @keydown="shortcut"
          @input="track"
          @click="track"
          @keyup="track"
          @blur="blurred"
          @paste="event => take(event.clipboardData?.files, event)"
          @dragover.prevent
          @drop="event => take(event.dataTransfer?.files, event)"
        />
        <Teleport to="body">
          <div
            v-if="query && anchor && (completions.length || asked)"
            ref="suggestionBox"
            class="pointer-events-auto fixed z-50 flex max-w-[calc(100vw-16px)] flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-lg"
            :style="{ left: `${anchor.left}px`, top: anchor.top === null ? undefined : `${anchor.top}px`, bottom: anchor.bottom === null ? undefined : `${anchor.bottom}px`, width: `${SUGGESTIONS_WIDTH}px`, maxHeight: `${SUGGESTIONS_HEIGHT}px` }"
          >
            <input
              :value="searched"
              class="mb-1 h-7 w-full shrink-0 rounded-sm border bg-transparent px-2 text-sm outline-none focus:border-ring"
              placeholder="Search"
              aria-label="Search the suggestions"
              @input="listSearch = ($event.target as HTMLInputElement).value"
              @keydown="choose"
              @blur="blurred"
            >
            <p
              v-if="answered?.error"
              class="px-2 py-1.5 text-sm text-destructive"
            >
              {{ answered.error }}
            </p>
            <p
              v-else-if="!completions.length"
              class="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground"
            >
              <LoaderCircle
                v-if="reading"
                class="size-3.5 animate-spin"
              />
              {{ reading ? "Searching…" : "Nothing matches." }}
            </p>
            <div
              v-else
              ref="suggestionList"
              class="min-h-0 overflow-x-hidden overflow-y-auto"
              role="listbox"
              aria-label="Suggestions"
            >
              <button
                v-for="(completion, index) in completions"
                :key="completion.text"
                type="button"
                role="option"
                :aria-selected="index === active"
                class="flex w-full min-w-0 shrink-0 items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm"
                :class="index === active && 'bg-accent'"
                @mousedown.prevent
                @mouseenter="active = index"
                @click="complete(completion)"
              >
                <GitAuthorAvatar
                  v-if="completion.user"
                  :name="completion.user.name"
                  :email="completion.user.username"
                  :url="completion.user.avatarUrl"
                  :size="20"
                />
                <component
                  :is="forgeReferenceIcon(completion.reference.kind, completion.reference.state).icon"
                  v-else-if="completion.reference"
                  class="size-4 shrink-0"
                  :class="forgeReferenceIcon(completion.reference.kind, completion.reference.state).class"
                />
                <span
                  v-else-if="completion.color !== undefined"
                  class="size-3 shrink-0 rounded-full"
                  :style="{ backgroundColor: completion.color ?? 'currentColor' }"
                />
                <span
                  v-if="completion.reference"
                  class="shrink-0 font-mono text-xs text-muted-foreground"
                >{{ completion.detail }}</span>
                <span
                  class="min-w-0 flex-1 truncate"
                  :title="completion.label"
                >{{ completion.label }}</span>
                <span
                  v-if="completion.detail && !completion.reference"
                  class="max-w-[45%] min-w-0 shrink truncate text-xs text-muted-foreground"
                  :title="completion.detail"
                >{{ completion.detail }}</span>
              </button>
              <LoadMore
                v-if="asked && forge"
                :loading="reading"
                :available="Boolean(answered?.next)"
                :count="completions.length"
                margin="0px 0px 80px 0px"
                @more="forgeListsStore.readMoreOptions(forge.forgeKey, asked)"
              />
            </div>
          </div>
        </Teleport>
        <MarkdownPreview
          v-if="preview"
          class="min-h-24 px-3 py-2"
          :class="filling && 'min-h-0 flex-1 overflow-auto'"
          compact
          :source="body || '*Nothing to preview*'"
          :html="rendered?.html"
          :base-url="forge?.baseUrl"
          :media="rendered?.media"
        />
        <p
          v-if="error"
          class="rounded-b-lg border-t bg-destructive/5 px-3 py-1.5 text-xs text-destructive"
        >
          {{ error }}
        </p>
      </div>
      <div
        v-if="send"
        class="flex flex-wrap items-center gap-x-4 gap-y-2"
      >
        <label
          v-if="resolveLabel"
          class="flex items-center gap-1.5 text-xs"
        >
          <Checkbox v-model="resolve" />
          {{ resolveLabel }}
        </label>
        <label
          v-if="internal"
          class="flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <Checkbox v-model="asInternal" />
          Internal note, seen by the members of the project only
        </label>
        <div class="ml-auto flex items-center gap-2">
          <Button
            v-if="cancellable"
            variant="ghost"
            size="sm"
            class="h-7"
            @click="cancel"
          >
            Cancel
          </Button>
          <Button
            v-if="closeLabel && body.trim()"
            size="sm"
            variant="outline"
            class="h-7"
            :disabled="sending"
            @click="submit(false, true)"
          >
            {{ closeLabel }}
          </Button>
          <Button
            v-if="reviewLabel"
            size="sm"
            variant="outline"
            class="h-7"
            :disabled="!body.trim() || sending"
            @click="submit(true)"
          >
            {{ reviewLabel }}
          </Button>
          <div
            v-if="!reviewOnly"
            class="flex"
          >
            <Button
              size="sm"
              class="h-7 gap-1.5"
              :class="threadable && 'rounded-r-none'"
              :disabled="(!body.trim() && !optional) || sending"
              @click="submit(false)"
            >
              <LoaderCircle
                v-if="sending"
                class="size-3.5 animate-spin"
              />
              {{ threadable && thread ? "Start thread" : submitLabel }}
            </Button>
            <DropdownMenuRoot v-if="threadable">
              <DropdownMenuTrigger as-child>
                <Button
                  size="icon"
                  class="size-7 rounded-l-none border-l border-primary-foreground/20"
                  aria-label="Comment or start a thread"
                  :disabled="sending"
                >
                  <ChevronDown class="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuPortal>
                <DropdownMenuContent
                  align="end"
                  :side-offset="4"
                  class="z-50 w-72 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
                >
                  <DropdownMenuItem
                    v-for="choice in [false, true]"
                    :key="String(choice)"
                    class="flex cursor-default gap-2 rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                    @select="thread = choice"
                  >
                    <Check
                      class="mt-0.5 size-3.5 shrink-0"
                      :class="thread !== choice && 'invisible'"
                    />
                    <span>
                      <span class="block text-sm font-medium">{{ choice ? "Start thread" : submitLabel }}</span>
                      <span class="block text-xs text-muted-foreground">{{ choice ? "Discuss a specific point. Reviewers can resolve it." : "Add a general comment, with no thread to resolve." }}</span>
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenuPortal>
            </DropdownMenuRoot>
          </div>
        </div>
      </div>
    </div>
  </GitExpandable>
</template>

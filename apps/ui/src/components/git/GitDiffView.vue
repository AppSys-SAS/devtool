<script setup lang="ts">
import { computed, defineAsyncComponent, inject, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { Code, Columns2, Eye, FoldVertical, Highlighter, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, Pin, PinOff, Rows2, Space, UnfoldVertical, WholeWord } from '@lucide/vue'
import { type ForgeCommentLines, type GitDiffContent, type GitLineChange, type GitLinesAction, MAX_CHANGE_BYTES } from '@appsys-sas/devtool-shared'
import type { DiffAnchor, DiffCommentTarget } from '@/components/DiffEditor.vue'
import { GIT_EXPANDABLE } from '@/components/git/GitExpandable.vue'
import GitDiffSides from '@/components/git/GitDiffSides.vue'
import GitMediaDiff from '@/components/git/GitMediaDiff.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import { Button } from '@/components/ui/button'
import { type DiffWordHighlight, useDiffPreferences } from '@/composables/useDiffPreferences'
import { formatBytes } from '@/lib/format'
import { type DiffChoice, NO_CHOICE } from '@/lib/staging'

const props = defineProps<{
  /** The path of the file, null when no file is chosen. */
  path: string | null
  /** The diff, null while it is read. */
  content: GitDiffContent | null
  /** Why the diff could not be read. */
  error?: string | null
  /** Which lines of the diff can be changed one by one: those of the working tree, of the index, or none. */
  lines?: 'unstaged' | 'staged' | null
  /** Whether a change of lines cannot start now. */
  busy?: boolean
  /** Whether the version after is the file on disk, which can then be edited and saved; false by default. */
  editable?: boolean
  /** The fingerprint of the file on disk as the diff read it, null when it cannot be written. */
  written?: string | null
  /** The edits of the file not written yet, shown over it; none by default. */
  draft?: string | null
  /** The name of those edits, given back when they change. */
  draftKey?: string
  /** Whether the edits are being written. */
  saving?: boolean
  /** The places of the diff of the file the page shows its own content under; none by default. */
  anchors?: DiffAnchor[]
  /** Whether a button next to each line asks to comment on it. */
  commentable?: boolean
  /** The lines of each version that may be commented on; any line when null. */
  commentLines?: ForgeCommentLines | null
}>()

const emit = defineEmits<{
  /** Asks to stage, unstage or throw away changes of the diff, chosen against the file as edited when it is. */
  lines: [action: GitLinesAction, changes: GitLineChange[], edited: string | null]
  /** Tells the edits of the file, null once there are none, with the fingerprint of the file they start from. */
  edit: [key: string, text: string | null, written: string | null]
  /** Asks to write the edits of the file. */
  save: []
  /** Gives the element of each place the page shows its content under, by the key of the place. */
  zones: [elements: Record<string, HTMLElement>]
  /** Asks to comment on lines of the file. */
  comment: [target: DiffCommentTarget]
}>()

/** The key of the place of the diff to bring into view once it is placed, set back to null when it is shown. */
const revealed = defineModel<string | null>('revealed', { default: null })

const diffEditor = useTemplateRef<{
  save: () => void
  discardEdits: () => void
  editedText: () => string | null
  revertLines: (changes: GitLineChange[], from: string) => boolean
  flushEdits: () => void
}>('diffEditor')
/** What the diff shows of a file: its diff and its edits, as given with it. */
interface ShownFile {
  path: string
  content: GitDiffContent
  draft: string | null
  draftKey: string | undefined
  written: string | null
  editable: boolean
}
/** The file chosen, once its diff is read. */
const live = computed<ShownFile | null>(() => (props.path !== null && props.content
  ? { path: props.path, content: props.content, draft: props.draft ?? null, draftKey: props.draftKey, written: props.written ?? null, editable: Boolean(props.editable) }
  : null))
/** The file shown last, kept shown while the diff of the file chosen next is read. */
const kept = shallowRef<ShownFile | null>(null)
watch(live, value => {
  if (value !== null || props.path === null || props.error) {
    kept.value = value
  }
}, { immediate: true })
/** The file shown: the one chosen once its diff is read, the one shown before meanwhile. */
const shown = computed(() => live.value ?? kept.value)
/** The diff shown. */
const shownContent = computed(() => shown.value?.content ?? null)
/** Whether the editor still shows the file shown before while it makes the file chosen ready. */
const swapping = ref(false)
/** Whether the file shown is the one shown before, the diff of the file chosen being read or made ready. */
const stale = computed(() => (live.value === null && shown.value !== null) || swapping.value)
/** Whether the file shown has edits not written yet. */
const dirty = computed(() => shown.value?.draft != null)

/**
 * Throws the edits of the file chosen away, the file shown as it is now; nothing while the file shown is another one.
 */
function discardEdits (): void {
  if (!stale.value) {
    diffEditor.value?.discardEdits()
  }
}

/**
 * Takes changes back in the file chosen as edited, then asks to write it.
 * @param changes The changes.
 * @param from The file as edited when they were chosen.
 * @returns Whether they were taken back: false when the file was edited since, or the file shown is another one.
 */
function revertLines (changes: GitLineChange[], from: string): boolean {
  return !stale.value && (diffEditor.value?.revertLines(changes, from) ?? false)
}

/**
 * Tells the edits typed last at once, without waiting for more typing.
 */
function flushEdits (): void {
  diffEditor.value?.flushEdits()
}

defineExpose({ discardEdits, revertLines, flushEdits })
/** Whether the file has line endings an edit would change elsewhere: mixed, or lone carriage returns. */
const odd = computed(() => shownContent.value?.kind === 'text' && (/\r(?!\n)/.test(shownContent.value.after) || (/\r\n/.test(shownContent.value.after) && /(?<!\r)\n/.test(shownContent.value.after))))
/** Whether the version after can be edited now: the file chosen, read. */
const canEdit = computed(() => !stale.value && Boolean(shown.value?.editable) && shown.value?.written != null && shownContent.value?.kind === 'text' && !rendered.value && !odd.value)

/** What the selections and the cursor choose of the changes. */
const selection = ref<DiffChoice>(NO_CHOICE)
const lineActions = computed<{ action: GitLinesAction, label: string, destructive: boolean }[]>(() => (props.lines === 'staged'
  ? [{ action: 'unstage', label: 'Unstage', destructive: false }]
  : props.lines === 'unstaged' ? [{ action: 'stage', label: 'Stage', destructive: false }, { action: 'discard', label: 'Discard', destructive: true }] : []))
/** The icon of each change of lines, offered on every changed block of the diff. */
const BLOCK_ICONS: Record<GitLinesAction, string> = { stage: 'add', unstage: 'remove', discard: 'discard' }
const blockActions = computed(() => lineActions.value.map(entry => ({ id: entry.action, title: `${entry.label} this change, or the lines selected in it`, icon: BLOCK_ICONS[entry.action] })))

/**
 * Gives the changes an action takes from a choice, as VS Code does: the parts covered to stage or unstage, the changes
 * touched whole to throw away.
 * @param action The action.
 * @param choice The choice.
 * @returns The changes.
 */
function changesFor (action: GitLinesAction, choice: DiffChoice): GitLineChange[] {
  return action === 'discard' ? choice.whole : choice.partial
}

/**
 * Asks for an action on one block of the diff, or the part of it selected, unless a change of lines runs.
 * @param action The action.
 * @param choice The block, or its part selected.
 */
function changeBlock (action: string, choice: DiffChoice): void {
  const entry = lineActions.value.find(candidate => candidate.action === action)
  if (entry) {
    changeLines(entry.action, choice)
  }
}

/**
 * Asks for an action on the changes of a choice, with the file as edited, unless a change of lines or a write runs.
 * @param action The action.
 * @param choice The choice.
 */
function changeLines (action: GitLinesAction, choice: DiffChoice): void {
  if (!props.busy && !props.saving && !stale.value) {
    emit('lines', action, changesFor(action, choice), diffEditor.value?.editedText() ?? null)
  }
}

watch(() => props.path, () => {
  selection.value = NO_CHOICE
})

const DiffEditor = defineAsyncComponent(() => import('@/components/DiffEditor.vue'))
const MarkdownPreview = defineAsyncComponent(() => import('@/components/files/MarkdownPreview.vue'))
/** The files whose change can be shown rendered rather than as code, by extension. */
const PREVIEWS: Record<string, 'markdown' | 'svg'> = { '.md': 'markdown', '.markdown': 'markdown', '.svg': 'svg' }
const sideBySide = useLocalStorage('devtool-git-diff-side-by-side', false)
/** Whether the changes of files that can be rendered are shown rendered. */
const preview = useLocalStorage('devtool-git-diff-preview', false)
/** Whether this change is shown rendered: never while the file has edits, which only the code shows. */
const previewing = computed(() => preview.value && !dirty.value)
/** How the change of the file can be rendered, null when it is shown as code only. */
const previewKind = computed(() => {
  const extension = /\.[^./]+$/.exec(shown.value?.path ?? '')?.[0].toLowerCase() ?? ''
  return shownContent.value?.kind === 'text' ? PREVIEWS[extension] ?? null : null
})
/**
 * The change shown rendered: both Markdown texts, or the addresses of both pictures of an SVG with their sizes; null
 * when shown as code, or when both texts are empty and nothing would be drawn.
 */
const rendered = computed(() => {
  const content = shownContent.value
  if (!previewing.value || content?.kind !== 'text' || !previewKind.value || (!content.before && !content.after)) {
    return null
  }
  if (previewKind.value === 'markdown') {
    return { kind: 'markdown' as const, before: content.before, after: content.after }
  }
  const picture = (text: string): { address: string, size: number } | null => (text ? { address: `data:image/svg+xml;base64,${base64Of(text)}`, size: new TextEncoder().encode(text).length } : null)
  return { kind: 'svg' as const, before: picture(content.before), after: picture(content.after) }
})
/** Whether the change is shown as media or rendered, where the options of the code diff do nothing. */
const noCode = computed(() => shownContent.value?.kind === 'media' || rendered.value !== null)

/**
 * Encodes a text in base64, from its UTF-8 bytes.
 * @param text The text.
 * @returns The base64 form.
 */
function base64Of (text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  }
  return btoa(binary)
}
const { collapsed, sticky, ignoreWhitespace, wordHighlight } = useDiffPreferences()

/** What the button of each highlight of the changed words tells, and the highlight a click on it moves to. */
const WORD_HIGHLIGHTS: Record<DiffWordHighlight, { title: string, next: DiffWordHighlight }> = {
  aligned: { title: 'Words highlighted in the lines matching a line of the other side; click to highlight them in every changed line', next: 'all' },
  all: { title: 'Words highlighted in every changed line; click to highlight none', next: 'none' },
  none: { title: 'No word highlighted; click to highlight them in the lines matching a line of the other side', next: 'aligned' }
}
/** The area this diff fills, which can be enlarged to the window, null outside one. */
const area = inject(GIT_EXPANDABLE, null)

const note = computed(() => {
  const content = shownContent.value
  if (!content) {
    return null
  }
  const sizes = 'beforeSize' in content ? [content.beforeSize, content.afterSize].filter((size): size is number => size !== null).map(formatBytes).join(' → ') : ''
  switch (content.kind) {
    case 'text':
    case 'media':
      return null
    case 'folder':
      return 'A folder or a submodule: no diff, its files are not listed one by one.'
    case 'binary':
      return `Binary file${sizes ? ` (${sizes})` : ''}: no diff.`
    case 'tooLarge':
      return `File too large for a diff${sizes ? ` (${sizes})` : ''}, the limit is ${formatBytes(MAX_CHANGE_BYTES)} on each side.`
  }
  const unknown: never = content
  return unknown
})
</script>

<template>
  <div class="flex size-full min-h-0 flex-col">
    <div class="flex h-8 shrink-0 items-center gap-2 overflow-x-auto border-b px-2 [scrollbar-width:none]">
      <Button
        v-if="area?.expanded.value && area.sideHidden"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="area.sideHidden.value ? 'Show the files' : 'Hide the files'"
        :aria-pressed="!area.sideHidden.value"
        @click="area.sideHidden.value = !area.sideHidden.value"
      >
        <PanelLeftOpen
          v-if="area.sideHidden.value"
          class="size-3.5"
        />
        <PanelLeftClose
          v-else
          class="size-3.5"
        />
      </Button>
      <span
        class="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
        :title="path ?? undefined"
      >{{ path ?? 'Choose a file' }}</span>
      <slot name="actions" />
      <span
        v-if="editable && odd && !rendered"
        class="shrink-0 text-xs text-muted-foreground"
        title="Saving would change line endings not edited"
      >Read-only: mixed line endings</span>
      <template v-if="dirty && shownContent?.kind === 'text'">
        <Button
          size="sm"
          variant="outline"
          class="h-6 shrink-0 px-2 text-xs"
          title="Throw the edits away and show the file as it is on disk"
          :disabled="saving || stale"
          @click="discardEdits"
        >
          Revert
        </Button>
        <Button
          v-if="canEdit"
          size="sm"
          class="h-6 shrink-0 px-2 text-xs"
          :disabled="busy || saving"
          :title="saving ? 'Writing the file' : 'Write the file with the edits (Cmd+S or Ctrl+S)'"
          @click="diffEditor?.save()"
        >
          {{ saving ? 'Saving' : 'Save' }}
        </Button>
      </template>
      <div
        v-if="lineActions.length && shownContent?.kind === 'text' && !rendered"
        class="surface flex shrink-0 overflow-hidden rounded-md border"
      >
        <Button
          v-for="entry in lineActions"
          :key="entry.action"
          size="sm"
          variant="ghost"
          :class="['h-6 rounded-none border-r px-2 text-xs last:border-r-0', entry.destructive && 'text-destructive']"
          :disabled="busy || saving || stale || !changesFor(entry.action, selection).length"
          :title="changesFor(entry.action, selection).length ? `${entry.label} the changes the selection or the cursor touches` : 'Select changed lines, or put the cursor on a change'"
          @click="changeLines(entry.action, selection)"
        >
          {{ entry.label }} selection
        </Button>
      </div>
      <Button
        v-if="previewKind"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="dirty ? 'Save or undo the edits first' : preview ? 'Show the code' : 'Show the preview'"
        :aria-pressed="previewing"
        :disabled="dirty"
        @click="preview = !preview"
      >
        <Code
          v-if="previewing"
          class="size-3.5"
        />
        <Eye
          v-else
          class="size-3.5"
        />
      </Button>
      <Button
        v-if="!noCode"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="collapsed ? 'Show the whole file' : 'Collapse the unchanged lines'"
        :aria-pressed="collapsed"
        @click="collapsed = !collapsed"
      >
        <UnfoldVertical
          v-if="collapsed"
          class="size-3.5"
        />
        <FoldVertical
          v-else
          class="size-3.5"
        />
      </Button>
      <Button
        v-if="!noCode"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="ignoreWhitespace ? 'Show the changes of spaces at the start and the end of lines' : 'Hide the changes of spaces at the start and the end of lines'"
        :aria-pressed="ignoreWhitespace"
        @click="ignoreWhitespace = !ignoreWhitespace"
      >
        <span class="relative inline-flex">
          <Space class="size-3.5" />
          <svg
            v-if="!ignoreWhitespace"
            class="absolute inset-0 size-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          ><line
            x1="2"
            y1="2"
            x2="22"
            y2="22"
          /></svg>
        </span>
      </Button>
      <Button
        v-if="!noCode"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="WORD_HIGHLIGHTS[wordHighlight].title"
        @click="wordHighlight = WORD_HIGHLIGHTS[wordHighlight].next"
      >
        <span class="relative inline-flex">
          <WholeWord
            v-if="wordHighlight === 'aligned'"
            class="size-3.5"
          />
          <Highlighter
            v-else
            class="size-3.5"
          />
          <svg
            v-if="wordHighlight === 'none'"
            class="absolute inset-0 size-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          ><line
            x1="2"
            y1="2"
            x2="22"
            y2="22"
          /></svg>
        </span>
      </Button>
      <Button
        v-if="!noCode"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="sticky ? 'Stop keeping the enclosing lines at the top' : 'Keep the enclosing lines at the top while scrolling'"
        :aria-pressed="sticky"
        @click="sticky = !sticky"
      >
        <PinOff
          v-if="sticky"
          class="size-3.5"
        />
        <Pin
          v-else
          class="size-3.5"
        />
      </Button>
      <Button
        v-if="!noCode"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="sideBySide ? 'Show in one column' : 'Show side by side'"
        :aria-pressed="sideBySide"
        @click="sideBySide = !sideBySide"
      >
        <Rows2
          v-if="sideBySide"
          class="size-3.5"
        />
        <Columns2
          v-else
          class="size-3.5"
        />
      </Button>
      <Button
        v-if="area"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="area.expanded.value ? 'Back to the page' : 'Fill the window'"
        @click="area.expanded.value = !area.expanded.value"
      >
        <Minimize2
          v-if="area.expanded.value"
          class="size-3.5"
        />
        <Maximize2
          v-else
          class="size-3.5"
        />
      </Button>
    </div>
    <slot name="top" />
    <div class="relative min-h-0 flex-1">
      <p
        v-if="error"
        class="p-3 text-sm text-destructive"
      >
        {{ error }}
      </p>
      <p
        v-else-if="!path"
        class="p-3 text-sm text-muted-foreground"
      >
        Choose a file to see its diff.
      </p>
      <LoadingRows
        v-else-if="!shownContent"
        label="Reading the diff"
        :rows="14"
        dense
      />
      <p
        v-else-if="note"
        class="p-3 text-sm text-muted-foreground"
      >
        {{ note }}
      </p>
      <GitMediaDiff
        v-else-if="rendered?.kind === 'svg'"
        mime="image/svg+xml"
        :before="rendered.before?.address ?? null"
        :after="rendered.after?.address ?? null"
        :before-size="rendered.before?.size ?? null"
        :after-size="rendered.after?.size ?? null"
      />
      <GitDiffSides
        v-else-if="rendered?.kind === 'markdown'"
        v-slot="{ side }"
        :before="rendered.before !== ''"
        :after="rendered.after !== ''"
        data-testid="git-markdown-diff"
      >
        <div class="surface min-h-32 flex-1 overflow-auto rounded-md border p-3">
          <MarkdownPreview :source="rendered[side]" />
        </div>
      </GitDiffSides>
      <DiffEditor
        v-else-if="shownContent.kind === 'text' && shown"
        ref="diffEditor"
        v-model:revealed="revealed"
        :path="shown.path"
        :before="shownContent.before"
        :after="shownContent.after"
        :side-by-side="sideBySide"
        :collapsed="collapsed"
        :ignore-whitespace="ignoreWhitespace"
        :word-highlight="wordHighlight"
        :sticky="sticky"
        :block-actions="blockActions"
        :editable="canEdit && !saving"
        :written="shown.written"
        :draft="shown.draft"
        :draft-key="shown.draftKey"
        :anchors="shown.path === path ? anchors : undefined"
        :commentable="commentable"
        :comment-lines="shown.path === path ? commentLines : { old: [], new: [] }"
        @zones="elements => emit('zones', elements)"
        @comment="target => emit('comment', target)"
        @choose="choice => selection = choice"
        @block="changeBlock"
        @edit="(key, text, from) => emit('edit', key, text, from)"
        @save="!busy && !saving && !stale && emit('save')"
        @swapping="value => swapping = value"
      />
      <GitMediaDiff
        v-else-if="shownContent.kind === 'media'"
        :mime="shownContent.mime"
        :before="shownContent.before"
        :after="shownContent.after"
        :before-size="shownContent.beforeSize"
        :after-size="shownContent.afterSize"
      />
      <div
        v-if="stale && !error"
        class="appear-late absolute inset-0 flex items-start justify-center bg-background/60 pt-6"
        role="status"
        aria-label="Reading the diff"
      >
        <span class="rounded-md border bg-card px-2 py-1 text-xs text-muted-foreground">Reading the diff</span>
      </div>
    </div>
  </div>
</template>

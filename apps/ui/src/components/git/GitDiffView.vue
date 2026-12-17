<script setup lang="ts">
import { computed, defineAsyncComponent, inject, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { Code, Columns2, Eye, FoldVertical, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, Pin, PinOff, Rows2, UnfoldVertical } from '@lucide/vue'
import { type GitDiffContent, type GitLineChange, type GitLinesAction, MAX_CHANGE_BYTES } from '@appsys-sas/devtool-shared'
import { GIT_EXPANDABLE } from '@/components/git/GitExpandable.vue'
import GitDiffSides from '@/components/git/GitDiffSides.vue'
import GitMediaDiff from '@/components/git/GitMediaDiff.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import { Button } from '@/components/ui/button'
import { useDiffPreferences } from '@/composables/useDiffPreferences'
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
}>()

const emit = defineEmits<{
  /** Asks to stage, unstage or throw away changes of the diff. */
  lines: [action: GitLinesAction, changes: GitLineChange[]]
}>()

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
  if (entry && !props.busy) {
    emit('lines', entry.action, changesFor(entry.action, choice))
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
/** How the change of the file can be rendered, null when it is shown as code only. */
const previewKind = computed(() => {
  const extension = /\.[^./]+$/.exec(props.path ?? '')?.[0].toLowerCase() ?? ''
  return props.content?.kind === 'text' ? PREVIEWS[extension] ?? null : null
})
/**
 * The change shown rendered: both Markdown texts, or the addresses of both pictures of an SVG with their sizes; null
 * when shown as code, or when both texts are empty and nothing would be drawn.
 */
const rendered = computed(() => {
  const content = props.content
  if (!preview.value || content?.kind !== 'text' || !previewKind.value || (!content.before && !content.after)) {
    return null
  }
  if (previewKind.value === 'markdown') {
    return { kind: 'markdown' as const, before: content.before, after: content.after }
  }
  const picture = (text: string): { address: string, size: number } | null => (text ? { address: `data:image/svg+xml;base64,${base64Of(text)}`, size: new TextEncoder().encode(text).length } : null)
  return { kind: 'svg' as const, before: picture(content.before), after: picture(content.after) }
})
/** Whether the change is shown as media or rendered, where the options of the code diff do nothing. */
const noCode = computed(() => props.content?.kind === 'media' || rendered.value !== null)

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
const { collapsed, sticky } = useDiffPreferences()
/** The area this diff fills, which can be enlarged to the window, null outside one. */
const area = inject(GIT_EXPANDABLE, null)

const note = computed(() => {
  const content = props.content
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
    <div class="flex h-8 shrink-0 items-center gap-2 border-b px-2">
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
      <div
        v-if="lineActions.length && content?.kind === 'text' && !rendered"
        class="surface flex shrink-0 overflow-hidden rounded-md border"
      >
        <Button
          v-for="entry in lineActions"
          :key="entry.action"
          size="sm"
          variant="ghost"
          :class="['h-6 rounded-none border-r px-2 text-xs last:border-r-0', entry.destructive && 'text-destructive']"
          :disabled="busy || !changesFor(entry.action, selection).length"
          :title="changesFor(entry.action, selection).length ? `${entry.label} the changes the selection or the cursor touches` : 'Select changed lines, or put the cursor on a change'"
          @click="emit('lines', entry.action, changesFor(entry.action, selection))"
        >
          {{ entry.label }} selection
        </Button>
      </div>
      <Button
        v-if="previewKind"
        size="icon"
        variant="ghost"
        class="size-6"
        :title="preview ? 'Show the code' : 'Show the preview'"
        :aria-pressed="preview"
        @click="preview = !preview"
      >
        <Code
          v-if="preview"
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
    <div class="min-h-0 flex-1">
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
        v-else-if="!content"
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
        v-else-if="content.kind === 'text'"
        :path="path"
        :before="content.before"
        :after="content.after"
        :side-by-side="sideBySide"
        :collapsed="collapsed"
        :sticky="sticky"
        :block-actions="blockActions"
        @choose="choice => selection = choice"
        @block="changeBlock"
      />
      <GitMediaDiff
        v-else-if="content.kind === 'media'"
        :mime="content.mime"
        :before="content.before"
        :after="content.after"
        :before-size="content.beforeSize"
        :after-size="content.afterSize"
      />
    </div>
  </div>
</template>

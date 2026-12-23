<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { Check, ChevronDown, ChevronRight, Folder, ListChecks, Search, Sigma, X } from '@lucide/vue'
import Hint from '@/components/Hint.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import { Button } from '@/components/ui/button'
import { CheckMark, Checkbox } from '@/components/ui/checkbox'
import type { ForgeCommentLines, GitCommit, GitDiffContent, GitFileChange } from '@appsys-sas/devtool-shared'
import ContextMenu, { type ContextMenuEntry } from '@/components/ContextMenu.vue'
import type { DiffAnchor, DiffCommentTarget } from '@/components/DiffEditor.vue'
import GitCommitAuthor from '@/components/git/GitCommitAuthor.vue'
import GitDiffView from '@/components/git/GitDiffView.vue'
import GitExpandable from '@/components/git/GitExpandable.vue'
import GitFilesViewToggle from '@/components/git/GitFilesViewToggle.vue'
import GitFoldButtons from '@/components/git/GitFoldButtons.vue'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { type ArrowKeysOptions, moveChoice, useArrowKeys } from '@/composables/useArrowKeys'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { isBoolean, isStringList, isText, useKeptState } from '@/composables/useKeptState'
import { useVirtualRows } from '@/composables/useVirtualRows'
import { commitDate, fileFolderKeys, fileRows, FILES_TREE_KEY, shortHash, statusClass } from '@/lib/git'
import { cn } from '@/lib/utils'

const FILE_ROW_HEIGHT = 28
/** The height of a row of the column of commits, in pixels. */
const COMMIT_ROW_HEIGHT = 48
/** How far each level of the tree of files is indented, in pixels. */
const INDENT = 12

const props = defineProps<{
  /** The commits of the range, the first entry being the whole range; null to show no column of commits. */
  commits: GitCommit[] | null
  /** The identifier of the repository whose forge knows the authors of the commits, none by default. */
  repository?: string | null
  /** The files of the selection, null while they are read. */
  files: GitFileChange[] | null
  /** Why the files could not be read. */
  filesError?: string | null
  /** Whether the files are only part of those changed. */
  truncated?: boolean
  /** The diff of the file chosen, null while it is read. */
  content: GitDiffContent | null
  /** Why the diff could not be read. */
  diffError?: string | null
  /** Names the sizes of the columns kept between visits. */
  autoSaveId: string
  /** Whether the columns stay where they are, as inside a dialog already filling the window, instead of offering to fill it. */
  fixed?: boolean
  /** Gives the entries of the menu a right click on a file opens, none by default. */
  fileMenu?: (file: GitFileChange) => ContextMenuEntry[]
  /** The paths of the files the person marked viewed, drawn checked and dimmed; none by default. */
  viewed?: ReadonlySet<string>
  /** Gives the entries of the menu a right click on a folder of the tree opens, from its key and its files; none by default. */
  folderMenu?: (folder: string, files: GitFileChange[]) => ContextMenuEntry[]
  /** Whether a click with Shift chooses the commits from the commit chosen to the one clicked. */
  ranges?: boolean
  /** The places of the diff of the file chosen the page shows its own content under; none by default. */
  anchors?: DiffAnchor[]
  /** Whether a button next to each line of the diff asks to comment on it. */
  commentable?: boolean
  /** The lines of each version of the file chosen that may be commented on; any line when null. */
  commentLines?: ForgeCommentLines | null
  /** Whether files can be picked together, Shift picking a range and Cmd or Ctrl one more or one less. */
  multiple?: boolean
  /** Names what the columns show, their state of screen kept under it for the session; by default their place. */
  stateKey?: string
}>()

/**
 * Names a state of the screen of the columns, after what they show.
 * @param name The state.
 * @returns The name it is kept under.
 */
function stateName (name: string): string {
  return `columns:${props.stateKey ?? props.autoSaveId}:${name}`
}

const emit = defineEmits<{
  /** Gives the element of each place the page shows its content under, by the key of the place. */
  zones: [elements: Record<string, HTMLElement>]
  /** Asks to comment on lines of the file chosen. */
  comment: [target: DiffCommentTarget]
}>()

/** The commit chosen, null for the whole range. */
const commit = defineModel<string | null>('commit', { default: null })
/** The other end of the commits chosen with the commit chosen, null for the commit alone. */
const through = defineModel<string | null>('through', { default: null })
/** The path of the file chosen. */
const file = defineModel<string | null>('file', { default: null })
/** The key of the place of the diff to bring into view once it is placed, set back to null when it is shown. */
const revealed = defineModel<string | null>('revealed', { default: null })
/** The paths of the files picked together, when {@link props.multiple} lets them be. */
const picked = defineModel<ReadonlySet<string>>('picked', { default: () => new Set<string>() })
/** The file a range picked with Shift starts from: the one clicked last. */
let pickAnchor: string | null = null
/** Whether the list shows a box to pick each file, as its button or a pick with Shift or Cmd turned it on. */
const selecting = useKeptState(() => stateName('selecting'), () => false, isBoolean)
watch(picked, value => {
  if (value.size) {
    selecting.value = true
  }
})
watch(file, path => {
  pickAnchor = path
})
watch(() => props.files, files => {
  const listed = new Set((files ?? []).map(change => change.path))
  if ([...picked.value].some(path => !listed.has(path))) {
    picked.value = new Set([...picked.value].filter(path => listed.has(path)))
  }
})

const expanded = useKeptState(() => stateName('expanded'), () => false, isBoolean)
const sideHidden = useKeptState(() => stateName('sideHidden'), () => false, isBoolean)
const tree = useLocalStorage(FILES_TREE_KEY, false)
/** The keys of the folders of the tree closed. */
const closedKeys = useKeptState(() => stateName('closed'), (): string[] => [], isStringList)
const closed = computed({
  get: () => new Set(closedKeys.value),
  set: keys => {
    closedKeys.value = [...keys]
  }
})
const side = computed(() => !(expanded.value && sideHidden.value))

/** The words the paths of the files shown hold, empty for every file. */
const fileFilter = useKeptState(() => stateName('filter'), () => '', isText)
/** The files whose path holds the words of the filter, whatever their case. */
const filteredFiles = computed(() => {
  const words = fileFilter.value.trim().toLowerCase()
  return words ? (props.files ?? []).filter(change => change.path.toLowerCase().includes(words)) : props.files ?? []
})
const rows = computed(() => fileRows(filteredFiles.value, change => change.path, tree.value, closed.value))
const { list: shownRows, containerProps, wrapperProps } = useVirtualRows(rows, { itemHeight: FILE_ROW_HEIGHT })
useKeptScroll(() => containerProps.ref.value, () => stateName('files-scroll'))
/** How the list of files moves its choice with keys. */
const fileKeys: ArrowKeysOptions<(typeof rows.value)[number]> = {
  container: containerProps.ref,
  rowHeight: FILE_ROW_HEIGHT,
  chosen: row => row.item !== null && row.item.path === file.value,
  choosable: row => row.item !== null,
  choose: row => {
    file.value = row.item?.path ?? file.value
  }
}
const moveWithArrows = useArrowKeys(rows, fileKeys)
const filterInput = useTemplateRef<HTMLInputElement>('filterInput')

/**
 * Shows the next or the previous file of the list.
 * @param step 1 for the next file, -1 for the previous one.
 */
function moveFile (step: 1 | -1): void {
  moveChoice(rows, fileKeys, step)
}

/** The paths of the files the list shows, in its order, the one moving to the next or previous file follows. */
const shownPaths = computed(() => rows.value.flatMap(row => (row.item ? [row.item.path] : [])))

/**
 * Shows a file clicked; when files can be picked together, Shift adds those from the file clicked last to this one,
 * as the list shows them, and Cmd or Ctrl picks this one more or one less, both leaving the file shown as it is.
 * @param path The path of the file.
 * @param event The click.
 */
function chooseFile (path: string, event: MouseEvent): void {
  if (props.multiple && event.shiftKey) {
    const order = rows.value.flatMap(row => (row.item ? [row.item.path] : []))
    const from = order.indexOf(pickAnchor ?? file.value ?? path)
    const to = order.indexOf(path)
    const range = from >= 0 && to >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : [path]
    picked.value = new Set([...picked.value, ...range])
    pickAnchor = path
    return
  }
  if (props.multiple && (event.metaKey || event.ctrlKey)) {
    const next = new Set(picked.value.size ? picked.value : file.value ? [file.value] : [])
    if (next.has(path)) {
      next.delete(path)
    } else {
      next.add(path)
    }
    picked.value = next
    pickAnchor = path
    return
  }
  pickAnchor = path
  file.value = path
}

/**
 * Picks a file with its box, or lets it go.
 * @param path The path of the file.
 */
function togglePick (path: string): void {
  const next = new Set(picked.value)
  if (next.has(path)) {
    next.delete(path)
  } else {
    next.add(path)
  }
  picked.value = next
  pickAnchor = path
}

/**
 * Shows the boxes picking files, or hides them and lets the files picked go.
 */
function toggleSelecting (): void {
  selecting.value = !selecting.value
  if (!selecting.value) {
    picked.value = new Set()
  }
}

/** Whether every file the filter keeps is picked, some of them, or none, as the box of the header draws it. */
const pickedState = computed<boolean | 'indeterminate'>(() => {
  const count = filteredFiles.value.filter(change => picked.value.has(change.path)).length
  return count === 0 ? false : count === filteredFiles.value.length ? true : 'indeterminate'
})

/**
 * Picks every file the filter keeps, or lets them all go.
 * @param on Whether they are picked.
 */
function pickAll (on: boolean): void {
  picked.value = on ? new Set(filteredFiles.value.map(change => change.path)) : new Set()
}

/**
 * Gives the focus to the filter of the files, when the list shows one.
 */
function focusFilter (): void {
  filterInput.value?.focus()
  filterInput.value?.select()
}

defineExpose({ moveFile, focusFilter, shownPaths })
const commitRows = computed(() => props.commits ?? [])
const { list: shownCommits, containerProps: commitsContainerProps, wrapperProps: commitsWrapperProps } = useVirtualRows(commitRows, { itemHeight: COMMIT_ROW_HEIGHT })
useKeptScroll(() => commitsContainerProps.ref.value, () => stateName('commits-scroll'))
const moveCommitWithArrows = useArrowKeys(computed(() => [null, ...commitRows.value.map(entry => entry.hash)]), {
  container: commitsContainerProps.ref,
  rowHeight: COMMIT_ROW_HEIGHT,
  rowsBefore: 1,
  chosen: hash => hash === commit.value,
  choosable: () => true,
  choose: hash => {
    chooseCommit(hash, false)
  }
})

/** The places, among the commits, of the first and last commits chosen, null when the whole range is. */
const chosenSpan = computed(() => {
  const at = commitRows.value.findIndex(entry => entry.hash === commit.value)
  if (at < 0) {
    return null
  }
  const end = through.value === null ? at : commitRows.value.findIndex(entry => entry.hash === through.value)
  return end < 0 ? [at, at] : [Math.min(at, end), Math.max(at, end)]
})

/**
 * Chooses a commit, or, with Shift when ranges are offered, the commits from the commit chosen to it.
 * @param hash The commit, null for the whole range.
 * @param extend Whether Shift was held.
 */
function chooseCommit (hash: string | null, extend: boolean): void {
  if (extend && props.ranges && hash !== null && commit.value !== null) {
    through.value = hash === commit.value ? null : hash
    return
  }
  through.value = null
  commit.value = hash
}

/**
 * Tells whether a commit is among those chosen.
 * @param index Its place among the commits.
 * @returns Whether it is chosen.
 */
function commitChosen (index: number): boolean {
  const span = chosenSpan.value
  return span !== null && index >= span[0] && index <= span[1]
}

/**
 * Opens a folder of the tree of files, or closes it.
 * @param key The key of the folder.
 */
function toggleFolder (key: string): void {
  const next = new Set(closed.value)
  if (!next.delete(key)) {
    next.add(key)
  }
  closed.value = next
}
</script>

<template>
  <GitExpandable
    v-model:expanded="expanded"
    v-model:side-hidden="sideHidden"
    :title="file ?? 'Changes'"
    side
    :fixed="fixed"
  >
    <ResizablePanelGroup
      :key="expanded ? 'expanded' : 'inline'"
      direction="horizontal"
      :auto-save-id="expanded ? `${autoSaveId}-expanded` : autoSaveId"
      class="surface min-h-0 flex-1 rounded-md border"
    >
      <template v-if="commits && side">
        <ResizablePanel
          id="commits"
          :default-size="25"
          :min-size="12"
          :order="1"
          class="flex flex-col p-1"
          @keydown="moveCommitWithArrows"
        >
          <button
            type="button"
            :class="cn('flex w-full shrink-0 items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent/50', commit === null && 'bg-accent')"
            @click="chooseCommit(null, false)"
          >
            <Sigma class="size-3.5 shrink-0 text-primary" />
            <span class="truncate">All commits ({{ commits.length }})</span>
          </button>
          <div
            v-bind="commitsContainerProps"
            class="min-h-0 flex-1 outline-none"
            tabindex="-1"
          >
            <div v-bind="commitsWrapperProps">
              <button
                v-for="{ data: entry, index } in shownCommits"
                :key="entry.hash"
                type="button"
                :class="cn('flex h-12 w-full flex-col items-start justify-center gap-0.5 rounded px-2 text-left hover:bg-accent/50', commitChosen(index) && 'bg-accent')"
                :title="ranges ? `${entry.subject}\nShift-click to choose the commits from the one chosen to this one` : entry.subject"
                @click="event => chooseCommit(entry.hash, event.shiftKey)"
              >
                <span class="flex w-full min-w-0 items-center gap-2 text-sm">
                  <span class="shrink-0 font-mono text-xs text-primary">{{ shortHash(entry.hash) }}</span>
                  <span class="truncate">{{ entry.subject }}</span>
                </span>
                <span class="w-full truncate text-xs text-muted-foreground"><GitCommitAuthor
                  :repository="repository ?? null"
                  :commit="entry"
                /> · {{ commitDate(entry) }}</span>
              </button>
            </div>
          </div>
        </ResizablePanel>
        <ResizableHandle />
      </template>
      <template v-if="side">
        <ResizablePanel
          id="files"
          :default-size="commits ? 25 : 32"
          :min-size="12"
          :order="2"
          class="flex flex-col"
        >
          <div class="flex h-8 shrink-0 items-center gap-2 overflow-x-auto border-b px-2 text-xs text-muted-foreground [scrollbar-width:none]">
            <Hint
              v-if="multiple"
              :label="selecting ? 'Stop picking files' : 'Pick files, also with Shift or Cmd'"
            >
              <Button
                size="icon"
                variant="ghost"
                :class="cn('size-5 shrink-0', selecting && 'bg-accent text-foreground')"
                :aria-pressed="selecting"
                aria-label="Pick files"
                @click="toggleSelecting"
              >
                <ListChecks class="size-3.5" />
              </Button>
            </Hint>
            <Checkbox
              v-if="multiple && selecting && filteredFiles.length"
              :model-value="pickedState"
              aria-label="Pick every file shown"
              @update:model-value="on => pickAll(on === true)"
            />
            <span class="min-w-0 flex-1 truncate">{{ multiple && selecting ? `${picked.size} picked` : !files ? 'Files' : fileFilter.trim() ? `${filteredFiles.length} of ${files.length} files` : `${files.length} ${files.length === 1 ? 'file' : 'files'}` }}</span>
            <slot name="files-actions" />
            <GitFoldButtons
              v-if="tree"
              @expand="closed = new Set()"
              @collapse="closed = new Set(fileFolderKeys(files ?? [], change => change.path))"
            />
            <GitFilesViewToggle v-model="tree" />
          </div>
          <div
            v-if="files && files.length > 1"
            class="flex shrink-0 items-center gap-1.5 border-b px-2 py-1"
          >
            <Search class="size-3.5 shrink-0 text-muted-foreground" />
            <input
              ref="filterInput"
              v-model="fileFilter"
              class="h-6 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              placeholder="Filter the files"
              aria-label="Filter the files"
              @keydown.escape.stop="fileFilter = ''"
            >
            <button
              v-if="fileFilter"
              type="button"
              class="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Clear the filter"
              @click="fileFilter = ''"
            >
              <X class="size-3.5" />
            </button>
          </div>
          <p
            v-if="filesError"
            class="p-3 text-sm text-destructive"
          >
            {{ filesError }}
          </p>
          <LoadingRows
            v-else-if="!files"
            label="Reading the files"
            :rows="6"
            icon
          />
          <p
            v-else-if="!files.length"
            class="p-3 text-sm text-muted-foreground"
          >
            No file changed.
          </p>
          <p
            v-else-if="!filteredFiles.length"
            class="p-3 text-sm text-muted-foreground"
          >
            No file matches the filter.
          </p>
          <p
            v-if="truncated"
            class="border-b px-3 py-1.5 text-xs text-muted-foreground"
          >
            The forge gives only the first files.
          </p>
          <div
            v-bind="containerProps"
            class="min-h-0 flex-1 p-1 outline-none"
            tabindex="-1"
            @keydown="moveWithArrows"
          >
            <div v-bind="wrapperProps">
              <template
                v-for="{ data: row } in shownRows"
                :key="row.key"
              >
                <ContextMenu
                  v-if="row.item === null"
                  :entries="folderMenu?.(row.key, (files ?? []).filter(change => change.path.startsWith(row.key))) ?? []"
                >
                  <button
                    type="button"
                    class="flex h-7 w-full items-center gap-1.5 rounded pr-2 text-left text-xs text-muted-foreground hover:bg-accent/50"
                    :style="{ paddingLeft: `${row.depth * INDENT + 4}px` }"
                    :title="row.key"
                    :aria-expanded="!closed.has(row.key)"
                    @click="toggleFolder(row.key)"
                  >
                    <ChevronRight
                      v-if="closed.has(row.key)"
                      class="size-3.5 shrink-0"
                    />
                    <ChevronDown
                      v-else
                      class="size-3.5 shrink-0"
                    />
                    <Folder class="size-3.5 shrink-0" />
                    <span class="min-w-0 flex-1 truncate font-mono">{{ row.label }}</span>
                    <span class="shrink-0 tabular-nums">{{ row.count }}</span>
                  </button>
                </ContextMenu>
                <ContextMenu
                  v-else
                  :entries="fileMenu?.(row.item) ?? []"
                >
                  <button
                    type="button"
                    :class="cn('flex h-7 w-full items-center gap-2 rounded pr-2 text-left text-xs hover:bg-accent/50', file === row.item.path ? 'bg-accent' : picked.has(row.item.path) && 'bg-primary/15')"
                    :style="{ paddingLeft: `${row.depth * INDENT + (tree ? 22 : 8)}px` }"
                    :title="row.item.from ? `${row.item.from} → ${row.item.path}` : row.item.path"
                    @mousedown="event => multiple && event.shiftKey && event.preventDefault()"
                    @click="event => chooseFile(row.item!.path, event)"
                  >
                    <span
                      v-if="multiple && selecting"
                      role="checkbox"
                      :aria-checked="picked.has(row.item.path)"
                      :aria-label="`Pick ${row.item.path}`"
                      class="-my-1 -ml-1 shrink-0 p-1"
                      @click.stop="togglePick(row.item!.path)"
                    >
                      <CheckMark :checked="picked.has(row.item.path)" />
                    </span>
                    <span :class="cn('w-3 shrink-0 font-mono', statusClass(row.item.status))">{{ row.item.status }}</span>
                    <span :class="cn('min-w-0 flex-1 truncate font-mono', viewed?.has(row.item.path) && 'text-muted-foreground')">{{ row.label }}</span>
                    <Check
                      v-if="viewed?.has(row.item.path)"
                      class="size-3.5 shrink-0 text-emerald-600"
                      aria-label="Viewed"
                    />
                    <span
                      v-if="row.item.additions !== null"
                      class="shrink-0 text-emerald-600"
                    >+{{ row.item.additions }}</span>
                    <span
                      v-if="row.item.deletions !== null"
                      class="shrink-0 text-destructive"
                    >-{{ row.item.deletions }}</span>
                  </button>
                </ContextMenu>
              </template>
            </div>
          </div>
        </ResizablePanel>
        <ResizableHandle />
      </template>
      <ResizablePanel
        id="diff"
        :default-size="commits ? 50 : 68"
        :min-size="25"
        :order="3"
      >
        <GitDiffView
          v-model:revealed="revealed"
          :path="file"
          :content="content"
          :error="diffError"
          :anchors="anchors"
          :commentable="commentable"
          :comment-lines="commentLines"
          @zones="elements => emit('zones', elements)"
          @comment="target => emit('comment', target)"
        >
          <template #actions>
            <slot name="diff-actions" />
          </template>
          <template #top>
            <slot name="diff-top" />
          </template>
        </GitDiffView>
      </ResizablePanel>
    </ResizablePanelGroup>
  </GitExpandable>
</template>

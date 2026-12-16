<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, ref, watch } from 'vue'
import { useVirtualList, watchDebounced } from '@vueuse/core'
import { useRoute } from 'vue-router'
import { Copy, FolderGit2, GitBranchPlus, GitCommitHorizontal, GitCompare, History, LoaderCircle, Search, Tag, Undo2, X } from '@lucide/vue'
import type { GitRef, GitReflogEntry, GitRepositoryPayload, GitResetMode, GitTreeCommit, GitTreeFilter, GitTreePeriod } from '@appsys-sas/devtool-shared'
import { NO_TREE_FILTER } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ContextMenu, { type ContextMenuEntry } from '@/components/ContextMenu.vue'
import GitActionLine from '@/components/git/GitActionLine.vue'
import GitChangeColumns from '@/components/git/GitChangeColumns.vue'
import GitConflictDialog from '@/components/git/GitConflictDialog.vue'
import GitReflogDialog from '@/components/git/GitReflogDialog.vue'
import GitRefusal from '@/components/git/GitRefusal.vue'
import GitTagDialog from '@/components/git/GitTagDialog.vue'
import PromptDialog from '@/components/PromptDialog.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { layoutLanes } from '@/lib/git-lanes'
import { GitTreeLoader } from '@/lib/git-tree'
import { commitDate, shortHash } from '@/lib/git'
import { cn } from '@/lib/utils'
import gitStore, { commitFilesKey, diffKey } from '@/stores/git'
import wsStore from '@/stores/ws'

/** The key held while clicking a commit to compare it with the one selected; Ctrl-click is a right click on macOS. */
const COMPARE_KEY = navigator.userAgent.includes('Mac') ? 'Cmd' : 'Ctrl'
const ROW_HEIGHT = 30
const LANE_WIDTH = 14
const LANE_MARGIN = 8
/** The colors of the lanes, by index of lane. */
const LANE_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#ef4444', '#06b6d4']
/** The look of each kind of reference. */
const REF_CLASSES: Record<GitRef['kind'] | 'current', string> = {
  current: 'border-primary/50 bg-primary/15 text-primary',
  local: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  remote: 'border-border text-muted-foreground',
  tag: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  head: 'border-primary/50 bg-primary/15 text-primary'
}

/** A row of the graph: a commit, or the state of the loading at its end. */
type TreeRow = { kind: 'commit', commit: GitTreeCommit, index: number } | { kind: 'loading' } | { kind: 'end' } | { kind: 'error', message: string }

/** A change of a commit asked from its menu, with the checkout and its HEAD as shown, kept until its confirmation closes. */
type CommitChange = { action: 'cherryPick' | 'revert' | 'checkoutCommit' | 'reset', commit: GitTreeCommit, checkout: string, head: string }

/** What each way of resetting keeps, as the confirmation tells it. */
const RESETS: { mode: GitResetMode, label: string, text: string }[] = [
  { mode: 'soft', label: 'Soft', text: 'the changes of the commits left behind are kept, staged' },
  { mode: 'mixed', label: 'Mixed', text: 'the changes of the commits left behind are kept, not staged' },
  { mode: 'hard', label: 'Hard', text: 'the changes of the commits left behind, and every change of the checkout, are thrown away' }
]

const props = defineProps<{
  repository: GitRepositoryPayload
}>()

const route = useRoute()
const loader = new GitTreeLoader(props.repository.id, (request, skip, after, filter) => wsStore.gitTreeRead(props.repository.id, request, skip, after, filter))
gitStore.treeLoader = loader
loader.start()
onActivated(() => {
  if (gitStore.treeLoader !== loader) {
    gitStore.treeLoader = loader
    if (loader.loading.value) {
      loader.start()
    }
  }
})
onBeforeUnmount(() => {
  loader.close()
  if (gitStore.treeLoader === loader) {
    gitStore.treeLoader = null
  }
})

/**
 * The graph of the commits shown: as git gives it, or, once a filter leaves out commits without rewriting the parents
 * of those shown, joined only between the commits shown.
 */
const layout = computed(() => {
  const commits = loader.commits.value
  const { text, author, since, noMerges } = loader.filtered.value
  if (!text.trim() && !author.trim() && since === null && !noMerges) {
    return layoutLanes(commits)
  }
  const shown = new Set(commits.map(commit => commit.hash))
  return layoutLanes(commits.map(commit => ({ ...commit, parents: commit.parents.filter(parent => shown.has(parent)) })))
})
const rows = computed<TreeRow[]>(() => {
  const commits = loader.commits.value.map((commit, index) => ({ kind: 'commit' as const, commit, index }))
  if (loader.error.value) {
    return [...commits, { kind: 'error', message: loader.error.value }]
  }
  return [...commits, loader.end.value ? { kind: 'end' } : { kind: 'loading' }]
})
const { list, containerProps, wrapperProps } = useVirtualList(rows, { itemHeight: ROW_HEIGHT, overscan: 10 })
/** Whether the first page is being read, placeholder rows then standing for the commits. */
const firstLoading = computed(() => !loader.commits.value.length && !loader.end.value && !loader.error.value)
/** The width of the subject of each placeholder row, in percent. */
const PLACEHOLDER_WIDTHS = [62, 48, 71, 39, 56, 66, 44, 58]
const graphWidth = computed(() => LANE_MARGIN * 2 + Math.max(layout.value.width - 1, 0) * LANE_WIDTH)

watch(list, shown => {
  const last = shown.at(-1)?.index
  if (last !== undefined) {
    loader.reached(last)
  }
})

const selected = ref<string | null>(null)
/** The commit the selected one is compared with, null to see what the selected commit alone changes. */
const compareBase = ref<string | null>(null)
/** The commit marked to be compared with another one chosen next from its menu. */
const marked = ref<string | null>(null)
const file = ref<string | null>(null)
const commit = computed(() => loader.commits.value.find(entry => entry.hash === selected.value) ?? null)
const files = computed(() => (selected.value ? gitStore.commitFiles.value[commitFilesKey(props.repository.id, compareBase.value, selected.value)] ?? null : null))
const target = computed(() => (selected.value && file.value ? { repository: props.repository.id, base: compareBase.value, tip: selected.value, path: file.value } : null))
const diff = computed(() => (target.value ? gitStore.diffs.value[diffKey(target.value)] ?? null : null))

/**
 * The filters of the history, as chosen: the author as `all` or `author:<email>`, the branches as `all`, `head`,
 * `local` or `branch:<name>`, the period as `any` or a period.
 */
const searchText = ref('')
const searchAuthor = ref('all')
const searchBranches = ref('all')
const searchSince = ref('any')
const searchPath = ref('')
const hideMerges = ref(false)
const filter = computed<GitTreeFilter>(() => ({
  text: searchText.value,
  author: searchAuthor.value.startsWith('author:') ? searchAuthor.value.slice('author:'.length) : '',
  branches: searchBranches.value.startsWith('branch:') ? { branch: searchBranches.value.slice('branch:'.length) } : searchBranches.value as 'all' | 'head' | 'local',
  since: searchSince.value === 'any' ? null : searchSince.value as GitTreePeriod,
  noMerges: hideMerges.value,
  path: searchPath.value
}))
const filtered = computed(() => JSON.stringify(filter.value) !== JSON.stringify(NO_TREE_FILTER))
const authors = computed(() => gitStore.authors.value[props.repository.id] ?? null)
const authorOptions = computed(() => [
  { label: 'Every author', value: 'all' },
  ...(authors.value?.me ? [{ label: `Me · ${authors.value.me}`, value: `author:${authors.value.me}` }] : []),
  ...(authors.value?.authors ?? []).filter(entry => entry.email !== authors.value?.me).map(entry => ({ label: `${entry.name} · ${entry.commits}`, value: `author:${entry.email}` }))
])
const branchOptions = computed(() => {
  const list = gitStore.branchLists.value[props.repository.id]
  return [
    { label: 'Every branch', value: 'all' },
    { label: 'Branch checked out', value: 'head' },
    { label: 'Local branches', value: 'local' },
    ...[...(list?.local ?? []), ...(list?.remote ?? [])].map(branch => ({ label: branch.name, value: `branch:${branch.name}` }))
  ]
})
const SINCE_OPTIONS = [
  { label: 'Any time', value: 'any' },
  { label: 'Last 24 hours', value: 'day' },
  { label: 'Last 7 days', value: 'week' },
  { label: 'Last 30 days', value: 'month' },
  { label: 'Last year', value: 'year' }
]

wsStore.gitAuthorsRead(props.repository.id)
wsStore.gitBranchListRead(props.repository.id)
watchDebounced(filter, value => loader.filter(value), { debounce: 300, deep: true })
watch(() => route.query.path, value => {
  if (typeof value === 'string' && value && route.params.repository === props.repository.id) {
    searchPath.value = value
  }
}, { immediate: true })

/**
 * Shows the whole history again, every filter emptied.
 */
function clearFilters (): void {
  searchText.value = ''
  searchAuthor.value = 'all'
  searchBranches.value = 'all'
  searchSince.value = 'any'
  searchPath.value = ''
  hideMerges.value = false
}

/** The checkout the changes of a commit are made in, by folder. */
const place = ref('')
const checkouts = computed(() => props.repository.checkouts.filter(checkout => !checkout.gone && !checkout.error))
const placeCheckout = computed(() => checkouts.value.find(checkout => checkout.path === place.value) ?? null)
const places = computed(() => checkouts.value.map(checkout => ({ label: `${nameOf(checkout.path, checkout.main)} · ${checkout.branch || 'detached HEAD'}`, value: checkout.path })))
const placeName = computed(() => (placeCheckout.value ? nameOf(placeCheckout.value.path, placeCheckout.value.main) : 'the checkout'))
const busy = computed(() => !placeCheckout.value || placeCheckout.value.action?.status === 'running')
const change = ref<CommitChange | null>(null)
const changeOpen = ref(false)
/** The checkout the change asked is made in, as named and as it was when asked. */
const changePlace = computed(() => {
  const checkout = props.repository.checkouts.find(entry => entry.path === change.value?.checkout)
  return checkout ? { name: nameOf(checkout.path, checkout.main), branch: checkout.branch } : { name: 'the checkout', branch: '' }
})
const resetMode = ref<GitResetMode>('mixed')
/** The commit a tag is asked to be created on, kept until its dialog closes. */
const tagFrom = ref<GitTreeCommit | null>(null)
const tagOpen = ref(false)
const reflogOpen = ref(false)
/** The commit a branch is asked to be created from, kept until the name is given. */
const branchFrom = ref<GitTreeCommit | null>(null)
const branchOpen = ref(false)
const branchName = ref('')
/** Whether the new branch asked comes with a worktree of its own. */
const worktreeAsked = ref(false)
const mainCheckout = computed(() => props.repository.checkouts.find(checkout => checkout.main && !checkout.gone && !checkout.error) ?? null)
const conflictsOpen = ref(false)
/** What the history depends on: where each checkout is and the last change of the branches, read again once it changes. */
const heads = computed(() => [...props.repository.checkouts.map(checkout => `${checkout.path}:${checkout.head}:${checkout.branch}`), props.repository.branchAction?.endedAt ?? ''].join('\n'))

watch(checkouts, value => {
  if (!value.some(checkout => checkout.path === place.value)) {
    place.value = value.find(checkout => checkout.main)?.path ?? value[0]?.path ?? ''
  }
}, { immediate: true })
watch(heads, () => loader.start())

watch([selected, compareBase], ([hash, base]) => {
  file.value = null
  if (hash) {
    wsStore.gitCommitFilesRead(props.repository.id, base, hash)
  }
})
/**
 * Selects a commit, or, with Ctrl or Cmd held, compares the commit selected with it.
 * @param hash The commit.
 * @param event The click.
 */
function pick (hash: string, event: MouseEvent): void {
  if ((event.metaKey || event.ctrlKey) && selected.value && selected.value !== hash) {
    compare(selected.value, hash)
    return
  }
  selected.value = hash
  compareBase.value = null
}

/**
 * Selects the commit a menu opens on, unless it is one of the two compared.
 * @param hash The commit.
 */
function pickForMenu (hash: string): void {
  if (hash !== selected.value && hash !== compareBase.value) {
    selected.value = hash
    compareBase.value = null
  }
}

/**
 * Shows what changes from the older of two commits of the history to the newer, nothing when either is not shown,
 * their order then unknown.
 * @param one A commit.
 * @param other The other commit.
 */
function compare (one: string, other: string): void {
  const position = (hash: string): number => loader.commits.value.findIndex(entry => entry.hash === hash)
  if (position(one) < 0 || position(other) < 0) {
    marked.value = null
    return
  }
  const [newer, older] = position(one) <= position(other) ? [one, other] : [other, one]
  selected.value = newer
  compareBase.value = older
  marked.value = null
}

/**
 * Asks for a branch, or a position to reset to, from a commit the reflog found, which the history may not show.
 * @param kind The change.
 * @param entry The position of HEAD.
 */
function fromReflog (kind: 'branch' | 'reset', entry: GitReflogEntry): void {
  const found: GitTreeCommit = loader.commits.value.find(candidate => candidate.hash === entry.hash) ?? { hash: entry.hash, parents: [], subject: entry.subject, author: '', date: entry.date, refs: [] }
  if (kind === 'branch') {
    branchFrom.value = found
    branchName.value = ''
    worktreeAsked.value = false
    branchOpen.value = true
  } else if (placeCheckout.value) {
    change.value = { action: 'reset', commit: found, checkout: placeCheckout.value.path, head: placeCheckout.value.head }
    resetMode.value = 'mixed'
    changeOpen.value = true
  }
}

/**
 * Names a checkout as the page shows it.
 * @param folder The folder of the checkout.
 * @param main Whether it is the main working tree.
 * @returns The name.
 */
function nameOf (folder: string, main: boolean): string {
  return main ? 'Main folder' : folder.split('/').pop() ?? folder
}

/**
 * Gives the entries of the menu of a commit: its changes in the checkout chosen, a branch from it, and copies.
 * @param entry The commit.
 * @returns The entries.
 */
function menuOf (entry: GitTreeCommit): ContextMenuEntry[] {
  const ask = (action: CommitChange['action']): (() => void) => () => {
    if (!placeCheckout.value) {
      return
    }
    change.value = { action, commit: entry, checkout: placeCheckout.value.path, head: placeCheckout.value.head }
    resetMode.value = 'mixed'
    changeOpen.value = true
  }
  const onBranch = placeCheckout.value?.branch ?? ''
  return [
    { label: `Cherry-pick into ${placeName.value}`, icon: GitCommitHorizontal, disabled: busy.value, run: ask('cherryPick') },
    { label: `Revert in ${placeName.value}`, icon: Undo2, disabled: busy.value, run: ask('revert') },
    'separator',
    {
      label: 'Create a branch here…',
      icon: GitBranchPlus,
      disabled: props.repository.branchAction?.status === 'running',
      run: () => {
        branchFrom.value = entry
        branchName.value = ''
        worktreeAsked.value = false
        branchOpen.value = true
      }
    },
    {
      label: 'Create a worktree here…',
      icon: FolderGit2,
      disabled: !mainCheckout.value || mainCheckout.value.action?.status === 'running',
      run: () => {
        branchFrom.value = entry
        branchName.value = ''
        worktreeAsked.value = true
        branchOpen.value = true
      }
    },
    {
      label: 'Create a tag here…',
      icon: Tag,
      disabled: !mainCheckout.value || props.repository.branchAction?.status === 'running',
      run: () => {
        tagFrom.value = entry
        tagOpen.value = true
      }
    },
    { label: `Check out this commit in ${placeName.value}`, disabled: busy.value, run: ask('checkoutCommit') },
    { label: onBranch ? `Reset ${onBranch} to here…` : 'Reset HEAD to here…', icon: History, disabled: busy.value, run: ask('reset') },
    'separator',
    marked.value && marked.value !== entry.hash && loader.commits.value.some(candidate => candidate.hash === marked.value)
      ? { label: `Compare with ${shortHash(marked.value)}`, icon: GitCompare, run: () => compare(marked.value!, entry.hash) }
      : { label: 'Mark for comparison', icon: GitCompare, run: () => { marked.value = entry.hash } },
    'separator',
    { label: 'Copy the hash', icon: Copy, run: () => void navigator.clipboard.writeText(entry.hash) },
    { label: 'Copy the message', icon: Copy, run: () => void navigator.clipboard.writeText(entry.subject) }
  ]
}

/**
 * Makes the change of a commit confirmed in the checkout chosen, its outcome shown above the history.
 */
function confirmChange (): void {
  const asked = change.value
  if (!asked) {
    return
  }
  const base = { repository: props.repository.id, checkout: asked.checkout, commit: asked.commit.hash }
  wsStore.gitRun(asked.action === 'reset' ? { ...base, action: 'reset', mode: resetMode.value, head: asked.head } : { ...base, action: asked.action })
}

/**
 * Creates the branch named from the commit chosen, its outcome shown on the Branches tab; or a worktree on that new
 * branch in `.worktrees/`, named after the branch, its outcome shown on the main folder.
 */
function createBranch (): void {
  const branch = branchName.value.trim()
  if (!branchFrom.value || !branch) {
    return
  }
  if (worktreeAsked.value && mainCheckout.value) {
    wsStore.gitRun({ repository: props.repository.id, checkout: mainCheckout.value.path, action: 'worktreeAdd', name: worktreeNameOf(branch), branch, base: branchFrom.value.hash })
    return
  }
  wsStore.gitRun({ repository: props.repository.id, checkout: props.repository.path, action: 'branchCreate', name: branch, base: branchFrom.value.hash })
}

/**
 * Names the folder of a worktree after its branch, the separators of the branch turned to dashes.
 * @param branch The branch.
 * @returns The name of the folder.
 */
function worktreeNameOf (branch: string): string {
  return branch.replaceAll('/', '-')
}

/**
 * Copies a text to the clipboard.
 * @param text The text.
 * @returns Once copied.
 */
async function copyText (text: string): Promise<void> {
  await navigator.clipboard.writeText(text)
}
watch(files, value => {
  if (value && file.value === null) {
    file.value = value.files[0]?.path ?? null
  }
})
watch(target, value => {
  if (value) {
    wsStore.gitDiffRead(value)
  }
})

/**
 * Gives the horizontal position of a lane in the graph.
 * @param lane The lane.
 * @returns The position, in pixels.
 */
function laneX (lane: number): number {
  return LANE_MARGIN + lane * LANE_WIDTH
}

/**
 * Gives the color of a lane.
 * @param lane The lane.
 * @returns The color.
 */
function laneColor (lane: number): string {
  return LANE_COLORS[lane % LANE_COLORS.length]
}

/**
 * Gives the class of a reference label.
 * @param label The reference.
 * @returns The class.
 */
function refClass (label: GitRef): string {
  return cn('max-w-40 min-w-14 shrink-[4] truncate rounded-full border px-1.5 text-[11px] leading-4 whitespace-nowrap', REF_CLASSES[label.current ? 'current' : label.kind])
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-3 p-4">
    <div class="flex shrink-0 flex-wrap items-center gap-2">
      <span class="text-sm text-muted-foreground">Checkout</span>
      <Select
        v-model="place"
        :options="places"
        class="h-8 w-64"
        aria-label="The checkout the changes of a commit are made in"
      />
      <Button
        size="sm"
        variant="outline"
        class="h-8 gap-1"
        :disabled="!placeCheckout"
        :title="`Every place HEAD of ${placeName} was, to find a commit a reset or a deleted branch left`"
        @click="reflogOpen = true"
      >
        <History class="size-3.5" />
        Reflog
      </Button>
      <span class="text-xs text-muted-foreground">Right-click a commit to cherry-pick, revert, tag, branch from it or reset to it; {{ COMPARE_KEY }}-click a second one to compare them.</span>
    </div>
    <div
      class="flex shrink-0 flex-wrap items-center gap-2"
      role="search"
      aria-label="Filters of the history"
    >
      <div class="relative min-w-48 flex-1">
        <Search class="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          v-model="searchText"
          class="h-8 pl-7 text-sm"
          placeholder="Message"
          aria-label="Text the message of a commit holds"
        />
      </div>
      <Select
        v-model="searchAuthor"
        :options="authorOptions"
        class="h-8 w-52"
        aria-label="Author"
      />
      <Select
        v-model="searchBranches"
        :options="branchOptions"
        class="h-8 w-52"
        aria-label="Branches"
      />
      <Select
        v-model="searchSince"
        :options="SINCE_OPTIONS"
        class="h-8 w-36"
        aria-label="Period"
      />
      <Input
        v-model="searchPath"
        class="h-8 w-48 font-mono text-xs"
        placeholder="File or folder"
        aria-label="A file or folder the commits change"
      />
      <label class="flex items-center gap-1.5 text-xs">
        <Checkbox
          :model-value="hideMerges"
          @update:model-value="value => hideMerges = value === true"
        />
        No merges
      </label>
      <Button
        v-if="filtered"
        size="sm"
        variant="ghost"
        class="h-8 gap-1 px-2 text-xs"
        @click="clearFilters"
      >
        <X class="size-3.5" />
        Clear
      </Button>
    </div>
    <GitActionLine
      v-if="placeCheckout?.action"
      class="shrink-0"
      :action="placeCheckout.action"
      @stop="wsStore.gitAction(repository.id, placeCheckout.path, true)"
      @dismiss="wsStore.gitAction(repository.id, placeCheckout.path, false)"
      @resolve="conflictsOpen = true"
    />
    <GitRefusal
      v-if="placeCheckout"
      :repository="repository.id"
      :checkout="placeCheckout.path"
    />
    <GitRefusal
      v-if="repository.path !== placeCheckout?.path"
      :repository="repository.id"
      :checkout="repository.path"
    />
    <div
      v-if="firstLoading"
      class="h-2/5 min-h-40 shrink-0 overflow-hidden rounded-md border"
      role="status"
      aria-label="Reading the history"
    >
      <div
        v-for="(width, position) in PLACEHOLDER_WIDTHS"
        :key="position"
        class="flex h-[30px] items-center gap-2 pr-3"
      >
        <svg
          :width="LANE_MARGIN * 2"
          :height="ROW_HEIGHT"
          class="shrink-0 text-muted"
          aria-hidden="true"
        >
          <line
            :x1="LANE_MARGIN"
            :y1="position === 0 ? ROW_HEIGHT / 2 : 0"
            :x2="LANE_MARGIN"
            :y2="ROW_HEIGHT"
            stroke="currentColor"
            stroke-width="2"
          />
          <circle
            :cx="LANE_MARGIN"
            :cy="ROW_HEIGHT / 2"
            r="4"
            class="fill-background"
            stroke="currentColor"
            stroke-width="2"
          />
        </svg>
        <span
          class="h-3 animate-pulse rounded bg-muted"
          :style="{ width: `${width}%`, animationDelay: `${position * 90}ms` }"
        />
        <span class="flex-1" />
        <span
          class="hidden h-3 w-20 animate-pulse rounded bg-muted md:inline"
          :style="{ animationDelay: `${position * 90}ms` }"
        />
        <span
          class="h-3 w-14 animate-pulse rounded bg-muted"
          :style="{ animationDelay: `${position * 90}ms` }"
        />
      </div>
    </div>
    <div
      v-else
      v-bind="containerProps"
      class="h-2/5 min-h-40 shrink-0 rounded-md border"
      data-testid="git-tree"
    >
      <div v-bind="wrapperProps">
        <template
          v-for="{ data: row, index } in list"
          :key="row.kind === 'commit' ? row.commit.hash : row.kind"
        >
          <ContextMenu
            v-if="row.kind === 'commit'"
            :entries="menuOf(row.commit)"
          >
            <button
              type="button"
              :class="cn('flex h-[30px] w-full items-center gap-2 pr-3 text-left hover:bg-accent/50', (selected === row.commit.hash || compareBase === row.commit.hash) && 'bg-accent', marked === row.commit.hash && 'ring-1 ring-primary/60 ring-inset')"
              :data-commit="row.commit.hash"
              :data-compared="compareBase === row.commit.hash || undefined"
              @click="pick(row.commit.hash, $event)"
              @contextmenu="pickForMenu(row.commit.hash)"
            >
              <svg
                :width="graphWidth"
                :height="ROW_HEIGHT"
                class="shrink-0"
                aria-hidden="true"
              >
                <line
                  v-for="(segment, position) in layout.rows[index]?.segments ?? []"
                  :key="position"
                  :x1="laneX(segment.fromLane)"
                  :y1="segment.fromY * ROW_HEIGHT"
                  :x2="laneX(segment.toLane)"
                  :y2="segment.toY * ROW_HEIGHT"
                  :stroke="laneColor(segment.color)"
                  stroke-width="2"
                  stroke-linecap="round"
                />
                <circle
                  :cx="laneX(layout.rows[index]?.lane ?? 0)"
                  :cy="ROW_HEIGHT / 2"
                  r="4"
                  class="fill-background"
                  :stroke="laneColor(layout.rows[index]?.lane ?? 0)"
                  stroke-width="2"
                />
              </svg>
              <span class="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <span
                  v-for="label in row.commit.refs"
                  :key="`${label.kind}:${label.name}`"
                  :class="refClass(label)"
                  :title="label.current ? `HEAD, ${label.name}` : label.name"
                >{{ label.current ? `HEAD → ${label.name}` : label.name }}</span>
                <span
                  class="min-w-16 truncate text-sm"
                  :title="row.commit.subject"
                >{{ row.commit.subject }}</span>
              </span>
              <span
                class="hidden max-w-32 shrink-0 truncate text-xs text-muted-foreground sm:inline"
                :title="row.commit.author"
              >{{ row.commit.author }}</span>
              <span class="hidden w-24 shrink-0 truncate text-right text-xs text-muted-foreground md:inline">{{ commitDate(row.commit) }}</span>
              <span class="w-16 shrink-0 text-right font-mono text-xs text-primary">{{ shortHash(row.commit.hash) }}</span>
            </button>
          </ContextMenu>
          <p
            v-else
            :class="cn('flex h-[30px] items-center justify-center gap-2 text-xs', row.kind === 'error' ? 'text-destructive' : 'text-muted-foreground')"
          >
            <LoaderCircle
              v-if="row.kind === 'loading'"
              class="size-3.5 animate-spin"
            />
            {{ row.kind === 'loading' ? 'Reading older commits…' : row.kind === 'end' ? (filtered ? (loader.commits.value.length ? 'No other commit matches the filters' : 'No commit matches the filters') : 'Beginning of history') : row.message }}
          </p>
        </template>
      </div>
    </div>
    <div
      v-if="commit && compareBase"
      class="flex shrink-0 items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm"
      data-testid="git-compare"
    >
      <GitCompare class="size-4 shrink-0 text-primary" />
      <span class="min-w-0 flex-1 truncate">
        Changes from <span class="font-mono">{{ shortHash(compareBase) }}</span> to <span class="font-mono">{{ shortHash(commit.hash) }}</span> {{ commit.subject }}
      </span>
      <Button
        size="sm"
        variant="ghost"
        class="h-7 gap-1 px-2 text-xs"
        @click="compareBase = null"
      >
        <X class="size-3.5" />
        Stop comparing
      </Button>
    </div>
    <template v-if="commit">
      <div
        v-if="!compareBase"
        class="shrink-0 rounded-md border px-3 py-2"
      >
        <p
          class="truncate text-sm font-medium"
          :title="commit.subject"
        >
          {{ commit.subject }}
        </p>
        <p class="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span class="font-mono text-primary">{{ shortHash(commit.hash) }}</span>
          <span>{{ commit.author }}</span>
          <span>{{ commitDate(commit) }}</span>
          <span v-if="commit.parents.length">parents <span class="font-mono">{{ commit.parents.map(shortHash).join(' ') }}</span></span>
          <span v-if="files && !files.error">{{ files.files.length }} {{ files.files.length === 1 ? 'file' : 'files' }}</span>
        </p>
      </div>
      <GitChangeColumns
        v-model:file="file"
        class="flex-1"
        auto-save-id="devtool-git-tree"
        :commits="null"
        :files="files?.files ?? null"
        :files-error="files?.error"
        :content="diff?.content ?? null"
        :diff-error="diff?.error"
        :file-menu="change => [{ label: 'Show the history of the file', icon: History, run: () => { searchPath = change.path } }, { label: 'Copy the path', icon: Copy, run: () => void copyText(change.path) }]"
        :folder-menu="folder => [{ label: 'Show the history of the folder', icon: History, run: () => { searchPath = folder.replace(/\/$/, '') } }]"
      />
    </template>
    <p
      v-else
      class="text-sm text-muted-foreground"
    >
      Choose a commit to see the files it changes.
    </p>
    <ConfirmDialog
      v-model:open="changeOpen"
      :title="change?.action === 'cherryPick' ? 'Cherry-pick a commit' : change?.action === 'revert' ? 'Revert a commit' : change?.action === 'checkoutCommit' ? 'Check out a commit' : 'Reset to a commit'"
      :confirm-label="change?.action === 'cherryPick' ? 'Cherry-pick' : change?.action === 'revert' ? 'Revert' : change?.action === 'checkoutCommit' ? 'Check out' : resetMode === 'hard' ? 'Reset, throwing changes away' : 'Reset'"
      @confirm="confirmChange"
    >
      <template v-if="change">
        <p>
          <span class="font-mono">{{ shortHash(change.commit.hash) }}</span> {{ change.commit.subject }}
        </p>
        <p
          v-if="change.action === 'cherryPick'"
          class="mt-2"
        >
          Its changes are applied to {{ changePlace.name }} as a new commit{{ change.commit.parents.length > 1 ? ', against its first parent' : '' }}. A conflict opens the conflict tool.
        </p>
        <p
          v-else-if="change.action === 'revert'"
          class="mt-2"
        >
          A new commit in {{ changePlace.name }} undoes its changes{{ change.commit.parents.length > 1 ? ', against its first parent' : '' }}. A conflict opens the conflict tool.
        </p>
        <p
          v-else-if="change.action === 'checkoutCommit'"
          class="mt-2"
        >
          {{ changePlace.name }} leaves its branch for this commit alone (detached HEAD): commits made there belong to no branch until you create one. Git refuses when a change would be lost.
        </p>
        <template v-else>
          <p class="mt-2">
            {{ changePlace.branch || 'HEAD' }} in {{ changePlace.name }} moves to this commit:
          </p>
          <div
            class="mt-2 flex overflow-hidden rounded-md border"
            role="radiogroup"
            aria-label="How to reset"
          >
            <button
              v-for="entry in RESETS"
              :key="entry.mode"
              type="button"
              role="radio"
              :aria-checked="resetMode === entry.mode"
              :class="cn('flex-1 border-r px-2 py-1 text-sm last:border-r-0', resetMode === entry.mode ? 'bg-accent font-medium' : 'hover:bg-accent/50')"
              @click="resetMode = entry.mode"
            >
              {{ entry.label }}
            </button>
          </div>
          <p :class="cn('mt-2', resetMode === 'hard' && 'text-destructive')">
            {{ RESETS.find(entry => entry.mode === resetMode)?.text }}.
          </p>
        </template>
      </template>
    </ConfirmDialog>
    <PromptDialog
      v-model:open="branchOpen"
      v-model="branchName"
      :title="`New ${worktreeAsked ? 'worktree, on a new branch,' : 'branch'} from ${branchFrom ? shortHash(branchFrom.hash) : 'HEAD'}${worktreeAsked && branchName.trim() ? ` in .worktrees/${worktreeNameOf(branchName.trim())}` : ''}`"
      confirm-label="Create"
      @confirm="createBranch"
    />
    <GitConflictDialog
      v-if="placeCheckout"
      v-model:open="conflictsOpen"
      :repository="repository"
      :checkout="placeCheckout"
    />
    <GitTagDialog
      v-if="tagFrom && mainCheckout"
      v-model:open="tagOpen"
      :repository="repository.id"
      :checkout="mainCheckout.path"
      :commit="tagFrom.hash"
      :subject="tagFrom.subject"
    />
    <GitReflogDialog
      v-if="placeCheckout && reflogOpen"
      v-model:open="reflogOpen"
      :repository="repository.id"
      :checkout="placeCheckout.path"
      :name="placeName"
      :branch="placeCheckout.branch"
      :busy="busy"
      @branch="entry => fromReflog('branch', entry)"
      @reset="entry => fromReflog('reset', entry)"
    />
  </div>
</template>

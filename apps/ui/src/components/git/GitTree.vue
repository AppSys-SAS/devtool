<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { useElementSize, useLocalStorage, watchDebounced } from '@vueuse/core'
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
import GitTreeViewMenu from '@/components/git/GitTreeViewMenu.vue'
import PromptDialog from '@/components/PromptDialog.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { useGitTreeView } from '@/composables/useGitTreeView'
import { useVirtualRows } from '@/composables/useVirtualRows'
import { collapseLinearBranches, foldCommits, type LinearFragment } from '@/lib/git-collapse'
import { layoutLanes, recommendedWidth, SHORT_LONG_EDGES, SHOWN_LONG_EDGES } from '@/lib/git-lanes'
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
/** The most lanes the narrowest row of the graph is drawn on, as JetBrains IDEs bound it. */
const MIN_GRAPH_LANES = 6
/** The share of the width of the history the graph takes at most until its edge is dragged, scrolled sideways beyond. */
const GRAPH_SHARE = 0.25
/** The largest share of the width of the history the graph may be dragged to. */
const MAX_GRAPH_SHARE = 0.8
/** The widths of the columns after the message, in pixels, until their edges are dragged. */
const DEFAULT_COLUMN_WIDTHS = { author: 128, date: 96, hash: 64 }
/** The narrowest and the widest a column after the message is dragged to, in pixels. */
const COLUMN_WIDTH_BOUNDS = [40, 400] as const
/** How far, in pixels, the pointer moves on a row before the press scrolls it rather than picks the commit. */
const PAN_THRESHOLD = 4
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
  stopFollowingPointer()
})
onDeactivated(() => stopFollowingPointer())
/** Stops following the pointer pressed on the history, if one is followed. */
let stopFollowingPointer = (): void => undefined

const view = useGitTreeView()
/**
 * The linear branches folded, as JetBrains IDEs fold them: those of the commits loaded when folding was asked, the
 * commits loaded since left unfolded, a part leaving once unfolded.
 */
const folded = ref<LinearFragment[]>([])
/** Whether the linear branches may be folded: on the whole graph only, no search leaving commits out. */
const foldable = computed(() => {
  const { text, author, since, noMerges, path, firstParent } = loader.filtered.value
  return !text.trim() && !author.trim() && since === null && !noMerges && !path.trim() && !firstParent
})
/**
 * The commits the graph joins: as git gives them, or, once a filter leaves out commits without rewriting the parents
 * of those shown, joined only between the commits shown, or along the first parents only once they alone are
 * followed.
 */
const joined = computed(() => {
  const commits = loader.commits.value
  const { text, author, since, noMerges, firstParent } = loader.filtered.value
  const followed = firstParent ? commits.map(commit => ({ hash: commit.hash, parents: commit.parents.slice(0, 1) })) : commits
  if (!text.trim() && !author.trim() && since === null && !noMerges) {
    return followed
  }
  const shown = new Set(commits.map(commit => commit.hash))
  return followed.map(commit => ({ hash: commit.hash, parents: commit.parents.filter(parent => shown.has(parent)) }))
})
/** The commits the graph shows: the linear branches folded left out, a dotted line standing for each. */
const graph = computed(() => foldCommits(joined.value, foldable.value ? folded.value : []))
/** The graph of the commits shown, the lines between commits far apart cut short. */
const layout = computed(() => layoutLanes(graph.value.commits, [], view.value.longEdges ? SHOWN_LONG_EDGES : SHORT_LONG_EDGES))
/** The fewest lanes a row of the graph is drawn on: the width recommended for the graph, at most {@link MIN_GRAPH_LANES}. */
const graphFloor = computed(() => Math.min(MIN_GRAPH_LANES, recommendedWidth(layout.value.rows)))
/** The parts folded, by the commit above them. */
const folds = computed(() => new Map(graph.value.fragments.map(fragment => [fragment.up, fragment])))
const rows = computed<TreeRow[]>(() => {
  const byHash = new Map(loader.commits.value.map((commit, index) => [commit.hash, { commit, index }]))
  const commits = graph.value.commits.flatMap(entry => {
    const found = byHash.get(entry.hash)
    return found ? [{ kind: 'commit' as const, ...found }] : []
  })
  if (loader.error.value) {
    return [...commits, { kind: 'error', message: loader.error.value }]
  }
  return [...commits, loader.end.value ? { kind: 'end' } : { kind: 'loading' }]
})
const { list, containerProps, wrapperProps, scrollTo } = useVirtualRows(rows, { itemHeight: ROW_HEIGHT })
const { width: treeWidth } = useElementSize(containerProps.ref)
/** The width the graph was dragged to, in pixels, 0 for its default share of the history. */
const graphWidthSetting = useLocalStorage('devtool-git-graph-width', 0)
/** The widths of the columns after the message, in pixels, as their edges were dragged. */
const columnWidths = useLocalStorage('devtool-git-tree-columns', { ...DEFAULT_COLUMN_WIDTHS }, { mergeDefaults: true })
/** The columns after the message the history shows, in order. */
const visibleColumns = computed(() => ([{ key: 'author', label: 'Author' }, { key: 'date', label: 'Date' }, { key: 'hash', label: 'Hash' }] as const).filter(column => view.value[column.key]))
/** The widest the graph is shown, in pixels: a share of the history, never fewer than {@link MIN_GRAPH_LANES} lanes. */
const graphCap = computed(() => clampGraphWidth(graphWidthSetting.value || Math.floor(treeWidth.value * GRAPH_SHARE)))
/** The width of the widest row of the graph, in pixels. */
const fullGraphWidth = computed(() => LANE_MARGIN * 2 + (Math.max(layout.value.width, graphFloor.value) - 1) * LANE_WIDTH)
const graphOverflows = computed(() => fullGraphWidth.value > graphCap.value)
/** How far the graph of every row is scrolled to the left, in pixels. */
const graphScroll = ref(0)
const graphScroller = ref<HTMLElement | null>(null)

watch([graphCap, fullGraphWidth], ([cap, full]) => {
  graphScroll.value = Math.min(graphScroll.value, Math.max(full - cap, 0))
})
watch(graphScroller, element => {
  graphScroll.value = element?.scrollLeft ?? 0
})
/** Whether the first page is being read, placeholder rows then standing for the commits. */
const firstLoading = computed(() => !loader.commits.value.length && !loader.end.value && !loader.error.value)
/** The width of the subject of each placeholder row, in percent. */
const PLACEHOLDER_WIDTHS = [62, 48, 71, 39, 56, 66, 44, 58]

watch(list, shown => {
  const last = shown.at(-1)?.data
  if (last !== undefined) {
    loader.reached(last.kind === 'commit' ? last.index : loader.commits.value.length)
  }
})
watch(loader.commits, commits => {
  if (!commits.length) {
    folded.value = []
  }
  reveal()
})
watch(loader.filtered, () => {
  jumping.value = null
  folded.value = []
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
/** The commit an arrow of the graph leads to, until it is loaded and shown. */
const jumping = ref<string | null>(null)
const filter = computed<GitTreeFilter>(() => ({
  text: searchText.value,
  author: searchAuthor.value.startsWith('author:') ? searchAuthor.value.slice('author:'.length) : '',
  branches: searchBranches.value.startsWith('branch:') ? { branch: searchBranches.value.slice('branch:'.length) } : searchBranches.value as 'all' | 'head' | 'local',
  since: searchSince.value === 'any' ? null : searchSince.value as GitTreePeriod,
  noMerges: hideMerges.value,
  path: searchPath.value,
  firstParent: view.value.firstParent,
  order: view.value.dateOrder ? 'date' : 'topo'
}))
/** Whether a search limits the history, the order and the parents followed being view options. */
const filtered = computed(() => JSON.stringify({ ...filter.value, firstParent: false, order: 'topo' }) !== JSON.stringify(NO_TREE_FILTER))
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
/** The names the user commits under: those of the authors with the email git commits as. */
const myNames = computed(() => new Set((authors.value?.authors ?? []).filter(entry => entry.email === authors.value?.me).map(entry => entry.name)))
/** The commits loaded the main folder has checked out: its commit and every commit before it. */
const onCurrentBranch = computed(() => {
  const byHash = new Map(loader.commits.value.map(entry => [entry.hash, entry]))
  const reached = new Set<string>()
  const next = mainCheckout.value?.head ? [mainCheckout.value.head] : []
  for (let hash = next.pop(); hash !== undefined; hash = next.pop()) {
    const entry = byHash.get(hash)
    if (entry && !reached.has(hash)) {
      reached.add(hash)
      next.push(...entry.parents)
    }
  }
  return reached
})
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
 * Gives the width of the graph of a row, as JetBrains IDEs give it: up to the last lane its commit or its lines take,
 * but never narrower than the width recommended for the whole graph, at most {@link MIN_GRAPH_LANES} lanes.
 * @param index The index of the row.
 * @returns The width, in pixels.
 */
function graphWidth (index: number): number {
  const row = layout.value.rows[index]
  const last = Math.max(row?.lane ?? 0, ...(row?.segments ?? []).flatMap(segment => [segment.fromLane, segment.toLane]))
  const lanes = Math.max(last + 1, graphFloor.value)
  return LANE_MARGIN * 2 + (lanes - 1) * LANE_WIDTH
}

/**
 * Shows the commit at the other end of a line of the graph cut short, reading the next pages of the history until it
 * comes, the search given up at the end of the history.
 * @param hash The commit.
 */
function jumpTo (hash: string): void {
  jumping.value = hash
  reveal()
}

/**
 * Selects the commit an arrow leads to and scrolls to it once it is loaded, else asks for the next page.
 */
function reveal (): void {
  const hash = jumping.value
  if (hash === null) {
    return
  }
  if (loader.commits.value.some(entry => entry.hash === hash)) {
    jumping.value = null
    selected.value = hash
    compareBase.value = null
    void nextTick(() => {
      const position = rows.value.findIndex(row => row.kind === 'commit' && row.commit.hash === hash)
      if (position !== -1) {
        scrollTo(position)
      }
    })
  } else if (!loader.next() && !loader.loading.value) {
    jumping.value = null
  }
}

/**
 * Shows again the commits a dotted line of the graph stands for.
 * @param up The commit above them.
 */
function unfold (up: string): void {
  keepInView(() => {
    folded.value = folded.value.filter(fragment => fragment.up !== up)
  })
}

/**
 * Changes the commits the graph shows, the commit at the top of the view kept there, or the commit above the part
 * folded that now hides it.
 * @param change The change.
 */
function keepInView (change: () => void): void {
  const top = rows.value[Math.floor((containerProps.ref.value?.scrollTop ?? 0) / ROW_HEIGHT)]
  const hash = top?.kind === 'commit' ? top.commit.hash : null
  change()
  if (hash === null) {
    return
  }
  void nextTick(() => {
    const shown = graph.value.fragments.find(fragment => fragment.middle.includes(hash))?.up ?? hash
    const position = rows.value.findIndex(row => row.kind === 'commit' && row.commit.hash === shown)
    if (position !== -1) {
      scrollTo(position)
    }
  })
}

/**
 * Tells how many commits a dotted line of the graph stands for.
 * @param up The commit above them.
 * @returns The text, such as `3 commits folded`.
 */
function foldedLabel (up: string | undefined): string {
  const count = up === undefined ? 0 : folds.value.get(up)?.middle.length ?? 0
  return `${count} ${count === 1 ? 'commit' : 'commits'} folded`
}

/**
 * Folds every linear branch of the commits loaded, or shows every commit again.
 * @param on Whether the branches are folded.
 */
function fold (on: boolean): void {
  const pinned = new Set(loader.commits.value.filter(commit => commit.refs.some(ref => ref.kind !== 'tag')).map(commit => commit.hash))
  keepInView(() => {
    folded.value = on && foldable.value ? collapseLinearBranches(joined.value, pinned) : []
  })
}

/**
 * Gives the references a commit shows: all of them, or its first one once they are compact.
 * @param entry The commit.
 * @returns The references.
 */
function shownRefs (entry: GitTreeCommit): GitRef[] {
  return view.value.compactReferences ? entry.refs.slice(0, 1) : entry.refs
}

/**
 * Gives the references of a commit left out of the row once they are compact, counted next to the first one.
 * @param entry The commit.
 * @returns The references.
 */
function hiddenRefs (entry: GitTreeCommit): GitRef[] {
  return view.value.compactReferences ? entry.refs.slice(1) : []
}

/**
 * Bounds a width of the graph: never fewer than {@link MIN_GRAPH_LANES} lanes, never more than {@link MAX_GRAPH_SHARE} of
 * the history.
 * @param width The width, in pixels.
 * @returns The width bounded, in pixels.
 */
function clampGraphWidth (width: number): number {
  const narrowest = LANE_MARGIN * 2 + (MIN_GRAPH_LANES - 1) * LANE_WIDTH
  return Math.round(Math.max(narrowest, Math.min(width, treeWidth.value * MAX_GRAPH_SHARE)))
}

/**
 * Follows a pointer pressed on the page until it is released or cancelled, wherever it goes, a move with no button
 * down ending it too.
 * @param event The press.
 * @param onMove Called with how far the pointer moved sideways since the press, in pixels.
 * @param onEnd Called once it ends.
 */
function followPointer (event: PointerEvent, onMove: (distance: number) => void, onEnd: () => void): void {
  stopFollowingPointer()
  const stop = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    stopFollowingPointer = () => undefined
  }
  const end = (ended: PointerEvent): void => {
    if (ended.pointerId !== event.pointerId) {
      return
    }
    stop()
    onEnd()
  }
  const move = (moved: PointerEvent): void => {
    if (moved.pointerId !== event.pointerId) {
      return
    }
    if (!moved.buttons) {
      end(moved)
      return
    }
    onMove(moved.clientX - event.clientX)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
  stopFollowingPointer = stop
}

/**
 * Resizes the graph while its grip is dragged, never wider than the graph, the width kept in the browser.
 * @param event The press on the grip.
 */
function resizeGraph (event: PointerEvent): void {
  const width = Math.min(graphCap.value, fullGraphWidth.value)
  followPointer(event, distance => {
    graphWidthSetting.value = clampGraphWidth(Math.min(width + distance, fullGraphWidth.value))
  }, () => undefined)
}

/**
 * Resizes a column after the message while its left edge is dragged, the width kept in the browser.
 * @param event The press on the edge.
 * @param column The column.
 */
function resizeColumn (event: PointerEvent, column: keyof typeof DEFAULT_COLUMN_WIDTHS): void {
  const width = columnWidths.value[column]
  followPointer(event, distance => {
    const [narrowest, widest] = COLUMN_WIDTH_BOUNDS
    columnWidths.value = { ...columnWidths.value, [column]: Math.round(Math.min(Math.max(width - distance, narrowest), widest)) }
  }, () => undefined)
}

/**
 * Scrolls an element sideways while a part of a row is dragged with the mouse, once the pointer moved a few pixels: a
 * plain click still picks the commit, and the click ending a drag picks nothing.
 * @param event The press on the part of the row.
 * @param scroller The element scrolled, nothing done without one.
 */
function dragToScroll (event: PointerEvent, scroller: HTMLElement | null): void {
  if (event.button !== 0 || !scroller || scroller.scrollWidth <= scroller.clientWidth) {
    return
  }
  const left = scroller.scrollLeft
  let dragging = false
  const swallow = (click: MouseEvent): void => {
    click.stopPropagation()
    click.preventDefault()
  }
  followPointer(event, distance => {
    if (dragging || Math.abs(distance) >= PAN_THRESHOLD) {
      dragging = true
      scroller.scrollLeft = left - distance
    }
  }, () => {
    if (dragging) {
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }))
    }
  })
}

/**
 * Scrolls the graph of every row sideways from a wheel or a sideways swipe over it, Shift turning the wheel sideways.
 * @param event The wheel event.
 */
function scrollGraph (event: WheelEvent): void {
  const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  const delta = sideways ? event.deltaX : event.shiftKey ? event.deltaY : 0
  if (!delta || !graphScroller.value) {
    return
  }
  event.preventDefault()
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? ROW_HEIGHT : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? graphCap.value : 1
  graphScroller.value.scrollLeft += delta * unit
}

/**
 * Draws the head of an arrow at the middle of a row, on the end of a line cut short.
 * @param x The horizontal position of its lane.
 * @param direction 1 for an arrow pointing down, -1 for one pointing up.
 * @returns The path of the arrowhead.
 */
function arrowPath (x: number, direction: 1 | -1): string {
  const tip = ROW_HEIGHT / 2 + direction * 3
  return `M ${x - 4} ${tip - direction * 4} L ${x} ${tip} L ${x + 4} ${tip - direction * 4}`
}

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
      <div class="relative min-w-32 flex-[2] basis-32">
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
        class="h-8 max-w-52 min-w-28 flex-1 basis-28"
        aria-label="Author"
      />
      <Select
        v-model="searchBranches"
        :options="branchOptions"
        class="h-8 max-w-52 min-w-28 flex-1 basis-28"
        aria-label="Branches"
      />
      <Select
        v-model="searchSince"
        :options="SINCE_OPTIONS"
        class="h-8 max-w-36 min-w-24 flex-1 basis-24"
        aria-label="Period"
      />
      <Input
        v-model="searchPath"
        class="h-8 max-w-48 min-w-28 flex-1 basis-28 font-mono text-xs"
        placeholder="File or folder"
        aria-label="A file or folder the commits change"
      />
      <div class="ml-auto flex shrink-0 items-center gap-2">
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
        <GitTreeViewMenu
          v-model="view"
          :foldable="foldable"
          @fold="fold"
        />
      </div>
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
      v-if="!firstLoading"
      class="-mb-2 flex h-5 shrink-0 items-center gap-2 overflow-hidden border-x border-transparent pr-3 text-[11px] text-muted-foreground select-none [scrollbar-gutter:stable]"
      aria-label="Columns of the history"
    >
      <span
        class="relative min-w-0 pl-2"
        :style="{ width: `${Math.min(graphCap, fullGraphWidth)}px` }"
      >
        <span class="block truncate">Graph</span>
        <span
          class="group absolute inset-y-0 -right-[9px] flex w-2.5 cursor-col-resize touch-none justify-center"
          role="separator"
          aria-orientation="vertical"
          aria-label="Width of the graph"
          title="Drag to resize the graph, double-click for its default width"
          data-graph-resizer
          @pointerdown.prevent="resizeGraph"
          @dblclick="graphWidthSetting = 0"
        >
          <span class="w-0.5 rounded bg-border group-hover:bg-primary/60" />
        </span>
      </span>
      <span class="min-w-0 flex-1 truncate">Message</span>
      <span
        v-for="column in visibleColumns"
        :key="column.key"
        :class="cn('relative shrink-0', column.key !== 'author' && 'text-right', column.key === 'author' && 'hidden sm:block', column.key === 'date' && 'hidden md:block')"
        :style="{ width: `${columnWidths[column.key]}px` }"
      >
        <span
          class="group absolute inset-y-0 -left-[9px] flex w-2.5 cursor-col-resize touch-none justify-center"
          role="separator"
          aria-orientation="vertical"
          :aria-label="`Width of the ${column.label.toLowerCase()} column`"
          title="Drag to resize the column, double-click for its default width"
          @pointerdown.prevent="event => resizeColumn(event, column.key)"
          @dblclick="columnWidths = { ...columnWidths, [column.key]: DEFAULT_COLUMN_WIDTHS[column.key] }"
        >
          <span class="w-0.5 rounded bg-border group-hover:bg-primary/60" />
        </span>
        <span class="block truncate">{{ column.label }}</span>
      </span>
    </div>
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
      class="h-2/5 min-h-40 shrink-0 rounded-md border [scrollbar-gutter:stable]"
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
              :class="cn('flex h-[30px] w-full items-center gap-2 pr-3 text-left hover:bg-accent/50', view.currentBranch && onCurrentBranch.has(row.commit.hash) && 'bg-blue-500/5', (selected === row.commit.hash || compareBase === row.commit.hash) && 'bg-accent', marked === row.commit.hash && 'ring-1 ring-primary/60 ring-inset')"
              :data-commit="row.commit.hash"
              :data-compared="compareBase === row.commit.hash || undefined"
              @click="pick(row.commit.hash, $event)"
              @contextmenu="pickForMenu(row.commit.hash)"
            >
              <span
                :class="cn('flex min-w-0 overflow-hidden', graphOverflows && 'cursor-grab active:cursor-grabbing')"
                :style="{ width: `${Math.min(graphWidth(index), graphCap)}px` }"
                @wheel="scrollGraph"
                @pointerdown="event => dragToScroll(event, graphScroller)"
              >
                <svg
                  :width="graphWidth(index)"
                  :height="ROW_HEIGHT"
                  class="shrink-0"
                  :style="{ marginLeft: `-${graphScroll}px` }"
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
                    :stroke-dasharray="segment.folded ? '0.5 4' : undefined"
                  />
                  <rect
                    v-for="(segment, position) in (layout.rows[index]?.segments ?? []).filter(entry => entry.folded)"
                    :key="`fold:${position}`"
                    :x="Math.min(laneX(segment.fromLane), laneX(segment.toLane)) - 5"
                    :y="segment.fromY * ROW_HEIGHT"
                    :width="Math.abs(laneX(segment.toLane) - laneX(segment.fromLane)) + 10"
                    :height="(segment.toY - segment.fromY) * ROW_HEIGHT"
                    fill="transparent"
                    class="cursor-pointer"
                    role="button"
                    :aria-label="`Show ${foldedLabel(segment.folded)}`"
                    data-graph-fold
                    @click.stop="segment.folded && unfold(segment.folded)"
                  >
                    <title>{{ foldedLabel(segment.folded) }}: click to show them</title>
                  </rect>
                  <g
                    v-for="(segment, position) in (layout.rows[index]?.segments ?? []).filter(entry => entry.arrow)"
                    :key="`arrow:${position}`"
                    class="cursor-pointer"
                    role="button"
                    :aria-label="segment.arrow === 'down' ? `Go to the parent ${shortHash(segment.target ?? '')}` : `Go to the child ${shortHash(segment.target ?? '')}`"
                    data-graph-arrow
                    @click.stop="segment.target && jumpTo(segment.target)"
                  >
                    <title>{{ segment.arrow === 'down' ? 'The line goes on below: go to the parent' : 'The line comes from above: go to the child' }}</title>
                    <circle
                      :cx="laneX(segment.toLane)"
                      :cy="ROW_HEIGHT / 2"
                      r="7"
                      fill="transparent"
                    />
                    <path
                      :d="arrowPath(laneX(segment.toLane), segment.arrow === 'down' ? 1 : -1)"
                      fill="none"
                      :stroke="laneColor(segment.color)"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </g>
                  <circle
                    :cx="laneX(layout.rows[index]?.lane ?? 0)"
                    :cy="ROW_HEIGHT / 2"
                    r="4"
                    class="fill-background"
                    :stroke="laneColor(layout.rows[index]?.lane ?? 0)"
                    stroke-width="2"
                  />
                </svg>
              </span>
              <span class="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <span
                  :class="cn('min-w-16 truncate text-sm', view.myCommits && myNames.has(row.commit.author) && 'font-semibold', view.mergeCommits && row.commit.parents.length > 1 && 'text-muted-foreground')"
                  :style="{ order: view.referencesLeft ? 1 : 0 }"
                  :title="row.commit.subject"
                >{{ row.commit.subject }}</span>
                <span
                  v-if="row.commit.refs.length"
                  class="flex max-w-[60%] shrink-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0"
                  :title="row.commit.refs.map(label => label.name).join('\n')"
                  data-commit-refs
                  :style="{ order: view.referencesLeft ? 0 : 1 }"
                  @pointerdown="event => dragToScroll(event, event.currentTarget as HTMLElement)"
                >
                  <template
                    v-for="label in shownRefs(row.commit)"
                    :key="`${label.kind}:${label.name}`"
                  >
                    <span
                      v-if="label.kind === 'tag' && !view.tagNames"
                      class="flex shrink-0 items-center text-amber-600"
                      :title="label.name"
                      :aria-label="`Tag ${label.name}`"
                    ><Tag class="size-3.5" /></span>
                    <span
                      v-else
                      :class="refClass(label)"
                      :title="label.current ? `HEAD, ${label.name}` : label.name"
                    >{{ label.current ? `HEAD → ${label.name}` : label.name }}</span>
                  </template>
                  <span
                    v-if="hiddenRefs(row.commit).length"
                    class="shrink-0 rounded-full border px-1.5 text-[11px] leading-4 text-muted-foreground"
                    :title="hiddenRefs(row.commit).map(label => label.name).join('\n')"
                  >+{{ hiddenRefs(row.commit).length }}</span>
                </span>
              </span>
              <span
                v-if="view.author"
                class="hidden shrink-0 truncate text-xs text-muted-foreground sm:inline"
                :style="{ width: `${columnWidths.author}px` }"
                :title="row.commit.author"
              >{{ row.commit.author }}</span>
              <span
                v-if="view.date"
                class="hidden shrink-0 truncate text-right text-xs text-muted-foreground md:inline"
                :style="{ width: `${columnWidths.date}px` }"
              >{{ commitDate(row.commit) }}</span>
              <span
                v-if="view.hash"
                class="shrink-0 truncate text-right font-mono text-xs text-primary"
                :style="{ width: `${columnWidths.hash}px` }"
              >{{ shortHash(row.commit.hash) }}</span>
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
      v-if="!firstLoading"
      class="-mt-2 ml-px flex shrink-0 items-center gap-1"
    >
      <div
        ref="graphScroller"
        class="overflow-x-auto"
        :style="{ width: `${Math.min(graphCap, fullGraphWidth)}px` }"
        data-graph-scroller
        @scroll="graphScroll = ($event.target as HTMLElement).scrollLeft"
      >
        <div :style="{ width: `${fullGraphWidth}px`, height: '1px' }" />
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

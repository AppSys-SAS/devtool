<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onDeactivated, ref, useId, watch } from 'vue'
import { useElementSize, useLocalStorage } from '@vueuse/core'
import { useRoute } from 'vue-router'
import { Copy, EyeOff, Focus, FolderGit2, GitBranchPlus, GitCommitHorizontal, GitCompare, History, LoaderCircle, Search, Tag, Undo2, X } from '@lucide/vue'
import type { GitRef, GitReflogEntry, GitRepositoryPayload, GitResetMode, GitTreeCommit, GitTreeFilter } from '@appsys-sas/devtool-shared'
import { NO_TREE_FILTER } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ContextMenu, { type ContextMenuEntry } from '@/components/ContextMenu.vue'
import GitActionLine from '@/components/git/GitActionLine.vue'
import GitChangeColumns from '@/components/git/GitChangeColumns.vue'
import GitChangedFiles from '@/components/git/GitChangedFiles.vue'
import GitConflictDialog from '@/components/git/GitConflictDialog.vue'
import GitReflogDialog from '@/components/git/GitReflogDialog.vue'
import GitRefusal from '@/components/git/GitRefusal.vue'
import GitTagDialog from '@/components/git/GitTagDialog.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import GitAuthorFilter from '@/components/git/GitAuthorFilter.vue'
import GitPeriodFilter from '@/components/git/GitPeriodFilter.vue'
import GitRefVisibilityMenu from '@/components/git/GitRefVisibilityMenu.vue'
import GitTreeViewMenu from '@/components/git/GitTreeViewMenu.vue'
import PromptDialog from '@/components/PromptDialog.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { useArrowKeys } from '@/composables/useArrowKeys'
import { useDiffPrefetch } from '@/composables/useDiffPrefetch'
import { useGitAvatars } from '@/composables/useGitAvatars'
import { useGitRefVisibility } from '@/composables/useGitRefVisibility'
import { useGitTreeView } from '@/composables/useGitTreeView'
import { useVirtualRows } from '@/composables/useVirtualRows'
import { collapseLinearBranches, foldCommits, type LinearFragment } from '@/lib/git-collapse'
import { layoutLanes, recommendedWidth, SHORT_LONG_EDGES, SHOWN_LONG_EDGES } from '@/lib/git-lanes'
import { GitTreeLoader } from '@/lib/git-tree'
import { authorHue, authorInitials, commitDate, shortHash } from '@/lib/git'
import { FILE_HISTORY } from '@/lib/file-history'
import { cn } from '@/lib/utils'
import gitStore, { commitFilesKey, diffKey } from '@/stores/git'
import wsStore from '@/stores/ws'

/** The key held while clicking a commit to compare it with the one selected; Ctrl-click is a right click on macOS. */
const COMPARE_KEY = navigator.userAgent.includes('Mac') ? 'Cmd' : 'Ctrl'
const ROW_HEIGHT = 30
/** How long a search typed waits for more typing before the history is read again, in milliseconds. */
const TYPING_DELAY_MS = 300
/** The width of a lane of the graph and the margin around it, in pixels: classic, or wide enough for pictures of authors. */
const LANE_SIZES = { classic: { width: 14, margin: 8 }, avatars: { width: 24, margin: 12 } }
const LANE_MARGIN = LANE_SIZES.classic.margin
/** Stands for the changes of a checkout not committed yet among the commits of the history, never a hash. */
const WIP = 'uncommitted'
/** The radius of the picture of the author drawn on a commit of the graph, in pixels. */
const NODE_AVATAR_RADIUS = 10
/** The width and height of the picture of the author before the name of the author, in pixels. */
const AVATAR_SIZE = 18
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
/** The look of a branch of a remote, and of the count of the references a compact row leaves out. */
const REMOTE_REF_CLASS = 'border-slate-500/40 bg-slate-500/10 text-slate-700 dark:text-slate-300'
/** The look of each kind of reference. */
const REF_CLASSES: Record<GitRef['kind'] | 'current', string> = {
  current: 'border-blue-500/50 bg-blue-500/15 font-medium text-blue-700 dark:text-blue-300',
  local: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  remote: REMOTE_REF_CLASS,
  tag: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  head: 'border-blue-500/50 bg-blue-500/15 font-medium text-blue-700 dark:text-blue-300'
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
const repositoryId = props.repository.id
const loader = gitStore.treeLoaders.get(repositoryId) ?? new GitTreeLoader(repositoryId, (request, skip, after, filter) => wsStore.gitTreeRead(repositoryId, request, skip, after, filter), `devtool-git-tree:${repositoryId}`)
gitStore.treeLoaders.set(repositoryId, loader)
onBeforeUnmount(() => {
  loader.close()
  stopFollowingPointer()
})
onDeactivated(() => stopFollowingPointer())
/** Stops following the pointer pressed on the history, if one is followed. */
let stopFollowingPointer = (): void => undefined

const view = useGitTreeView()
/** The width of a lane of the graph and the margin around it, as the graph is drawn. */
const sizes = computed(() => LANE_SIZES[view.value.avatarGraph ? 'avatars' : 'classic'])
/** The pictures of the authors the forge shows. */
const authorAvatars = useGitAvatars(() => props.repository.id)
/** The pictures of authors the graph could not load, drawn as initials instead. */
const brokenAvatars = ref(new Set<string>())
/** Sets the ids of the graph of this history apart from those of another one shown at once. */
const graphId = useId()
/** The checkout the changes of a commit are made in and whose history may be shown alone, by folder. */
const place = ref('')
const checkouts = computed(() => props.repository.checkouts.filter(checkout => !checkout.gone && !checkout.error))
const placeCheckout = computed(() => checkouts.value.find(checkout => checkout.path === place.value) ?? null)
/** The changes of the checkout chosen not committed yet, as a row on top of its commit, null when it has none. */
const wip = computed<GitTreeCommit | null>(() => {
  const checkout = placeCheckout.value
  if (!checkout?.changes.length) {
    return null
  }
  const count = checkout.changes.length
  return { hash: WIP, parents: checkout.head ? [checkout.head] : [], subject: `${count} uncommitted ${count === 1 ? 'change' : 'changes'}`, author: '', email: '', date: Date.now(), refs: [] }
})
/**
 * The linear branches folded, as JetBrains IDEs fold them: those of the commits loaded when folding was asked, the
 * commits loaded since left unfolded, a part leaving once unfolded.
 */
const folded = ref<LinearFragment[]>([])
/** Whether the linear branches may be folded: on the whole graph only, no search leaving commits out. */
const foldable = computed(() => {
  const { text, authors, since, until, noMerges, path, firstParent } = loader.filtered.value
  return !text.trim() && !authors.length && since === null && until === null && !noMerges && !path.trim() && !firstParent
})
/**
 * The commits the graph joins: as git gives them, or, once a filter leaves out commits without rewriting the parents
 * of those shown, joined only between the commits shown, or along the first parents only once they alone are
 * followed.
 */
const joined = computed(() => {
  const commits = loader.commits.value
  const { text, authors, since, until, noMerges, firstParent } = loader.filtered.value
  const followed = firstParent ? commits.map(commit => ({ hash: commit.hash, parents: commit.parents.slice(0, 1) })) : commits
  if (!text.trim() && !authors.length && since === null && until === null && !noMerges) {
    return followed
  }
  const shown = new Set(commits.map(commit => commit.hash))
  return followed.map(commit => ({ hash: commit.hash, parents: commit.parents.filter(parent => shown.has(parent)) }))
})
/** The commits the graph shows: the linear branches folded left out, a dotted line standing for each. */
const graph = computed(() => foldCommits(joined.value, foldable.value ? folded.value : []))
/**
 * The graph of the commits shown, the lines between commits far apart cut short, the changes not committed yet on top,
 * joined to their commit only while it is shown.
 */
const layout = computed(() => {
  const commits = graph.value.commits
  const shown = new Set(commits.map(commit => commit.hash))
  const top = wip.value ? [{ hash: WIP, parents: wip.value.parents.filter(parent => shown.has(parent)) }] : []
  return layoutLanes([...top, ...commits], [], view.value.longEdges ? SHOWN_LONG_EDGES : SHORT_LONG_EDGES)
})
/** The fewest lanes a row of the graph is drawn on: the width recommended for the graph, at most {@link MIN_GRAPH_LANES}. */
const graphFloor = computed(() => Math.min(MIN_GRAPH_LANES, recommendedWidth(layout.value.rows)))
/** The parts folded, by the commit above them. */
const folds = computed(() => new Map(graph.value.fragments.map(fragment => [fragment.up, fragment])))
const rows = computed<TreeRow[]>(() => {
  const byHash = new Map(loader.commits.value.map((commit, index) => [commit.hash, { commit, index }]))
  const commits = [
    ...(wip.value ? [{ kind: 'commit' as const, commit: wip.value, index: -1 }] : []),
    ...graph.value.commits.flatMap(entry => {
      const found = byHash.get(entry.hash)
      return found ? [{ kind: 'commit' as const, ...found }] : []
    })
  ]
  if (loader.error.value) {
    return [...commits, { kind: 'error', message: loader.error.value }]
  }
  return [...commits, loader.end.value ? { kind: 'end' } : { kind: 'loading' }]
})
const { list, containerProps, wrapperProps, scrollTo } = useVirtualRows(rows, { itemHeight: ROW_HEIGHT })
const { width: treeWidth } = useElementSize(containerProps.ref)
watch(
  () => ((view.value.avatar || view.value.avatarGraph) && view.value.forgeAvatars ? list.value.flatMap(({ data }) => (data.kind === 'commit' ? [{ email: data.commit.email, name: data.commit.author }] : [])) : []),
  authors => authorAvatars.want(authors)
)
/** The width the graph was dragged to, in pixels, 0 for its default share of the history. */
const graphWidthSetting = useLocalStorage('devtool-git-graph-width', 0)
/** The widths of the columns after the message, in pixels, as their edges were dragged. */
const columnWidths = useLocalStorage('devtool-git-tree-columns', { ...DEFAULT_COLUMN_WIDTHS }, { mergeDefaults: true })
/** The columns after the message the history shows, in order. */
const visibleColumns = computed(() => ([{ key: 'author', label: 'Author' }, { key: 'date', label: 'Date' }, { key: 'hash', label: 'Hash' }] as const)
  .filter(column => view.value[column.key] || (column.key === 'author' && view.value.avatar))
  .map(column => ({ ...column, width: column.key === 'author' && !view.value.author ? AVATAR_SIZE : columnWidths.value[column.key], resizable: column.key !== 'author' || view.value.author })))
/** The widest the graph is shown, in pixels: a share of the history, never fewer than {@link MIN_GRAPH_LANES} lanes. */
const graphCap = computed(() => clampGraphWidth(graphWidthSetting.value || Math.floor(treeWidth.value * GRAPH_SHARE)))
/** The width of the widest row of the graph, in pixels. */
const fullGraphWidth = computed(() => sizes.value.margin * 2 + (Math.max(layout.value.width, graphFloor.value) - 1) * sizes.value.width)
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
watch(() => placeCheckout.value?.head, head => {
  if (head && folded.value.some(fragment => fragment.middle.includes(head))) {
    folded.value = folded.value.filter(fragment => !fragment.middle.includes(head))
  }
})

const selected = ref<string | null>(null)
/** The commit the selected one is compared with, null to see what the selected commit alone changes. */
const compareBase = ref<string | null>(null)
/** The commit marked to be compared with another one chosen next from its menu. */
const marked = ref<string | null>(null)
const file = ref<string | null>(null)
const commit = computed(() => loader.commits.value.find(entry => entry.hash === selected.value) ?? null)
/** Opens the history of a file, null outside the Git page. */
const showFileHistory = inject(FILE_HISTORY, null)
const files = computed(() => (selected.value ? gitStore.commitFiles.value[commitFilesKey(props.repository.id, compareBase.value, selected.value)] ?? null : null))
const target = computed(() => (selected.value && file.value ? { repository: props.repository.id, base: compareBase.value, tip: selected.value, path: file.value } : null))
const diff = computed(() => (target.value ? gitStore.diffs.value[diffKey(target.value)] ?? null : null))
useDiffPrefetch(() => (selected.value ? (files.value?.files ?? []).map(entry => ({ repository: props.repository.id, base: compareBase.value, tip: selected.value!, path: entry.path })) : []), () => target.value)

/** The filters of the history, as chosen. */
const searchText = ref('')
const searchAuthors = ref<string[]>([])
/** Whether the history is of the branch of the checkout chosen only. */
const headOnly = ref(false)
const searchSince = ref<string | null>(null)
const searchUntil = ref<string | null>(null)
const searchPath = ref('')
const hideMerges = ref(false)
/** The commit an arrow of the graph leads to, until it is loaded and shown. */
const jumping = ref<string | null>(null)
/** The references the history hides or shows alone. */
const refVisibility = useGitRefVisibility(() => props.repository.id)
/** The remotes of the repository, once its branches are read. */
const remotes = computed(() => gitStore.branches.value[props.repository.id]?.remotes ?? [])
const filter = computed<GitTreeFilter>(() => ({
  text: searchText.value,
  authors: searchAuthors.value,
  branches: headOnly.value ? 'head' : 'all',
  checkout: headOnly.value && place.value ? place.value : null,
  since: searchSince.value,
  until: searchUntil.value,
  noMerges: hideMerges.value,
  path: searchPath.value,
  firstParent: view.value.firstParent,
  order: view.value.dateOrder ? 'date' : 'topo',
  hidden: refVisibility.visibility.value.hidden,
  solo: refVisibility.visibility.value.solo,
  soloOwn: refVisibility.visibility.value.own
}))
/** Whether a search limits the history, the order, the parents followed and the references shown being kept apart. */
const filtered = computed(() => JSON.stringify({ ...filter.value, firstParent: false, order: 'topo', hidden: NO_TREE_FILTER.hidden, solo: NO_TREE_FILTER.solo, soloOwn: false }) !== JSON.stringify(NO_TREE_FILTER))
watch(() => route.query.path, value => {
  if (typeof value === 'string' && value && route.params.repository === props.repository.id) {
    searchPath.value = value
  }
}, { immediate: true })

/**
 * The file the address asks to show, with the commit to show it in: selected once the history of the file is read,
 * the latest commit of that history when it does not hold the commit asked for.
 */
const asked = ref<{ path: string | null, commit: string | null } | null>(null)
/** Whether the history of the file was asked for since {@link asked} was set, the commits loaded before being stale. */
let readSinceAsked = false
/** The commit asked for alone, looked for through the whole history. */
let askedJump: string | null = null
/** The commit asked for that the repository does not hold, until it is fetched. */
const missing = ref<string | null>(null)
/** The commit asked for that the history loaded does not hold, while the repository is asked whether it holds it. */
const checking = ref<string | null>(null)
watch(() => (checking.value ? gitStore.commitFiles.value[commitFilesKey(props.repository.id, null, checking.value)] ?? null : null), read => {
  const hash = checking.value
  if (!read || !hash) {
    return
  }
  checking.value = null
  if (read.error) {
    missing.value = hash
  } else {
    jumpTo(hash)
  }
})
/** The file to open once the files of the commit selected for {@link asked} are read, with that commit. */
let askedFile: { commit: string, path: string } | null = null
watch([() => route.query.path, () => route.query.commit], ([path, commit]) => {
  if (route.params.repository !== props.repository.id) {
    return
  }
  const wanted = typeof path === 'string' && path ? path : null
  const hash = typeof commit === 'string' && commit ? commit : null
  if (wanted === null && hash === null) {
    return
  }
  if (wanted === null && filtered.value) {
    clearFilters()
  }
  asked.value = { path: wanted, commit: hash }
  askedFile = null
  readSinceAsked = loader.filtered.value.path === (wanted ?? '') && (wanted !== null || !filtered.value)
  if (readSinceAsked) {
    loader.start()
  }
}, { immediate: true })
watch(loader.filtered, value => {
  if (asked.value && value.path === (asked.value.path ?? '')) {
    readSinceAsked = true
  }
})
watch(selected, hash => {
  if (askedFile && hash !== askedFile.commit) {
    askedFile = null
  }
})
watch([asked, loader.filtered, loader.loading, loader.commits], ([wanted, filtered, loading, commits]) => {
  if (!wanted || loading || !readSinceAsked || filtered.path !== (wanted.path ?? '')) {
    return
  }
  asked.value = null
  if (wanted.path === null) {
    if (wanted.commit !== null) {
      missing.value = null
      const loaded = commits.find(entry => entry.hash.startsWith(wanted.commit ?? ''))?.hash
      askedJump = loaded ?? wanted.commit
      if (loaded) {
        jumpTo(loaded)
      } else {
        gitStore.forgetCommitFiles(props.repository.id, null, wanted.commit)
        checking.value = wanted.commit
        wsStore.gitCommitFilesRead(props.repository.id, null, wanted.commit)
      }
    }
    return
  }
  const hash = commits.find(entry => wanted.commit !== null && entry.hash.startsWith(wanted.commit))?.hash ?? commits[0]?.hash ?? null
  if (!hash) {
    return
  }
  if (hash === selected.value && compareBase.value === null) {
    file.value = wanted.path
    return
  }
  askedFile = { commit: hash, path: wanted.path }
  selected.value = hash
  compareBase.value = null
}, { immediate: true })
loader.show(filter.value)
wsStore.gitBranchesRead(props.repository.id)
let typing: ReturnType<typeof setTimeout> | undefined
watch(filter, value => {
  clearTimeout(typing)
  const current = loader.filtered.value
  if (JSON.stringify(value) === JSON.stringify(current)) {
    return
  }
  if (JSON.stringify({ ...value, text: current.text, path: current.path }) === JSON.stringify(current)) {
    typing = setTimeout(() => loader.filter(value), TYPING_DELAY_MS)
  } else {
    loader.filter(value)
  }
})
onBeforeUnmount(() => clearTimeout(typing))

/**
 * Shows the whole history again, every filter emptied.
 */
function clearFilters (): void {
  searchText.value = ''
  searchAuthors.value = []
  headOnly.value = false
  searchSince.value = null
  searchUntil.value = null
  searchPath.value = ''
  hideMerges.value = false
}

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
/** The email git commits as in the repository, in lower case, null when none is set. */
const myEmail = computed(() => props.repository.me?.toLowerCase() ?? null)
/** The commits loaded the checkout chosen has checked out: its commit and every commit before it. */
const onCurrentBranch = computed(() => {
  const byHash = new Map(loader.commits.value.map(entry => [entry.hash, entry]))
  const reached = new Set<string>()
  const head = placeCheckout.value?.head ?? mainCheckout.value?.head
  const next = head ? [head] : []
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
watch(wip, value => {
  if (!value && selected.value === WIP) {
    selected.value = null
  }
})
watch(() => refVisibility.soloCount.value, (count, before) => {
  if (count > before) {
    headOnly.value = false
  }
})
watch(heads, () => loader.show(loader.filtered.value))
watch(() => mainCheckout.value?.action, action => {
  const hash = missing.value
  if (hash && action?.action === 'fetch' && action.status === 'succeeded') {
    missing.value = null
    askedJump = hash
    loader.start()
    jumpTo(hash)
  }
})

/**
 * Fetches the commits of the remotes of the repository, the commit asked for and missing being looked for again once
 * its references change.
 */
function fetchMissing (): void {
  if (mainCheckout.value) {
    wsStore.gitRun({ repository: props.repository.id, checkout: mainCheckout.value.path, action: 'fetch' })
  }
}

watch([selected, compareBase], ([hash, base]) => {
  file.value = null
  if (hash && hash !== WIP) {
    wsStore.gitCommitFilesRead(props.repository.id, base, hash)
  }
})
/**
 * Selects a commit, or, with Ctrl or Cmd held, compares the commit selected with it; the changes not committed yet
 * are only selected.
 * @param hash The commit.
 * @param event The click.
 */
function pick (hash: string, event: MouseEvent): void {
  if ((event.metaKey || event.ctrlKey) && selected.value && selected.value !== hash && ![selected.value, hash].includes(WIP)) {
    compare(selected.value, hash)
    return
  }
  selected.value = hash
  compareBase.value = null
}

const moveWithArrows = useArrowKeys(rows, {
  container: containerProps.ref,
  rowHeight: ROW_HEIGHT,
  chosen: row => row.kind === 'commit' && row.commit.hash === selected.value,
  choosable: row => row.kind === 'commit',
  choose: row => {
    if (row.kind === 'commit') {
      selected.value = row.commit.hash
      compareBase.value = null
    }
  }
})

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
  const found: GitTreeCommit = loader.commits.value.find(candidate => candidate.hash === entry.hash) ?? { hash: entry.hash, parents: [], subject: entry.subject, author: '', email: '', date: entry.date, refs: [] }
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
 * Gives the entries of the menu of a commit: its changes in the checkout chosen, a branch from it, and copies; none
 * for the changes not committed yet.
 * @param entry The commit.
 * @returns The entries.
 */
function menuOf (entry: GitTreeCommit): ContextMenuEntry[] {
  if (entry.hash === WIP) {
    return []
  }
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
    ...refEntries(entry),
    { label: 'Copy the hash', icon: Copy, run: () => void navigator.clipboard.writeText(entry.hash) },
    { label: 'Copy the message', icon: Copy, run: () => void navigator.clipboard.writeText(entry.subject) }
  ]
}

/**
 * Gives the entries of the menu of a commit hiding its references from the history or showing them alone.
 * @param entry The commit.
 * @returns The entries, followed by a separator, none when no branch or tag points at it.
 */
function refEntries (entry: GitTreeCommit): ContextMenuEntry[] {
  const named = entry.refs.flatMap(label => (label.kind === 'head' ? [] : [{ kind: label.kind, name: label.name }]))
  if (!named.length) {
    return []
  }
  return [
    {
      label: 'Hide in the graph',
      icon: EyeOff,
      entries: named.map(({ kind, name }) => ({ label: name, disabled: refVisibility.isHidden(kind, name), run: () => refVisibility.setHidden(kind, name, true) }))
    },
    {
      label: 'Show alone',
      icon: Focus,
      entries: named.map(({ kind, name }) => {
        const solo = refVisibility.isSolo(kind, name)
        return { label: solo ? `${name} (stop)` : name, run: () => refVisibility.setSolo(kind, name, !solo) }
      })
    },
    'separator'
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
 * Shows the history of a file from the commit chosen in its window, compared with the checkout the history follows,
 * or filters the history by the file outside the Git page.
 * @param path The path of the file in the commit.
 */
function historyOf (path: string): void {
  if (showFileHistory && selected.value) {
    showFileHistory({ repository: props.repository.id, path, start: { commit: selected.value }, checkout: placeCheckout.value?.path ?? null })
  } else {
    searchPath.value = path
  }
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
  if (!value) {
    return
  }
  const wanted = askedFile && askedFile.commit === selected.value ? value.files.find(entry => entry.path === askedFile?.path)?.path : undefined
  if (askedFile?.commit === selected.value) {
    askedFile = null
  }
  if (wanted) {
    file.value = wanted
  } else if (file.value === null) {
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
  return sizes.value.margin * 2 + (lanes - 1) * sizes.value.width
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
 * Selects the commit an arrow or a link leads to, named by its hash or the start of it, and scrolls to it once it is
 * loaded, else asks for the next page.
 */
function reveal (): void {
  const hash = jumping.value
  if (hash === null) {
    return
  }
  const found = loader.commits.value.find(entry => entry.hash.startsWith(hash))?.hash
  if (found) {
    jumping.value = null
    selected.value = found
    compareBase.value = null
    void nextTick(() => {
      const position = rows.value.findIndex(row => row.kind === 'commit' && row.commit.hash === found)
      if (position !== -1) {
        scrollTo(position)
      }
    })
  } else if (!loader.next() && !loader.loading.value) {
    if (hash === askedJump) {
      missing.value = hash
    }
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
  if (placeCheckout.value?.head) {
    pinned.add(placeCheckout.value.head)
  }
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
  const narrowest = sizes.value.margin * 2 + (MIN_GRAPH_LANES - 1) * sizes.value.width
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
  return sizes.value.margin + lane * sizes.value.width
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
 * Gives the address of the picture of the author of a commit, null to draw the initials.
 * @param entry The commit.
 * @returns The address, null when the forge shows none, failed to load or is not asked.
 */
function avatarUrl (entry: GitTreeCommit): string | null {
  const url = view.value.forgeAvatars ? authorAvatars.avatars.value[entry.email.toLowerCase()] ?? null : null
  return url && !brokenAvatars.value.has(url) ? url : null
}

/**
 * Keeps a picture of an author the graph could not load out of it, its initials drawn instead.
 * @param url The address of the picture.
 */
function avatarFailed (url: string | null): void {
  if (url) {
    brokenAvatars.value = new Set(brokenAvatars.value).add(url)
  }
}

/**
 * Gives the path of a line of the graph within a row: straight along a lane, a smooth curve from one lane to another.
 * @param segment The line.
 * @param segment.fromLane The lane it starts on.
 * @param segment.fromY Where it starts, as a share of the height of the row.
 * @param segment.toLane The lane it ends on.
 * @param segment.toY Where it ends, as a share of the height of the row.
 * @returns The path.
 */
function segmentPath (segment: { fromLane: number, fromY: number, toLane: number, toY: number }): string {
  const [x1, y1, x2, y2] = [laneX(segment.fromLane), segment.fromY * ROW_HEIGHT, laneX(segment.toLane), segment.toY * ROW_HEIGHT]
  const middle = (y1 + y2) / 2
  return x1 === x2 ? `M ${x1} ${y1} L ${x2} ${y2}` : `M ${x1} ${y1} C ${x1} ${middle}, ${x2} ${middle}, ${x2} ${y2}`
}

/**
 * Gives the class of a reference label, faded when the history hides the reference.
 * @param label The reference.
 * @returns The class.
 */
function refClass (label: GitRef): string {
  return cn('max-w-40 min-w-14 shrink-[4] truncate rounded-full border px-1.5 text-[11px] leading-4 whitespace-nowrap', REF_CLASSES[label.current ? 'current' : label.kind], label.kind !== 'head' && refVisibility.isHidden(label.kind, label.name) && 'opacity-40')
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
      <label class="flex items-center gap-1.5 text-xs">
        <Checkbox
          :model-value="headOnly"
          aria-label="Show only the history of the checkout chosen"
          @update:model-value="value => headOnly = value === true"
        />
        Only its history
      </label>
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
      v-if="missing"
      class="flex shrink-0 flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
    >
      <span class="min-w-0 flex-1">
        The commit <code>{{ missing.slice(0, 8) }}</code> is not in this repository yet: fetch it from the remotes to show it.
      </span>
      <Button
        size="sm"
        variant="outline"
        class="h-7 gap-1.5"
        :disabled="!mainCheckout || mainCheckout.action?.status === 'running'"
        @click="fetchMissing"
      >
        <LoaderCircle
          v-if="mainCheckout?.action?.action === 'fetch' && mainCheckout.action.status === 'running'"
          class="size-3.5 animate-spin"
        />
        Fetch
      </Button>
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
      <GitAuthorFilter
        v-model="searchAuthors"
        :repository="repository.id"
      />
      <GitRefVisibilityMenu
        v-model:head-only="headOnly"
        v-model:no-merges="hideMerges"
        :repository="repository.id"
        :remotes="remotes"
      />
      <GitPeriodFilter
        v-model:since="searchSince"
        v-model:until="searchUntil"
      />
      <Input
        v-model="searchPath"
        class="h-8 max-w-48 min-w-28 flex-1 basis-28 font-mono text-xs"
        placeholder="File or folder"
        aria-label="A file or folder the commits change"
      />
      <div class="ml-auto flex shrink-0 items-center gap-2">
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
        :class="cn('relative shrink-0', column.key === 'author' && view.author && 'hidden sm:block', column.key === 'date' && 'hidden md:block')"
        :style="{ width: `${column.width}px` }"
      >
        <span
          v-if="column.resizable"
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
        <span class="block truncate">{{ column.key === 'author' && !view.author ? '' : column.label }}</span>
      </span>
    </div>
    <div
      v-if="firstLoading"
      class="surface h-2/5 min-h-40 shrink-0 overflow-hidden rounded-md border"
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
          class="shrink-0 text-foreground/10"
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
          class="h-3 animate-pulse rounded bg-foreground/10"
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
      class="surface h-2/5 min-h-40 shrink-0 rounded-md border outline-none [scrollbar-gutter:stable]"
      data-testid="git-tree"
      tabindex="-1"
      @keydown="moveWithArrows"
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
              :class="cn('flex h-[30px] w-full items-center gap-2 pr-3 text-left hover:bg-accent/50', selected === row.commit.hash || compareBase === row.commit.hash ? 'bg-accent' : view.currentBranch && onCurrentBranch.has(row.commit.hash) && 'bg-blue-500/[0.035] dark:bg-blue-500/5', marked === row.commit.hash && 'ring-1 ring-primary/60 ring-inset')"
              :style="view.avatarGraph && (selected === row.commit.hash || compareBase === row.commit.hash) ? { backgroundColor: `color-mix(in oklab, ${laneColor(layout.rows[index]?.lane ?? 0)} 18%, transparent)` } : undefined"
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
                  <path
                    v-for="(segment, position) in layout.rows[index]?.segments ?? []"
                    :key="position"
                    :d="view.avatarGraph ? segmentPath(segment) : `M ${laneX(segment.fromLane)} ${segment.fromY * ROW_HEIGHT} L ${laneX(segment.toLane)} ${segment.toY * ROW_HEIGHT}`"
                    fill="none"
                    :stroke="laneColor(segment.color)"
                    :stroke-width="view.avatarGraph ? 2.5 : 2"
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
                    v-if="row.commit.hash === WIP"
                    :cx="laneX(layout.rows[index]?.lane ?? 0)"
                    :cy="ROW_HEIGHT / 2"
                    r="5"
                    class="fill-background"
                    :stroke="laneColor(layout.rows[index]?.lane ?? 0)"
                    stroke-width="2"
                    stroke-dasharray="2.5 2"
                  />
                  <g
                    v-else-if="view.avatarGraph && row.commit.parents.length < 2"
                    data-graph-avatar
                  >
                    <clipPath :id="`${graphId}-avatar-${row.commit.hash}`">
                      <circle
                        :cx="laneX(layout.rows[index]?.lane ?? 0)"
                        :cy="ROW_HEIGHT / 2"
                        :r="NODE_AVATAR_RADIUS"
                      />
                    </clipPath>
                    <circle
                      :cx="laneX(layout.rows[index]?.lane ?? 0)"
                      :cy="ROW_HEIGHT / 2"
                      :r="NODE_AVATAR_RADIUS + 1.5"
                      :fill="laneColor(layout.rows[index]?.lane ?? 0)"
                    />
                    <image
                      v-if="avatarUrl(row.commit)"
                      :href="avatarUrl(row.commit) ?? undefined"
                      :x="laneX(layout.rows[index]?.lane ?? 0) - NODE_AVATAR_RADIUS"
                      :y="ROW_HEIGHT / 2 - NODE_AVATAR_RADIUS"
                      :width="NODE_AVATAR_RADIUS * 2"
                      :height="NODE_AVATAR_RADIUS * 2"
                      preserveAspectRatio="xMidYMid slice"
                      :clip-path="`url(#${graphId}-avatar-${row.commit.hash})`"
                      @error="avatarFailed(avatarUrl(row.commit))"
                    />
                    <template v-else>
                      <circle
                        :cx="laneX(layout.rows[index]?.lane ?? 0)"
                        :cy="ROW_HEIGHT / 2"
                        :r="NODE_AVATAR_RADIUS"
                        :fill="`hsl(${authorHue(row.commit.email)} 50% 42%)`"
                      />
                      <text
                        :x="laneX(layout.rows[index]?.lane ?? 0)"
                        :y="ROW_HEIGHT / 2"
                        text-anchor="middle"
                        dominant-baseline="central"
                        fill="white"
                        font-size="8.5"
                        font-weight="600"
                        class="select-none"
                      >{{ authorInitials(row.commit.author, row.commit.email) }}</text>
                    </template>
                    <title>{{ row.commit.author }}</title>
                  </g>
                  <circle
                    v-else
                    :cx="laneX(layout.rows[index]?.lane ?? 0)"
                    :cy="ROW_HEIGHT / 2"
                    r="4"
                    :class="view.avatarGraph ? undefined : 'fill-background'"
                    :fill="view.avatarGraph ? laneColor(layout.rows[index]?.lane ?? 0) : undefined"
                    :stroke="laneColor(layout.rows[index]?.lane ?? 0)"
                    stroke-width="2"
                  />
                </svg>
              </span>
              <span class="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <span
                  :class="cn('min-w-16 truncate text-sm', view.myCommits && myEmail !== null && row.commit.email.toLowerCase() === myEmail && 'font-semibold', view.mergeCommits && row.commit.parents.length > 1 && 'text-muted-foreground', row.commit.hash === WIP && 'text-muted-foreground italic')"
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
                    :class="cn('shrink-0 rounded-full border px-1.5 text-[11px] leading-4', REMOTE_REF_CLASS)"
                    :title="hiddenRefs(row.commit).map(label => label.name).join('\n')"
                  >+{{ hiddenRefs(row.commit).length }}</span>
                </span>
              </span>
              <span
                v-if="view.author || view.avatar"
                :class="cn('shrink-0 items-center gap-1.5 text-xs text-muted-foreground', view.author ? 'hidden sm:flex' : 'flex')"
                :style="{ width: `${view.author ? columnWidths.author : AVATAR_SIZE}px` }"
                :title="row.commit.author"
              >
                <GitAuthorAvatar
                  v-if="view.avatar && row.commit.hash !== WIP"
                  :name="row.commit.author"
                  :email="row.commit.email"
                  :url="avatarUrl(row.commit)"
                  :size="AVATAR_SIZE"
                />
                <span
                  v-if="view.author"
                  class="min-w-0 truncate"
                >{{ row.commit.author }}</span>
              </span>
              <span
                v-if="view.date"
                class="hidden shrink-0 truncate text-xs text-muted-foreground md:inline"
                :style="{ width: `${columnWidths.date}px` }"
              >{{ row.commit.hash === WIP ? '' : commitDate(row.commit) }}</span>
              <span
                v-if="view.hash"
                class="shrink-0 truncate font-mono text-xs text-primary"
                :style="{ width: `${columnWidths.hash}px` }"
              >{{ row.commit.hash === WIP ? '' : shortHash(row.commit.hash) }}</span>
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
        class="surface shrink-0 rounded-md border px-3 py-2"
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
        :file-menu="change => [{ label: showFileHistory ? 'Show the history of the file…' : 'Show the history of the file', icon: History, run: () => historyOf(change.path) }, { label: 'Copy the path', icon: Copy, run: () => void copyText(change.path) }]"
        :folder-menu="folder => [{ label: 'Show the history of the folder', icon: History, run: () => { searchPath = folder.replace(/\/$/, '') } }]"
      />
    </template>
    <div
      v-else-if="selected === WIP && placeCheckout"
      class="flex min-h-0 flex-1 flex-col"
      data-testid="git-tree-changes"
    >
      <GitChangedFiles
        :key="JSON.stringify([repository.id, placeCheckout.path])"
        :repository="repository.id"
        :checkout="placeCheckout"
        :busy="busy"
        fill
      />
    </div>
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

<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowDown, ArrowRightLeft, ArrowUp, ChevronDown, ChevronRight, Copy, Folder, FolderGit2, GitBranch, GitBranchPlus, GitMerge, GitPullRequestArrow, GitPullRequestCreate, Link, Lock, Pencil, Plus, Trash2, Unlink, Workflow } from '@lucide/vue'
import type { GitBranchInfo, GitCheckoutPayload, GitRepositoryPayload } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ContextMenu, { type ContextMenuEntry } from '@/components/ContextMenu.vue'
import ForgeNewPullRequestDialog from '@/components/forge/ForgeNewPullRequestDialog.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import GitActionLine from '@/components/git/GitActionLine.vue'
import GitCommitAuthor from '@/components/git/GitCommitAuthor.vue'
import GitConflictDialog from '@/components/git/GitConflictDialog.vue'
import GitRefusal from '@/components/git/GitRefusal.vue'
import GitBranchPicker from '@/components/git/GitBranchPicker.vue'
import GitFoldButtons from '@/components/git/GitFoldButtons.vue'
import GitRefVisibilityToggle from '@/components/git/GitRefVisibilityToggle.vue'
import GitTagDialog from '@/components/git/GitTagDialog.vue'
import GitTags from '@/components/git/GitTags.vue'
import PromptDialog from '@/components/PromptDialog.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { refVisibilityEntries, useGitRefVisibility } from '@/composables/useGitRefVisibility'
import { isBoolean, isStringList, isText, useKeptState } from '@/composables/useKeptState'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { useRangePick } from '@/composables/useRangePick'
import { useRouteQuery } from '@/composables/useRouteQuery'
import { useVirtualRows } from '@/composables/useVirtualRows'
import { type BranchNode, branchFolderKeys, branchTree, HEAD } from '@/lib/git'
import { formatRelativeDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import gitStore, { branchesKey } from '@/stores/git'
import wsStore from '@/stores/ws'

/** How far each level of the tree of branches is indented, in pixels. */
const INDENT = 14
/** The height of a row of the list, in pixels. */
const ROW_HEIGHT = 32

/** A row of the list of branches: a folder of names, or a branch. */
interface BranchRow {
  key: string
  depth: number
  label: string
  count: number
  branch: GitBranchInfo | null
}

/** The kinds of references the tab lists. */
type BranchTab = 'local' | 'remote' | 'tags'

/** The dialogs of the tab the address opens again, those acting on a branch named after what they do with it. */
type BranchDialog = 'switch' | 'merge' | 'rebase' | 'rename' | 'branch' | 'worktree' | 'track' | 'delete' | 'tag' | 'request' | 'conflicts'

/** The dialogs of the tab the address opens again. */
const BRANCH_DIALOGS: readonly string[] = ['switch', 'merge', 'rebase', 'rename', 'branch', 'worktree', 'track', 'delete', 'tag', 'request', 'conflicts'] satisfies BranchDialog[]

/** The dialogs of the tab that do not act on a branch of the list. */
const LIST_FREE_DIALOGS: readonly string[] = ['tag', 'request', 'conflicts'] satisfies BranchDialog[]

/**
 * A dialog the address asked for and what it acts on: a branch by name, or the branch on the forge of a pull request,
 * and a checkout by folder.
 */
interface AskedBranchDialog {
  kind: BranchDialog
  subject: string | null
  checkout: string | null
}

/**
 * Tells whether a value of the address names a kind of references the tab lists.
 * @param value The value.
 * @returns Whether it is one.
 */
function isBranchTab (value: unknown): value is BranchTab {
  return value === 'local' || value === 'remote' || value === 'tags'
}

/**
 * Tells whether a value of the address names a dialog of the tab.
 * @param value The value.
 * @returns Whether it is one.
 */
function isBranchDialog (value: unknown): value is BranchDialog {
  return typeof value === 'string' && BRANCH_DIALOGS.includes(value)
}

const props = defineProps<{
  repository: GitRepositoryPayload
}>()

const emit = defineEmits<{
  /** Asks to show a pull request of the repository, by its number. */
  openPullRequest: [number: number]
  /** Asks to show the pipelines of a branch, by its name on the forge. */
  openPipelines: [branch: string]
}>()

/**
 * Names a state of the screen of the tab, after the repository.
 * @param name The state.
 * @returns The name it is kept under.
 */
function stateName (name: string): string {
  return `git-branches:${props.repository.id}:${name}`
}

/** The integration listing the pull requests of the repository, null when it has none. */
const pulls = computed(() => props.repository.integrations.find(entry => entry.integration.type === 'pullRequests') ?? null)
/** What a pull request is called on the forge of the repository. */
const requestNoun = computed(() => (pulls.value?.integration.provider?.name === 'gitlab' ? 'merge request' : 'pull request'))
/** The branch on the forge a pull request is opened from, until its window closes. */
const requestSource = ref<string | null>(null)
const requestOpen = ref(false)

/**
 * Gives the branch on the forge a branch stands for: a branch of a remote without the name of the remote, the branch a
 * local branch follows, else the local branch of the same name.
 * @param branch The branch.
 * @returns The name of the branch on the forge.
 */
function forgeBranchOf (branch: GitBranchInfo): string {
  if (branch.remote !== null) {
    return branch.name.slice(branch.remote.length + 1)
  }
  return branch.upstream ? branch.upstream.slice(branch.upstream.indexOf('/') + 1) : branch.name
}

/**
 * Opens the window opening a pull request from a branch, its branch on the forge compared with the default branch.
 * @param branch The branch.
 */
function openRequest (branch: GitBranchInfo): void {
  requestSource.value = forgeBranchOf(branch)
  requestOpen.value = true
}

const tab = ref<BranchTab>('local')
const tagOpen = ref(false)
/** The branch of a remote the branch chosen is to follow, until its dialog closes. */
const trackValue = useKeptState(() => stateName('trackValue'), () => '', isText)
const trackOpen = ref(false)
const filter = ref('')
/** The keys of the folders of names closed, as kept. */
const closedKeys = useKeptState(() => stateName('closed'), (): string[] => [], isStringList)
const closed = computed({
  get: () => new Set(closedKeys.value),
  set: (keys: Set<string>) => {
    closedKeys.value = [...keys]
  }
})
const creating = useKeptState(() => stateName('creating'), () => false, isBoolean)
const newName = useKeptState(() => stateName('newName'), () => '', isText)
const newBase = useKeptState(() => stateName('newBase'), (): string => HEAD, isText)
/** The branch an action asks to confirm, kept until its dialog closes. */
const target = ref<GitBranchInfo | null>(null)
/** The branches asked to be deleted, kept until the confirmation closes. */
const deleting = ref<GitBranchInfo[]>([])
/** The names of the local branches chosen to be deleted together, as kept. */
const selectedNames = useKeptState(() => stateName('selected'), (): string[] => [], isStringList)
/** The local branches chosen to be deleted together, by name. */
const selected = computed({
  get: () => new Set(selectedNames.value),
  set: (names: Set<string>) => {
    selectedNames.value = [...names]
  }
})
const renameOpen = ref(false)
const renameValue = useKeptState(() => stateName('renameValue'), () => '', isText)
const deleteOpen = ref(false)
const switchOpen = ref(false)
/** The name asked for a branch, or a worktree, made from the branch chosen, and whether it is a worktree. */
const fromName = useKeptState(() => stateName('fromName'), () => '', isText)
const fromWorktree = ref(false)
const fromOpen = ref(false)
/** How the branch chosen is to be joined with the branch of the main folder, kept until the next one is asked. */
const joining = ref<'merge' | 'rebase'>('merge')
const joinOpen = ref(false)
const conflictsOpen = ref(false)

const main = computed(() => props.repository.checkouts.find(checkout => checkout.main) ?? null)
/** The checkout the branch chosen is merged into, or rebased onto, the main folder unless another was chosen. */
const joinTargetPath = ref<string | null>(null)
/** The checkout the branch chosen is merged into, or rebased onto, as read last. */
const joinTarget = computed(() => props.repository.checkouts.find(checkout => checkout.path === joinTargetPath.value) ?? null)
/** The checkouts a branch may be merged into or rebased onto: those on a branch, the main folder first. */
const joinable = computed(() => props.repository.checkouts.filter(checkout => checkout.branch !== '' && !checkout.error && !checkout.gone))
/** The actions of the tab a checkout runs or ran last: switching, merging, rebasing and their conflicts. */
const JOIN_ACTIONS: readonly string[] = ['switch', 'merge', 'rebase', 'conflictResolve', 'conflictContinue', 'conflictAbort', 'conflictSkip']
/** The checkouts whose last command is one of the tab, the main folder first. */
const actingCheckouts = computed(() => props.repository.checkouts.filter(checkout => checkout.action && JOIN_ACTIONS.includes(checkout.action.action)))
/** The checkouts whose refusals the tab shows: the main folder and the one a merge or a rebase was asked in. */
const refusalCheckouts = computed(() => [...new Set([main.value, joinTarget.value].filter(checkout => checkout !== null))])
/** The folder of the checkout whose conflicts are shown, null for the main folder. */
const conflictPath = ref<string | null>(null)
/** The dialog the address asked for, kept until the branches it may act on are read. */
const askedDialog = shallowRef<AskedBranchDialog | null>(null)
/** The checkout whose conflicts are shown, as read last, the main folder unless the conflicts of another were asked for. */
const conflictCheckout = computed(() => props.repository.checkouts.find(checkout => checkout.path === conflictPath.value) ?? main.value)
const list = computed(() => gitStore.branchLists.value[props.repository.id] ?? null)
/** The references the history hides or shows alone. */
const refVisibility = useGitRefVisibility(() => props.repository.id)
const branches = computed(() => (tab.value === 'local' ? list.value?.local : tab.value === 'remote' ? list.value?.remote : []) ?? [])
const remoteOptions = computed(() => (list.value?.remote ?? []).map(branch => ({ label: branch.name, value: branch.name })))
const byName = computed(() => new Map(branches.value.map(branch => [branch.name, branch])))
const rows = computed<BranchRow[]>(() => {
  const search = filter.value.trim().toLowerCase()
  if (search) {
    return branches.value.filter(branch => branch.name.toLowerCase().includes(search)).map(branch => ({ key: branch.name, depth: 0, label: branch.name, count: 1, branch }))
  }
  const flatten = (nodes: BranchNode[], depth: number): BranchRow[] => nodes.flatMap(node => [
    { key: node.key, depth, label: node.label, count: node.count, branch: node.branch === null ? null : byName.value.get(node.branch) ?? null },
    ...(node.branch === null && !closed.value.has(node.key) ? flatten(node.children, depth + 1) : [])
  ])
  return flatten(branchTree(branches.value.map(branch => branch.name)), 0)
})
const { list: shownRows, containerProps, wrapperProps } = useVirtualRows(rows, { itemHeight: ROW_HEIGHT })
/** The local branches that may be deleted: neither protected nor checked out. */
const deletable = computed(() => (list.value?.local ?? []).filter(branch => !branch.protected && !branch.checkout))
const gone = computed(() => deletable.value.filter(branch => branch.upstreamGone))
const merged = computed(() => deletable.value.filter(branch => branch.merged))
/** The local branches asked to be deleted. */
const deletingLocal = computed(() => deleting.value.filter(branch => branch.remote === null).map(branch => branch.name))
/** The commits only the local branches asked to be deleted hold, once all of them are gone, null while counted. */
const loss = computed(() => (deletingLocal.value.length ? gitStore.branchLost.value[branchesKey(props.repository.id, deletingLocal.value)] ?? null : null))
/** The commits only each branch asked to be deleted holds, in order, null while counted. */
const losses = computed(() => deleting.value.map(branch => {
  const index = loss.value?.branches.indexOf(branch.name) ?? -1
  return loss.value ? { lost: index >= 0 ? loss.value.lost?.[index] ?? null : null, error: loss.value.error } : null
}))
const lostTotal = computed(() => loss.value?.total ?? null)
const busy = computed(() => props.repository.branchAction?.status === 'running')

watch(deletable, branches => {
  const names = new Set(branches.map(branch => branch.name))
  if ([...selected.value].some(name => !names.has(name))) {
    selected.value = new Set([...selected.value].filter(name => names.has(name)))
  }
})
/** Whether the tab is shown: its branches are read again only then, and each time it is shown again. */
const shown = ref(false)
watch(() => [props.repository.branchAction?.status, props.repository.branchAction?.startedAt, main.value?.action?.status, props.repository.refs, ...props.repository.checkouts.map(checkout => `${checkout.path}:${checkout.head}:${checkout.branch}`)], (now, before) => {
  if (shown.value && now.join('\0') !== before.join('\0') && now[0] !== 'running' && now[2] !== 'running') {
    wsStore.gitBranchListRead(props.repository.id)
  }
})
watch(gitStore.reading, reading => !reading && shown.value && wsStore.gitBranchListRead(props.repository.id))
onActivated(() => {
  shown.value = true
  wsStore.gitBranchListRead(props.repository.id)
})
onDeactivated(() => {
  shown.value = false
})

/**
 * Names the checkout a branch is checked out in.
 * @param folder The folder of the checkout.
 * @returns `Main folder`, or the name of the folder of the worktree.
 */
function checkoutName (folder: string): string {
  return folder === main.value?.path ? 'Main folder' : folder.split('/').pop() ?? folder
}

/**
 * Opens a folder of names, or closes it.
 * @param key The key of the folder.
 */
function toggleFolder (key: string): void {
  const next = new Set(closed.value)
  if (!next.delete(key)) {
    next.add(key)
  }
  closed.value = next
}

/**
 * Runs a change of the branches from a checkout, the main working tree by default, its outcome shown above the list.
 * @param request The change, without the repository and the checkout.
 * @param checkout The checkout it runs in.
 */
function run (request: { action: 'branchCreate', name: string, base: string | null } | { action: 'branchRename', branch: string, name: string } | { action: 'branchDelete', branches: { branch: string, lost: number }[] } | { action: 'branchDeleteRemote', branch: string } | { action: 'switch' | 'merge' | 'rebase', branch: string } | { action: 'upstreamSet', branch: string, upstream: string | null } | { action: 'branchUpdate', branch: string }, checkout: GitCheckoutPayload | null = main.value): void {
  if (checkout) {
    wsStore.gitRun({ repository: props.repository.id, checkout: checkout.path, ...request })
  }
}

/**
 * Creates the branch of the form and closes it.
 */
function create (): void {
  run({ action: 'branchCreate', name: newName.value.trim(), base: newBase.value === HEAD ? null : newBase.value })
  creating.value = false
}

/** How the boxes of the local branches pick them, Shift picking those the list shows between two. */
const branchPick = useRangePick(
  () => rows.value.flatMap(row => (row.branch && row.branch.remote === null && !row.branch.protected && !row.branch.checkout ? [row.branch.name] : [])),
  name => name,
  (names, on) => {
    const next = new Set(selected.value)
    names.forEach(name => (on ? next.add(name) : next.delete(name)))
    selected.value = next
  }
)

/**
 * Tells whether the main folder can switch to a branch now.
 * @param branch The branch.
 * @returns True when it can.
 */
function canSwitch (branch: GitBranchInfo): boolean {
  return !!main.value && main.value.action?.status !== 'running' && !branch.checkout
}

/**
 * Tells whether a branch can be merged into the branch of a checkout, or that branch rebased onto it, now.
 * @param branch The branch.
 * @param checkout The checkout, the main folder by default.
 * @returns True when it can.
 */
function canJoin (branch: GitBranchInfo, checkout: GitCheckoutPayload | null = main.value): boolean {
  return !!checkout?.branch && checkout.action?.status !== 'running' && branch.name !== checkout.branch
}

/**
 * Names a checkout as the menus show it: the main folder, else the folder of the worktree.
 * @param checkout The checkout.
 * @returns Its name.
 */
function placeOf (checkout: GitCheckoutPayload): string {
  return checkout.main ? 'main folder' : checkout.path.split(/[\\/]/).filter(Boolean).pop() ?? checkout.path
}

/**
 * Tells whether a local branch can be brought to the branch of a remote it follows now: it is behind it, checked out
 * nowhere, and nothing changes the branches.
 * @param branch The branch.
 * @returns True when it can.
 */
function canUpdate (branch: GitBranchInfo): boolean {
  return branch.remote === null && !!branch.upstream && !branch.upstreamGone && (branch.behind ?? 0) > 0 && !branch.checkout && !busy.value
}

/**
 * Names the update of a local branch from the branch of a remote it follows, with why it cannot be done when it cannot.
 * @param branch The branch.
 * @returns The label.
 */
function updateLabel (branch: GitBranchInfo): string {
  const reason = branch.upstreamGone
    ? 'gone from the remote'
    : branch.checkout
      ? 'checked out: pull it in Checkouts'
      : !branch.behind ? 'up to date as last fetched' : null
  return `Update from ${branch.upstream ?? ''}${reason ? ` (${reason})` : ''}`
}

/**
 * Asks to confirm a change of a branch, or to name what it gives.
 * @param branch The branch.
 * @param kind The change.
 * @param checkout The checkout a merge or a rebase changes, the main folder by default.
 */
function ask (branch: GitBranchInfo, kind: 'switch' | 'merge' | 'rebase' | 'rename' | 'branch' | 'worktree', checkout: GitCheckoutPayload | null = main.value): void {
  target.value = branch
  if (kind === 'switch') {
    switchOpen.value = true
  } else if (kind === 'merge' || kind === 'rebase') {
    joining.value = kind
    joinTargetPath.value = checkout?.path ?? null
    joinOpen.value = true
  } else if (kind === 'rename') {
    renameValue.value = branch.name
    renameOpen.value = true
  } else {
    fromName.value = ''
    fromWorktree.value = kind === 'worktree'
    fromOpen.value = true
  }
}

/**
 * Gives the entries of the menu of a branch: the same changes as its buttons, a branch or a worktree from it, and a copy
 * of its name.
 * @param branch The branch.
 * @returns The entries.
 */
function menuOf (branch: GitBranchInfo): ContextMenuEntry[] {
  const onto = main.value?.branch ?? 'HEAD'
  const joins: ContextMenuEntry[] = joinable.value.length > 1
    ? [
        { label: 'Merge into', icon: GitMerge, disabled: !joinable.value.some(checkout => canJoin(branch, checkout)), entries: joinable.value.map(checkout => ({ label: `${checkout.branch} (${placeOf(checkout)})`, disabled: !canJoin(branch, checkout), run: () => ask(branch, 'merge', checkout) })) },
        { label: 'Rebase onto it', icon: GitPullRequestArrow, disabled: !joinable.value.some(checkout => canJoin(branch, checkout)), entries: joinable.value.map(checkout => ({ label: `${checkout.branch} (${placeOf(checkout)})`, disabled: !canJoin(branch, checkout), run: () => ask(branch, 'rebase', checkout) })) }
      ]
    : [
        { label: `Merge into ${onto}`, icon: GitMerge, disabled: !canJoin(branch), run: () => ask(branch, 'merge') },
        { label: `Rebase ${onto} onto it`, icon: GitPullRequestArrow, disabled: !canJoin(branch), run: () => ask(branch, 'rebase') }
      ]
  return [
    { label: 'Switch the main folder to it', icon: ArrowRightLeft, disabled: !canSwitch(branch), run: () => ask(branch, 'switch') },
    ...joins,
    ...(branch.remote === null && branch.upstream ? [{ label: updateLabel(branch), icon: ArrowDown, disabled: !canUpdate(branch), run: () => run({ action: 'branchUpdate', branch: branch.name }) }] : []),
    ...(pulls.value
      ? [
          { label: `Open a ${requestNoun.value}…`, icon: GitPullRequestCreate, run: () => openRequest(branch) },
          { label: 'Show its pipelines', icon: Workflow, run: () => emit('openPipelines', forgeBranchOf(branch)) }
        ]
      : []),
    'separator',
    { label: 'Create a branch from it…', icon: GitBranchPlus, disabled: busy.value, run: () => ask(branch, 'branch') },
    { label: 'Create a worktree from it…', icon: FolderGit2, disabled: !main.value || main.value.action?.status === 'running', run: () => ask(branch, 'worktree') },
    ...(branch.remote === null ? [{ label: 'Rename…', icon: Pencil, disabled: busy.value || branch.protected, run: () => ask(branch, 'rename') }] : []),
    ...(branch.remote === null
      ? [
          'separator' as const,
          { label: branch.upstream ? 'Follow another remote branch…' : 'Follow a remote branch…', icon: Link, disabled: busy.value || !remoteOptions.value.length, run: () => askTrack(branch) },
          ...(branch.upstream ? [{ label: `Stop following ${branch.upstream}`, icon: Unlink, disabled: busy.value, run: () => run({ action: 'upstreamSet', branch: branch.name, upstream: null }) }] : [])
        ]
      : []),
    'separator',
    ...refVisibilityEntries(refVisibility, branch.remote === null ? 'local' : 'remote', branch.name),
    { label: 'Copy the name', icon: Copy, run: () => void navigator.clipboard.writeText(branch.name) },
    ...(branch.protected
      ? []
      : ['separator' as const, { label: branch.remote === null ? 'Delete…' : `Delete on ${branch.remote}…`, icon: Trash2, destructive: true, disabled: busy.value || !!branch.checkout, run: () => askDelete([branch]) }])
  ]
}

/**
 * Gives the branch of a remote a local branch is offered to follow first: the one it follows, else the one of `origin`
 * of its name, else the first.
 * @param branch The local branch.
 * @returns The name of the branch of the remote, empty when there is none.
 */
function trackDefault (branch: GitBranchInfo): string {
  const names = remoteOptions.value.map(option => option.value)
  return [branch.upstream, `origin/${branch.name}`].find(name => name && names.includes(name)) ?? names[0] ?? ''
}

/**
 * Asks which branch of a remote a local branch is to follow, the one {@link trackDefault} gives chosen first.
 * @param branch The local branch.
 */
function askTrack (branch: GitBranchInfo): void {
  target.value = branch
  trackValue.value = trackDefault(branch)
  trackOpen.value = true
}

/**
 * Creates the branch named from the branch chosen, or a worktree on that new branch in `.worktrees/`, named after it.
 */
function createFrom (): void {
  const name = fromName.value.trim()
  if (!target.value || !name) {
    return
  }
  if (fromWorktree.value && main.value) {
    wsStore.gitRun({ repository: props.repository.id, checkout: main.value.path, action: 'worktreeAdd', name: name.replaceAll('/', '-'), branch: name, base: target.value.name })
    return
  }
  run({ action: 'branchCreate', name, base: target.value.name })
}

/**
 * Asks to confirm deleting branches, a branch of a remote alone, counting first the commits only they hold together.
 * @param branches The branches.
 */
function askDelete (branches: GitBranchInfo[]): void {
  deleting.value = branches
  if (deletingLocal.value.length) {
    gitStore.forgetBranchLost(props.repository.id, deletingLocal.value)
    wsStore.gitBranchLostRead(props.repository.id, deletingLocal.value)
  }
  deleteOpen.value = true
}

/**
 * Deletes the branches confirmed, once the commits only each holds are counted.
 */
function confirmDelete (): void {
  const [first] = deleting.value
  if (!first) {
    return
  }
  if (first.remote !== null) {
    run({ action: 'branchDeleteRemote', branch: first.name })
    return
  }
  if (lostTotal.value === null) {
    return
  }
  run({ action: 'branchDelete', branches: deleting.value.map((branch, index) => ({ branch: branch.name, lost: losses.value[index]?.lost ?? 0 })) })
  const names = new Set(deleting.value.map(branch => branch.name))
  selected.value = new Set([...selected.value].filter(name => !names.has(name)))
}

/**
 * Opens again a dialog the address asked for, on the branch and the checkout it names, left closed when they are gone
 * or the change it asks can no longer be done.
 * @param dialog The dialog.
 */
function reopen (dialog: AskedBranchDialog): void {
  const branch = branches.value.find(entry => entry.name === dialog.subject) ?? null
  const checkout = props.repository.checkouts.find(entry => entry.path === dialog.checkout) ?? null
  if (dialog.kind === 'tag') {
    tagOpen.value = !!main.value?.lastCommit
  } else if (dialog.kind === 'request') {
    if (pulls.value && dialog.subject) {
      requestSource.value = dialog.subject
      requestOpen.value = true
    }
  } else if (dialog.kind === 'conflicts') {
    conflictPath.value = checkout?.path ?? null
    conflictsOpen.value = true
  } else if (dialog.kind === 'delete') {
    const asked = dialog.subject === null ? deletable.value.filter(entry => selected.value.has(entry.name)) : [branch].filter((entry): entry is GitBranchInfo => entry !== null && !entry.protected && !entry.checkout)
    if (asked.length) {
      askDelete(asked)
    }
  } else if (!branch) {
    return
  } else if (dialog.kind === 'switch') {
    if (canSwitch(branch)) {
      ask(branch, 'switch')
    }
  } else if (dialog.kind === 'merge' || dialog.kind === 'rebase') {
    const place = checkout && joinable.value.includes(checkout) ? checkout : main.value
    if (canJoin(branch, place)) {
      ask(branch, dialog.kind, place)
    }
  } else if (dialog.kind === 'track') {
    target.value = branch
    if (!remoteOptions.value.some(option => option.value === trackValue.value)) {
      trackValue.value = trackDefault(branch)
    }
    trackOpen.value = true
  } else if (dialog.kind === 'rename') {
    if (!branch.protected) {
      target.value = branch
      renameOpen.value = true
    }
  } else {
    target.value = branch
    fromWorktree.value = dialog.kind === 'worktree'
    fromOpen.value = true
  }
}

const route = useRoute()
/** Whether the address is the one of this tab of the repository, which then keeps what the tab shows. */
const here = computed(() => route.params.repository === props.repository.id && route.params.tab === 'branches')
/** The parameters of the address keeping what the tab shows. */
const query = {
  branchTab: useRouteQuery('branchTab'),
  branchFilter: useRouteQuery('branchFilter'),
  branchDialog: useRouteQuery('branchDialog'),
  branchSubject: useRouteQuery('branchSubject'),
  branchCheckout: useRouteQuery('branchCheckout')
}
/** The dialog open and what it acts on. */
const shownDialog = computed<AskedBranchDialog | null>(() => {
  const subject = target.value?.name ?? null
  if (switchOpen.value) {
    return { kind: 'switch', subject, checkout: null }
  }
  if (joinOpen.value) {
    return { kind: joining.value, subject, checkout: joinTargetPath.value }
  }
  if (renameOpen.value) {
    return { kind: 'rename', subject, checkout: null }
  }
  if (fromOpen.value) {
    return { kind: fromWorktree.value ? 'worktree' : 'branch', subject, checkout: null }
  }
  if (trackOpen.value) {
    return { kind: 'track', subject, checkout: null }
  }
  if (deleteOpen.value) {
    return { kind: 'delete', subject: deleting.value.length === 1 ? deleting.value[0].name : null, checkout: null }
  }
  if (tagOpen.value) {
    return { kind: 'tag', subject: null, checkout: null }
  }
  if (requestOpen.value) {
    return { kind: 'request', subject: requestSource.value, checkout: null }
  }
  return conflictsOpen.value ? { kind: 'conflicts', subject: null, checkout: conflictPath.value } : null
})
/** What the tab shows as the parameters of the address keep it, the dialog they asked for and not opened yet included. */
const address = computed<Record<keyof typeof query, string | null>>(() => {
  const dialog = askedDialog.value ?? shownDialog.value
  return {
    branchTab: tab.value === 'local' ? null : tab.value,
    branchFilter: filter.value || null,
    branchDialog: dialog?.kind ?? null,
    branchSubject: dialog?.subject ?? null,
    branchCheckout: dialog?.checkout ?? null
  }
})

/**
 * Shows what the parameters of the address ask for: the kind of references and the filter at once, the dialog once
 * the branches are read.
 */
function readAddress (): void {
  const shownTab = query.branchTab.value
  tab.value = isBranchTab(shownTab) ? shownTab : 'local'
  filter.value = query.branchFilter.value ?? ''
  const kind = query.branchDialog.value
  askedDialog.value = isBranchDialog(kind) ? { kind, subject: query.branchSubject.value, checkout: query.branchCheckout.value } : null
}

watch([here, address, () => Object.values(query).map(entry => entry.value)], ([isHere], [wasHere]) => {
  if (!isHere) {
    return
  }
  if (!wasHere && Object.values(query).some(entry => entry.value !== null)) {
    readAddress()
  }
  const values = address.value
  for (const name of Object.keys(query) as (keyof typeof query)[]) {
    if (query[name].value !== values[name]) {
      query[name].value = values[name]
    }
  }
}, { immediate: true })
watch([askedDialog, list], ([dialog, value]) => {
  if (!dialog || (!value && !LIST_FREE_DIALOGS.includes(dialog.kind))) {
    return
  }
  askedDialog.value = null
  reopen(dialog)
}, { immediate: true })
useKeptScroll(() => containerProps.ref.value, () => stateName(`${tab.value}-scroll`))
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-2 p-4">
    <GitActionLine
      v-if="repository.branchAction"
      :action="repository.branchAction"
      @stop="wsStore.gitAction(repository.id, 'branches', true)"
      @dismiss="wsStore.gitAction(repository.id, 'branches', false)"
    />
    <GitActionLine
      v-for="checkout in actingCheckouts"
      :key="checkout.path"
      :action="checkout.action!"
      @stop="wsStore.gitAction(repository.id, checkout.path, true)"
      @dismiss="wsStore.gitAction(repository.id, checkout.path, false)"
      @resolve="conflictPath = checkout.path; conflictsOpen = true"
    />
    <GitConflictDialog
      v-if="conflictCheckout"
      v-model:open="conflictsOpen"
      :repository="repository"
      :checkout="conflictCheckout"
    />
    <GitRefusal
      v-for="checkout in refusalCheckouts"
      :key="checkout.path"
      :repository="repository.id"
      :checkout="checkout.path"
    />
    <div class="flex flex-wrap items-center gap-2">
      <div
        class="surface flex h-8 items-center gap-0.5 rounded-md border p-0.5"
        role="tablist"
        aria-label="Kind of branches"
      >
        <button
          v-for="entry in [{ value: 'local', label: 'Local', count: list?.local.length }, { value: 'remote', label: 'Remote', count: list?.remote.length }, { value: 'tags', label: 'Tags', count: list?.tags.length }] as const"
          :key="entry.value"
          type="button"
          role="tab"
          :aria-selected="tab === entry.value"
          :class="cn('flex h-full items-center gap-1.5 rounded px-2.5 text-sm text-muted-foreground hover:text-foreground', tab === entry.value && 'bg-accent text-foreground')"
          @click="tab = entry.value"
        >
          {{ entry.label }}
          <span
            v-if="entry.count !== undefined"
            class="text-xs tabular-nums text-muted-foreground"
          >{{ entry.count }}</span>
        </button>
      </div>
      <Input
        v-model="filter"
        class="h-8 min-w-40 flex-1 text-sm"
        :placeholder="tab === 'tags' ? 'Search tags' : 'Search branches'"
        :aria-label="tab === 'tags' ? 'Search tags' : 'Search branches'"
      />
      <div
        v-if="!filter.trim() && tab !== 'tags'"
        class="surface flex h-8 items-center rounded-md border p-0.5"
      >
        <GitFoldButtons
          @expand="closed = new Set()"
          @collapse="closed = new Set(branchFolderKeys(branchTree(branches.map(branch => branch.name))))"
        />
      </div>
      <Button
        v-if="tab === 'tags'"
        size="sm"
        variant="outline"
        class="h-8 gap-1"
        :disabled="busy || !main?.lastCommit"
        :title="main?.lastCommit ? `Tag the commit the main folder is on, ${main.lastCommit.hash.slice(0, 7)}` : 'The main folder has no commit'"
        @click="tagOpen = true"
      >
        <Plus class="size-3.5" />
        New tag
      </Button>
      <Button
        v-else
        size="sm"
        variant="outline"
        class="h-8 gap-1"
        :disabled="busy || !main"
        @click="creating = !creating; newName = ''; newBase = HEAD"
      >
        <Plus class="size-3.5" />
        New branch
      </Button>
    </div>
    <div
      v-if="tab === 'local' && list && !list.error"
      class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
    >
      <span>Select</span>
      <Button
        size="sm"
        variant="outline"
        class="h-6 px-2 text-xs"
        :disabled="!gone.length"
        title="Select the branches whose remote branch is gone"
        @click="selected = new Set(gone.map(branch => branch.name))"
      >
        Remote gone · {{ gone.length }}
      </Button>
      <Button
        size="sm"
        variant="outline"
        class="h-6 px-2 text-xs"
        :disabled="!merged.length"
        :title="`Select the branches ${list.base ?? 'the default branch'} holds`"
        @click="selected = new Set(merged.map(branch => branch.name))"
      >
        Merged · {{ merged.length }}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        class="h-6 px-2 text-xs"
        :disabled="!selected.size"
        @click="selected = new Set()"
      >
        None
      </Button>
      <span class="flex-1" />
      <Button
        size="sm"
        variant="destructive"
        class="h-7 gap-1 px-2.5 text-xs"
        :disabled="busy || !selected.size"
        @click="askDelete(deletable.filter(branch => selected.has(branch.name)))"
      >
        <Trash2 class="size-3.5" />
        Delete {{ selected.size }} {{ selected.size === 1 ? 'branch' : 'branches' }}
      </Button>
    </div>
    <form
      v-if="creating && main && tab !== 'tags'"
      class="flex flex-wrap items-end gap-3 rounded-lg border border-dashed p-3"
      @submit.prevent="create"
    >
      <label class="flex min-w-40 flex-1 flex-col gap-1 text-xs text-muted-foreground">
        Name
        <Input
          v-model="newName"
          class="h-8 text-sm"
          placeholder="feat/x"
        />
      </label>
      <label class="flex min-w-40 flex-1 flex-col gap-1 text-xs text-muted-foreground">
        From
        <GitBranchPicker
          :repository="repository.id"
          :selected="newBase"
          :head="main.branch"
          :state-key="`git-branches:${repository.id}:new-base`"
          @choose="value => newBase = value"
        >
          <button
            type="button"
            class="surface flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-input px-3 text-left text-sm text-foreground hover:bg-accent/50"
            aria-label="Starting point"
          >
            <span class="min-w-0 flex-1 truncate">{{ newBase === HEAD ? `HEAD (${main.branch || 'detached'})` : newBase }}</span>
            <ChevronDown class="size-4 shrink-0 text-muted-foreground" />
          </button>
        </GitBranchPicker>
      </label>
      <div class="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          @click="creating = false"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          :disabled="busy || !newName.trim()"
        >
          Create
        </Button>
      </div>
    </form>
    <LoadingRows
      v-if="!list"
      label="Reading the branches"
      :rows="10"
      icon
    />
    <p
      v-else-if="list.error"
      class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
    >
      {{ list.error }}
    </p>
    <GitTags
      v-else-if="tab === 'tags'"
      :repository="repository"
      :filter="filter"
    />
    <p
      v-else-if="!rows.length"
      class="p-2 text-sm text-muted-foreground"
    >
      {{ filter.trim() ? 'No branch matches.' : `No ${tab} branch.` }}
    </p>
    <div
      v-else
      :key="tab"
      v-bind="containerProps"
      class="surface min-h-0 flex-1 rounded-md border p-1"
      role="list"
      :aria-label="tab === 'local' ? 'Local branches' : 'Remote branches'"
    >
      <div v-bind="wrapperProps">
        <div
          v-for="{ data: row } in shownRows"
          :key="row.key"
          class="h-8"
        >
          <button
            v-if="row.branch === null"
            type="button"
            class="flex h-8 w-full items-center gap-1.5 rounded pr-2 text-left text-sm text-muted-foreground hover:bg-accent/50"
            :style="{ paddingLeft: `${row.depth * INDENT + 6}px` }"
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
            <span class="shrink-0 text-xs tabular-nums">{{ row.count }}</span>
          </button>
          <ContextMenu
            v-else
            :entries="menuOf(row.branch)"
          >
            <div
              class="group flex h-8 items-center gap-2 rounded pr-1 text-sm hover:bg-accent/50"
              :style="{ paddingLeft: `${row.depth * INDENT + 6 + (filter.trim() ? 0 : 20)}px` }"
              role="listitem"
              :data-branch="row.branch.name"
            >
              <Checkbox
                v-if="row.branch.remote === null"
                :model-value="selected.has(row.branch.name)"
                :disabled="row.branch.protected || !!row.branch.checkout"
                :aria-label="`Select ${row.branch.name}`"
                :title="row.branch.protected ? 'Protected branch' : row.branch.checkout ? 'Checked out' : undefined"
                @mousedown="branchPick.press"
                @update:model-value="value => branchPick.pick(row.branch!.name, value === true)"
              />
              <GitBranch class="size-3.5 shrink-0 text-muted-foreground" />
              <span
                :class="cn('min-w-20 shrink truncate font-mono', row.branch.checkout === main?.path && 'font-semibold')"
                :title="row.branch.name"
              >{{ row.label }}</span>
              <span
                v-if="row.branch.checkout"
                class="flex shrink-0 items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-1.5 text-[11px] text-primary"
                :title="row.branch.checkout"
              >
                <FolderGit2 class="size-3" />
                {{ checkoutName(row.branch.checkout) }}
              </span>
              <span
                v-if="row.branch.protected"
                class="flex shrink-0 items-center gap-1 rounded-full border px-1.5 text-[11px] text-muted-foreground"
                title="Never deleted from the page"
              >
                <Lock class="size-3" />
                protected
              </span>
              <span
                v-if="row.branch.merged"
                class="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-1.5 text-[11px] text-emerald-700 dark:text-emerald-300"
                :title="`${list.base} holds every commit of it`"
              >merged</span>
              <template v-if="row.branch.remote === null">
                <span
                  v-if="row.branch.upstreamGone"
                  class="shrink-0 text-[11px] text-amber-600"
                  :title="`${row.branch.upstream} is gone from its remote`"
                >remote gone</span>
                <span
                  v-else-if="!row.branch.upstream"
                  class="shrink-0 text-[11px] text-muted-foreground"
                >no remote</span>
                <template v-else>
                  <span
                    v-if="row.branch.ahead"
                    class="flex shrink-0 items-center text-xs text-emerald-600"
                    :title="`${row.branch.ahead} commits ${row.branch.upstream} has not`"
                  ><ArrowUp class="size-3" />{{ row.branch.ahead }}</span>
                  <span
                    v-if="row.branch.behind"
                    class="flex shrink-0 items-center text-xs text-amber-600"
                    :title="`${row.branch.behind} commits of ${row.branch.upstream} it has not`"
                  ><ArrowDown class="size-3" />{{ row.branch.behind }}</span>
                </template>
              </template>
              <span
                class="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                :title="row.branch.lastCommit.subject"
              >{{ row.branch.lastCommit.subject }}</span>
              <GitCommitAuthor
                class="hidden shrink-0 text-xs text-muted-foreground md:inline"
                :repository="repository.id"
                :commit="row.branch.lastCommit"
              />
              <span class="w-24 shrink-0 truncate text-right text-xs text-muted-foreground">{{ formatRelativeDate(new Date(row.branch.lastCommit.date).toISOString()) }}</span>
              <GitRefVisibilityToggle
                :state="refVisibility"
                :kind="row.branch.remote === null ? 'local' : 'remote'"
                :name="row.branch.name"
              />
              <div class="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                <Button
                  v-if="pulls"
                  size="icon"
                  variant="ghost"
                  class="size-6"
                  :title="`Show the pipelines of ${row.branch.name}`"
                  @click="emit('openPipelines', forgeBranchOf(row.branch))"
                >
                  <Workflow class="size-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  class="size-6"
                  :title="`Switch the main folder to ${row.branch.name}`"
                  :disabled="!canSwitch(row.branch)"
                  @click="ask(row.branch, 'switch')"
                >
                  <ArrowRightLeft class="size-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  class="size-6"
                  :title="main?.branch ? `Merge ${row.branch.name} into ${main.branch}` : 'The main folder is on no branch'"
                  :disabled="!canJoin(row.branch)"
                  @click="ask(row.branch, 'merge')"
                >
                  <GitMerge class="size-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  class="size-6"
                  :title="main?.branch ? `Rebase ${main.branch} onto ${row.branch.name}` : 'The main folder is on no branch'"
                  :disabled="!canJoin(row.branch)"
                  @click="ask(row.branch, 'rebase')"
                >
                  <GitPullRequestArrow class="size-3.5" />
                </Button>
                <Button
                  v-if="row.branch.remote === null"
                  size="icon"
                  variant="ghost"
                  class="size-6"
                  :title="row.branch.protected ? 'A protected branch is never renamed from the page' : `Rename ${row.branch.name}`"
                  :disabled="busy || row.branch.protected"
                  @click="ask(row.branch, 'rename')"
                >
                  <Pencil class="size-3.5" />
                </Button>
                <Button
                  v-if="!row.branch.protected"
                  size="icon"
                  variant="ghost"
                  class="size-6 text-destructive"
                  :title="row.branch.remote === null ? `Delete ${row.branch.name}` : `Delete ${row.branch.name} on ${row.branch.remote}`"
                  :disabled="busy || !!row.branch.checkout"
                  @click="askDelete([row.branch])"
                >
                  <Trash2 class="size-3.5" />
                </Button>
              </div>
            </div>
          </ContextMenu>
        </div>
      </div>
    </div>
    <ConfirmDialog
      v-model:open="joinOpen"
      :title="joining === 'merge' ? 'Merge a branch' : 'Rebase a branch'"
      :confirm-label="joining === 'merge' ? 'Merge' : 'Rebase'"
      @confirm="target && run({ action: joining, branch: target.name }, joinTarget)"
    >
      <p v-if="joining === 'merge'">
        Merge <span class="font-mono">{{ target?.name }}</span> into <span class="font-mono">{{ joinTarget?.branch }}</span> in the {{ joinTarget ? placeOf(joinTarget) : 'main folder' }},
        by fast-forward when it can, else with a merge commit. A conflict opens the conflict tool.
      </p>
      <p v-else>
        Replay the commits of <span class="font-mono">{{ joinTarget?.branch }}</span> on top of <span class="font-mono">{{ target?.name }}</span>
        in the {{ joinTarget ? placeOf(joinTarget) : 'main folder' }}, which rewrites them: once pushed, pushing again needs a force push. A conflict opens the conflict tool.
      </p>
    </ConfirmDialog>
    <GitTagDialog
      v-if="main?.lastCommit"
      v-model:open="tagOpen"
      :repository="repository.id"
      :checkout="main.path"
      :commit="main.lastCommit.hash"
      :subject="main.lastCommit.subject"
    />
    <ConfirmDialog
      v-model:open="trackOpen"
      title="Follow a remote branch"
      confirm-label="Follow"
      :disabled="!trackValue"
      @confirm="target && trackValue && run({ action: 'upstreamSet', branch: target.name, upstream: trackValue })"
    >
      <p>
        <span class="font-mono">{{ target?.name }}</span> pulls from and pushes to the branch chosen, and shows how far ahead or behind it is.
      </p>
      <Select
        v-model="trackValue"
        :options="remoteOptions"
        class="mt-3 h-8 w-full text-foreground"
        aria-label="Remote branch to follow"
      />
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="switchOpen"
      title="Switch branch"
      confirm-label="Switch"
      @confirm="target && run({ action: 'switch', branch: target.name })"
    >
      <p>Switch the main folder to <span class="font-mono">{{ target?.name }}</span>? Git refuses when a change would be lost.</p>
    </ConfirmDialog>
    <PromptDialog
      v-model:open="renameOpen"
      v-model="renameValue"
      title="Rename the branch"
      confirm-label="Rename"
      @confirm="target && renameValue.trim() !== target.name && run({ action: 'branchRename', branch: target.name, name: renameValue.trim() })"
    >
      <p>New name of <span class="font-mono">{{ target?.name }}</span>. The branch it follows on its remote keeps its name.</p>
    </PromptDialog>
    <PromptDialog
      v-model:open="fromOpen"
      v-model="fromName"
      :title="fromWorktree ? 'New worktree' : 'New branch'"
      confirm-label="Create"
      @confirm="createFrom"
    >
      <p v-if="fromWorktree">
        A worktree in <span class="font-mono">.worktrees/{{ fromName.trim().replaceAll('/', '-') || '…' }}</span>, on a new branch of this name
        from <span class="font-mono">{{ target?.name }}</span>, following nothing.
      </p>
      <p v-else>
        A new branch from <span class="font-mono">{{ target?.name }}</span>, following nothing.
      </p>
    </PromptDialog>
    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="deleting[0]?.remote ? 'Delete a branch on its remote' : deleting.length === 1 ? 'Delete a branch' : `Delete ${deleting.length} branches`"
      :confirm-label="deleting[0]?.remote ? 'Delete on the remote' : lostTotal ? `Delete anyway, ${lostTotal} ${lostTotal === 1 ? 'commit' : 'commits'} lost` : 'Delete'"
      :disabled="!deleting[0]?.remote && lostTotal === null"
      @confirm="confirmDelete"
    >
      <p v-if="deleting[0]?.remote">
        <span class="font-mono">{{ deleting[0].name }}</span> is deleted on <span class="font-mono">{{ deleting[0].remote }}</span>, for everyone working with it.
        {{ deleting[0].merged ? `${list?.base} holds all its commits.` : `${list?.base ?? 'No default branch'} does not hold all its commits.` }}
      </p>
      <template v-else>
        <p>
          {{ lostTotal === null ? 'Counting the commits only each branch holds…' : lostTotal === 0 ? 'Every commit of these branches is on another branch or tag: nothing is lost.' : 'Commits no other branch or tag holds are lost with their branch, git keeping them only in its reflog for a while.' }}
        </p>
        <ul class="mt-2 max-h-56 space-y-0.5 overflow-y-auto font-mono text-xs">
          <li
            v-for="(branch, index) in deleting"
            :key="branch.name"
            class="flex gap-2"
          >
            <span class="min-w-0 flex-1 truncate">{{ branch.name }}</span>
            <span
              v-if="losses[index]?.error"
              class="shrink-0 text-destructive"
            >{{ losses[index]?.error }}</span>
            <span
              v-else-if="losses[index]?.lost"
              class="shrink-0 text-destructive"
            >{{ losses[index]?.lost }} lost</span>
          </li>
        </ul>
      </template>
    </ConfirmDialog>
    <ForgeNewPullRequestDialog
      v-if="pulls"
      v-model:open="requestOpen"
      :pulls-key="pulls.key"
      :provider="pulls.integration.provider?.name ?? null"
      :base-url="pulls.integration.url"
      :initial-source="requestSource"
      @open="pullRequest => emit('openPullRequest', pullRequest.number)"
    />
  </div>
</template>

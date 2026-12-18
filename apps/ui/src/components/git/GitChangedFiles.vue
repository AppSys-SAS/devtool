<script setup lang="ts">
import { computed, inject, ref, useTemplateRef, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { useRouter } from 'vue-router'
import { DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from 'reka-ui'
import { Archive, ChevronDown, ChevronRight, Code, Copy, EyeOff, FileMinus, Folder, FolderOpen, History, Minus, Plus, ScanText, Search, SquareTerminal, Undo2, Upload, UserPlus, X } from '@lucide/vue'
import type { GitChange, GitCheckoutPayload, GitDiffTarget, GitIgnoreFile, GitIgnoreKind, GitLineChange, GitLinesAction, GitOpenTarget } from '@appsys-sas/devtool-shared'
import { isConflict, isNewFile, isStaged, isUnstaged } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ContextMenu, { type ContextMenuEntry } from '@/components/ContextMenu.vue'
import GitBlameDialog from '@/components/git/GitBlameDialog.vue'
import GitDiffView from '@/components/git/GitDiffView.vue'
import GitExpandable from '@/components/git/GitExpandable.vue'
import GitFilesViewToggle from '@/components/git/GitFilesViewToggle.vue'
import GitFoldButtons from '@/components/git/GitFoldButtons.vue'
import { Button } from '@/components/ui/button'
import { CheckMark, Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { useArrowKeys } from '@/composables/useArrowKeys'
import { useRangePick } from '@/composables/useRangePick'
import { useDiffPrefetch } from '@/composables/useDiffPrefetch'
import { draftKey, useGitDrafts } from '@/composables/useGitDrafts'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { isBoolean, isStringList, isText, isTextOrNull, useKeptState } from '@/composables/useKeptState'
import { useVirtualRows } from '@/composables/useVirtualRows'
import { changeLetter, fileFolderKeys, type FileRow, fileRows, FILES_TREE_KEY, statusClass } from '@/lib/git'
import { openCheckoutTerminal } from '@/lib/checkout-terminal'
import { FILE_HISTORY } from '@/lib/file-history'
import { cn } from '@/lib/utils'
import gitStore, { checkoutKey, diffKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const ROW_HEIGHT = 28
/** The height of the bar above the list, in pixels. */
const HEADER_HEIGHT = 32
/** The height of the row filtering the files, in pixels. */
const FILTER_HEIGHT = 33
const MIN_BOX_HEIGHT = 256
const MAX_BOX_HEIGHT = 448
/** How far each level of the tree of files is indented, in pixels. */
const INDENT = 12

/** A row of the list of changes: the header of a group, or a folder or a change in it. */
type ChangeRow = { kind: 'header', staged: boolean, count: number } | { kind: 'entry', staged: boolean, row: FileRow<GitChange> }

const props = defineProps<{
  /** The identifier of the repository. */
  repository: string
  checkout: GitCheckoutPayload
  /** Whether a git command runs in the checkout, no commit then started. */
  busy: boolean
  /** Whether the files and their diff take the height left by the place shown in, the commit staying in view below. */
  fill?: boolean
}>()

/** A file chosen in the list, and whether its change in the index is the one meant. */
interface ChosenFile {
  path: string
  staged: boolean
}

/** A person a commit is written with. */
interface CoAuthor {
  name: string
  email: string
}

/**
 * Names a state of the screen of the changes of the checkout, kept for the session of the browser tab.
 * @param name The state.
 * @returns The name it is kept under.
 */
function stateName (name: string): string {
  return `git-changes:${JSON.stringify([props.repository, props.checkout.path])}:${name}`
}

/**
 * Tells whether a value read back is a file chosen, or null for none.
 * @param value The value.
 * @returns Whether it is one.
 */
function isChosenFile (value: unknown): value is ChosenFile | null {
  return value === null || (typeof value === 'object' && typeof (value as Partial<ChosenFile>).path === 'string' && typeof (value as Partial<ChosenFile>).staged === 'boolean')
}

/**
 * Tells whether a value read back is a list of co-authors.
 * @param value The value.
 * @returns Whether it is one.
 */
function isCoAuthorList (value: unknown): value is CoAuthor[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'object' && entry !== null && typeof (entry as Partial<CoAuthor>).name === 'string' && typeof (entry as Partial<CoAuthor>).email === 'string')
}

const router = useRouter()
/** Opens the history of a file, null outside the Git page. */
const showFileHistory = inject(FILE_HISTORY, null)
/** The file whose diff is shown, null for none. */
const selected = useKeptState(() => stateName('selected'), (): ChosenFile | null => null, isChosenFile)
const diffView = useTemplateRef<{ discardEdits: () => void, revertLines: (changes: GitLineChange[], from: string) => boolean, flushEdits: () => void }>('diffView')
const { drafts, saving, keep, drop, saveDrafts, draftedFiles, isWritten, settle } = useGitDrafts()
/** The files whose changes are being thrown away, whose edits not written yet go once they are. */
const discarded = ref(new Set<string>())

/**
 * Names the edits not written yet of a file of the checkout.
 * @param file The path of the file.
 * @returns The key of its draft.
 */
function draftOf (file: string): string {
  return draftKey(props.repository, props.checkout.path, file)
}

/** The name of the edits of the file shown, null when its version in the index is shown. */
const shownDraft = computed(() => (selected.value && !selected.value.staged ? draftOf(selected.value.path) : null))
/** The message of the next commit, kept for the session of the browser tab until the commit is made. */
const message = useKeptState(() => stateName('message'), () => '', isText)
/** Whether the next commit replaces the last one, its message given again. */
const amend = useKeptState(() => stateName('amend'), () => false, isBoolean)
/** Whether commits carry the line of the person signing them off, kept in this browser as VS Code keeps it. */
const signOff = useLocalStorage('devtool-git-commit-signoff', false)
/** Whether a commit of every change, nothing being staged, leaves the untracked files out, kept in this browser. */
const commitAllTracked = useLocalStorage('devtool-git-commit-all-tracked', false)
/** Whether the next commit skips the hooks of the repository. */
const noVerify = useKeptState(() => stateName('noVerify'), () => false, isBoolean)
/** Whether the next commit is pushed once made. */
const pushAfter = ref(false)
/** The people the next commit is written with, each written as a `Co-authored-by` line of its message. */
const coAuthors = useKeptState(() => stateName('coAuthors'), (): CoAuthor[] => [], isCoAuthorList)
/** What the list of the authors to add as co-authors is narrowed to, by name or email. */
const coAuthorSearch = ref('')
/** Whether the list of the authors to add as co-authors is open. */
const coAuthorMenuOpen = ref(false)
const coAuthorSearchField = useTemplateRef<HTMLInputElement>('coAuthorSearchField')
watch(coAuthorMenuOpen, shown => {
  if (shown) {
    coAuthorSearch.value = ''
    setTimeout(() => coAuthorSearchField.value?.focus(), 0)
  }
})

/**
 * Keeps the keys typed in the search of the co-authors in it, the menu taking only those moving or closing it.
 * @param event The key pressed.
 */
function keepSearchKeys (event: KeyboardEvent): void {
  if (!['Escape', 'ArrowDown', 'ArrowUp', 'Tab'].includes(event.key)) {
    event.stopPropagation()
  }
}
/** The last commit when the commit asked last started, to tell it was made even when the push after it failed. */
const committedFrom = useKeptState(() => stateName('committedFrom'), () => null, isTextOrNull)
/** Whether the window confirming a commit asked with Enter is open. */
const commitConfirmOpen = ref(false)
/** While a commit of the form is awaited, when the action of the checkout before it started, 0 for none. */
const committedAfter = useKeptState(() => stateName('committedAfter'), (): number | null => null, (value): value is number | null => value === null || typeof value === 'number')
/** Whether a change of lines was sent, the diff then read again once the checkout is. */
const linesPending = ref(false)
/**
 * The lines asked to be thrown away, with their file, the fingerprint of its diff and the file as edited when they were
 * chosen in its edits, kept until their confirmation closes.
 */
const discardingLines = ref<{ path: string, changes: GitLineChange[], seen: string, edited: string | null } | null>(null)
const discardLinesOpen = ref(false)
/** Whether the last commit is on the branch the checkout follows already, amending it then needing a forced push. */
const lastPushed = computed(() => props.checkout.upstream !== null && props.checkout.ahead === 0)
/** The changes asked to be thrown away, kept until the confirmation closes. */
const discarding = ref<GitChange[]>([])
const discardOpen = ref(false)
/** The file whose edits not written yet are asked to be thrown away, kept until the confirmation closes. */
const droppingDraft = ref<string | null>(null)
const dropDraftOpen = ref(false)
/** The files whose edits not written yet a commit asked for would leave out, kept until the confirmation closes. */
const unsavedForCommit = ref<string[]>([])
const unsavedCommitOpen = ref(false)
/** Whether the edits are being written before the commit asked for. */
const savingForCommit = ref(false)

const expanded = useKeptState(() => stateName('expanded'), () => false, isBoolean)
const sideHidden = useKeptState(() => stateName('sideHidden'), () => false, isBoolean)
const tree = useLocalStorage(FILES_TREE_KEY, false)
/** The keys of the folders closed, each preceded by its group, `staged:` or `unstaged:`. */
const closedKeys = useKeptState(() => stateName('closed'), (): string[] => [], isStringList)
/** The folders closed, as {@link closedKeys} keeps them. */
const closed = computed({
  get: () => new Set(closedKeys.value),
  set: keys => {
    closedKeys.value = [...keys]
  }
})

const staged = computed(() => props.checkout.changes.filter(isStaged))
const unstaged = computed(() => props.checkout.changes.filter(isUnstaged))
/**
 * How many files a commit of every change takes when nothing is staged: those of the working tree, the untracked ones
 * left out when asked.
 */
const allChanges = computed(() => unstaged.value.filter(change => !isConflict(change) && !(commitAllTracked.value && change.status === '??')).length)
/**
 * Whether the next commit takes every change: nothing staged, no amend, no merge, rebase or pick going on and no file in
 * conflict.
 */
const commitAll = computed(() => !amend.value && !staged.value.length && !props.checkout.operation && allChanges.value > 0 && !props.checkout.changes.some(isConflict))
/** Whether a commit can be made now: a message, and something to commit or a commit to amend. */
const canCommit = computed(() => !props.busy && !savingForCommit.value && !!message.value.trim() && (amend.value ? !!props.checkout.lastCommit : staged.value.length > 0 || commitAll.value))
/** What the button committing says: an amend, the files staged, or every change when nothing is staged. */
const commitLabel = computed(() => {
  if (amend.value) {
    return 'Amend the last commit'
  }
  const count = commitAll.value ? allChanges.value : staged.value.length
  return `${commitAll.value ? (commitAllTracked.value ? 'Commit all tracked' : 'Commit all') : 'Commit'} · ${count} ${count === 1 ? 'file' : 'files'}`
})
/** Whether the authors of the repository were read. */
const authorsRead = computed(() => props.repository in gitStore.authors.value)

/**
 * Reads the authors of the repository as the menu of the commit opens, when they were not read yet.
 * @param shown Whether the menu opens.
 */
function readAuthors (shown: boolean): void {
  if (shown && !authorsRead.value) {
    wsStore.gitAuthorsRead(props.repository)
  }
}

/**
 * The authors of the repository who may be added as co-authors, one per email: not the person committing, nor one
 * added already.
 */
const coAuthorChoices = computed(() => {
  const read = gitStore.authors.value[props.repository]
  const taken = new Set([read?.me?.toLowerCase(), ...coAuthors.value.map(author => author.email.toLowerCase())])
  const text = coAuthorSearch.value.trim().toLowerCase()
  const byEmail = new Map<string, { author: { name: string, email: string }, names: string }>()
  for (const author of read?.authors ?? []) {
    const email = author.email.toLowerCase()
    const known = byEmail.get(email)
    if (known) {
      known.names += ` ${author.name}`
    } else if (!taken.has(email)) {
      byEmail.set(email, { author, names: author.name })
    }
  }
  return [...byEmail.entries()].filter(([email, entry]) => !text || `${entry.names} ${email}`.toLowerCase().includes(text)).map(([, entry]) => entry.author)
})
const discardable = computed(() => unstaged.value.filter(change => !isConflict(change)))
/**
 * The files of the checkout with edits not written yet but no change of their working tree, such as a file staged
 * whole, each as a change of nothing listed with the changes of the working tree, so that the edits stay in reach.
 */
const draftedOnly = computed<GitChange[]>(() => {
  const listed = new Set(unstaged.value.map(change => change.path))
  return draftedFiles(props.repository, props.checkout.path).filter(file => !listed.has(file)).map(file => ({ status: '  ', path: file, from: null, folder: false }))
})
/** The words the paths of the files listed hold, empty for every file. */
const fileFilter = useKeptState(() => stateName('filter'), () => '', isText)

/**
 * Keeps the changes of the files whose path holds the words of the filter, whatever their case.
 * @param changes The changes.
 * @returns The changes listed.
 */
function listed (changes: GitChange[]): GitChange[] {
  const words = fileFilter.value.trim().toLowerCase()
  return words ? changes.filter(change => change.path.toLowerCase().includes(words)) : changes
}

/** The changes listed in the index and in the working tree, those the actions on every file of a group act on. */
const shownStaged = computed(() => listed(staged.value))
const shownUnstaged = computed(() => listed(unstaged.value))
const shownDiscardable = computed(() => listed(discardable.value))
const rows = computed<ChangeRow[]>(() => [true, false].flatMap(inIndex => {
  const changes = inIndex ? shownStaged.value : [...shownUnstaged.value, ...listed(draftedOnly.value)]
  const group = groupOf(inIndex)
  const closedHere = new Set([...closed.value].filter(key => key.startsWith(group)).map(key => key.slice(group.length)))
  return [
    { kind: 'header' as const, staged: inIndex, count: changes.length },
    ...fileRows(changes, change => change.path, tree.value, closedHere).map(row => ({ kind: 'entry' as const, staged: inIndex, row }))
  ]
}))
const { list, containerProps, wrapperProps } = useVirtualRows(rows, { itemHeight: ROW_HEIGHT })
useKeptScroll(() => containerProps.ref.value, () => stateName('files'))
const moveWithArrows = useArrowKeys(rows, {
  container: containerProps.ref,
  rowHeight: ROW_HEIGHT,
  chosen: row => row.kind === 'entry' && row.row.item !== null && selected.value?.path === row.row.item.path && selected.value.staged === row.staged,
  choosable: row => row.kind === 'entry' && row.row.item !== null,
  choose: row => {
    if (row.kind === 'entry' && row.row.item) {
      choose({ path: row.row.item.path, staged: row.staged })
    }
  }
})
/** The height of the files and their diff: the rows of the list, within bounds leaving the diff room and the page in view. */
/** How many rows the list holds without a filter, the height of the box staying as it is while the person filters. */
const unfilteredRows = ref(0)
watch(rows, value => {
  if (!fileFilter.value.trim()) {
    unfilteredRows.value = value.length
  }
}, { immediate: true })
const boxHeight = computed(() => {
  const listedRows = fileFilter.value.trim() ? unfilteredRows.value : rows.value.length
  const filterHeight = props.checkout.changes.length > 1 ? FILTER_HEIGHT : 0
  return Math.min(Math.max(listedRows * ROW_HEIGHT + HEADER_HEIGHT + filterHeight + 10, MIN_BOX_HEIGHT), MAX_BOX_HEIGHT)
})

const target = computed<GitDiffTarget | null>(() => (selected.value ? { repository: props.repository, checkout: props.checkout.path, path: selected.value.path, staged: selected.value.staged } : null))
const diff = computed(() => (target.value ? gitStore.diffs.value[diffKey(target.value)] ?? null : null))
useDiffPrefetch(() => rows.value.flatMap(row => (row.kind === 'entry' && row.row.item ? [{ repository: props.repository, checkout: props.checkout.path, path: row.row.item.path, staged: row.staged }] : [])), () => target.value)

watch([() => props.checkout.changes, drafts], ([changes]) => {
  diffView.value?.flushEdits()
  const listed = new Set(changes.filter(isUnstaged).map(change => change.path))
  for (const key of Object.keys(drafts.value)) {
    const [repository, checkout, file] = JSON.parse(key) as string[]
    if (repository === props.repository && checkout === props.checkout.path && !listed.has(file) && (isWritten(key) || discarded.value.has(file))) {
      if (shownDraft.value === key) {
        diffView.value?.discardEdits()
        selected.value = null
      }
      drop(key)
    }
  }
  discarded.value = new Set([...discarded.value].filter(file => listed.has(file)))
})
watch(() => props.checkout.changes, changes => {
  const current = selected.value
  if (current && !changes.some(change => change.path === current.path && (current.staged ? isStaged(change) : isUnstaged(change)))) {
    if (shownDraft.value && drafts.value[shownDraft.value]) {
      return
    }
    selected.value = null
  }
  if (target.value && wsStore.ready.value) {
    wsStore.gitDiffRead(target.value)
  }
}, { immediate: true })
watch([target, wsStore.ready], ([value, ready]) => {
  if (value && ready) {
    wsStore.gitDiffRead(value)
  }
})
watch(diff, value => {
  if (shownDraft.value && value?.content?.kind === 'text' && value.written) {
    settle(shownDraft.value, value.content.after, value.written)
  }
})
watch(() => props.checkout.action, action => {
  if (committedAfter.value === null || action?.action !== 'commit' || action.startedAt === committedAfter.value || action.status === 'running') {
    return
  }
  committedAfter.value = null
  if (action.status === 'succeeded' || (props.checkout.lastCommit?.hash ?? null) !== committedFrom.value) {
    message.value = props.checkout.commitTemplate ?? ''
    amend.value = false
    noVerify.value = false
    coAuthors.value = []
  }
})
watch(() => gitStore.results.value[checkoutKey(props.repository, props.checkout.path)], refusal => {
  if (refusal) {
    committedAfter.value = null
    discarded.value = new Set()
  }
})

/**
 * Gives the prefix of the keys of the folders closed in a group.
 * @param inIndex Whether it is the group of the changes in the index.
 * @returns The prefix.
 */
function groupOf (inIndex: boolean): string {
  return inIndex ? 'staged:' : 'unstaged:'
}

/**
 * Opens a folder of a group, or closes it.
 * @param inIndex Whether it is in the group of the changes in the index.
 * @param key The key of the folder.
 */
function toggleFolder (inIndex: boolean, key: string): void {
  const next = new Set(closed.value)
  const entry = `${groupOf(inIndex)}${key}`
  if (!next.delete(entry)) {
    next.add(entry)
  }
  closed.value = next
}

/**
 * Gives the entries of the menu of a file or a folder of a group.
 * @param inIndex Whether it is in the group of the changes in the index.
 * @param changes The changes of the file, or those under the folder.
 * @param path The path of the file or of the folder.
 * @param folder Whether it is a folder.
 * @returns The entries.
 */
function menuOf (inIndex: boolean, changes: GitChange[], path: string, folder: boolean): ContextMenuEntry[] {
  if (!inIndex && !folder && isDraftedOnly(path)) {
    return [
      { label: 'Throw away the edits', icon: Undo2, destructive: true, run: () => askDropDraft(path) },
      'separator',
      { label: 'Copy the path', icon: Copy, run: () => void navigator.clipboard.writeText(path) }
    ]
  }
  const thrown = changes.filter(change => !isConflict(change))
  const untracked = thrown.length > 0 && thrown.every(change => change.status === '??')
  const removed = thrown.length > 0 && thrown.every(isNewFile)
  const name = path.replace(/\/+$/, '').split('/').pop() ?? ''
  const extension = !folder && name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.') + 1) : ''
  const ignore = (kind: GitIgnoreKind): void => wsStore.gitRun({ repository: props.repository, checkout: props.checkout.path, action: 'ignore', path, kind })
  const ignores: ContextMenuEntry[] = inIndex || !changes.some(change => change.status === '??')
    ? []
    : folder
      ? [{ label: 'Ignore the folder', icon: EyeOff, disabled: props.busy, run: () => ignore('folder') }]
      : untracked
        ? [
            { label: 'Ignore the file', icon: EyeOff, disabled: props.busy, run: () => ignore('file') },
            ...(extension ? [{ label: `Ignore every .${extension} file`, icon: EyeOff, disabled: props.busy, run: () => ignore('extension') }] : [])
          ]
        : []
  if (ignores.length) {
    ignores.push({ label: 'Ignore with a pattern…', icon: EyeOff, disabled: props.busy, run: () => askIgnore(path, folder, false) })
  }
  const tracked = !untracked && thrown.some(change => change.status !== '??')
  const untracking: ContextMenuEntry[] = tracked
    ? [
        { label: folder ? 'Stop tracking the folder' : 'Stop tracking the file', icon: FileMinus, disabled: props.busy, run: () => untrack(path) },
        { label: 'Stop tracking and ignore…', icon: EyeOff, disabled: props.busy, run: () => askIgnore(path, folder, true) }
      ]
    : []
  const paths = [...new Set(changes.map(change => change.path))]
  return [
    inIndex
      ? { label: folder ? 'Unstage the folder' : 'Unstage', icon: Minus, run: () => stage(changes, false) }
      : { label: folder ? 'Stage the folder' : 'Stage', icon: Plus, run: () => stage(changes, true) },
    { label: folder ? 'Stash the folder' : 'Stash the file', icon: Archive, disabled: !paths.length || stashRefusal(paths) !== null, run: () => stashFiles(paths) },
    ...(inIndex
      ? []
      : [{ label: folder ? 'Discard the changes of the folder' : removed ? 'Remove the file' : 'Discard the changes', icon: Undo2, destructive: true, disabled: !thrown.length, run: () => askDiscard(thrown) }]),
    ...(ignores.length || untracking.length ? ['separator' as const, ...ignores, ...untracking] : []),
    'separator',
    ...(untracked
      ? []
      : folder || !showFileHistory
        ? [{ label: folder ? 'Show the history of the folder' : 'Show the history of the file', icon: History, run: () => void router.push({ name: 'git', params: { repository: props.repository, tab: 'tree' }, query: { path: path.replace(/\/+$/, '') } }) }]
        : [{ label: 'Show the history of the file…', icon: History, run: () => showFileHistory({ repository: props.repository, path, start: { checkout: props.checkout.path }, checkout: props.checkout.path }) }]),
    ...(untracked || folder || changes.some(change => change.status[1] === 'D' || change.status === 'D ')
      ? []
      : [{ label: 'Blame the file', icon: ScanText, run: () => showBlame(path) }]),
    'separator',
    ...(changes.some(change => change.status[1] === 'D' || change.status === 'D ')
      ? []
      : [
          { label: `Reveal in ${FILE_MANAGER}`, icon: FolderOpen, run: () => openIn(path, 'reveal') },
          { label: 'Open in VS Code', icon: Code, run: () => openIn(path, 'editor') }
        ]),
    { label: 'Open a terminal in the checkout', icon: SquareTerminal, run: () => openCheckoutTerminal(props.repository, props.checkout) },
    { label: 'Copy the path', icon: Copy, run: () => void navigator.clipboard.writeText(path) },
    { label: 'Copy the full path', icon: Copy, run: () => void navigator.clipboard.writeText(fullPath(path)) }
  ]
}

/**
 * Closes every folder of both groups.
 */
function collapseAll (): void {
  closed.value = new Set([true, false].flatMap(inIndex => fileFolderKeys(inIndex ? staged.value : unstaged.value, change => change.path).map(key => `${groupOf(inIndex)}${key}`)))
}

/**
 * Lists the changes of a group under a folder, among those the filter keeps.
 * @param inIndex Whether it is the group of the changes in the index.
 * @param key The key of the folder, ending with `/`.
 * @returns The changes.
 */
function changesUnder (inIndex: boolean, key: string): GitChange[] {
  return (inIndex ? shownStaged.value : shownUnstaged.value).filter(change => change.path.startsWith(key))
}

/**
 * Shows the diff of a file.
 * @param file The file.
 * @param file.path Its path.
 * @param file.staged Whether its change in the index is shown.
 */
function choose (file: { path: string, staged: boolean }): void {
  selected.value = file
}

/**
 * Puts changes in the index, or takes them out of it, the refusal of the last change forgotten.
 * @param changes The changes.
 * @param stage Whether they go in the index.
 */
function stage (changes: GitChange[], stage: boolean): void {
  if (changes.length) {
    gitStore.forgetResult(props.repository, props.checkout.path)
    wsStore.gitStage(props.repository, props.checkout.path, changes.map(change => change.path), stage)
  }
}

/** The changes chosen for an action, each as the prefix of its group then its path. */
const pickedKeys = useKeptState(() => stateName('picked'), (): string[] => [], isStringList)
/** The changes chosen for an action, as {@link pickedKeys} keeps them. */
const picked = computed({
  get: () => new Set(pickedKeys.value),
  set: keys => {
    pickedKeys.value = [...keys]
  }
})
/** The changes chosen in the index, among those the list shows. */
const chosenStaged = computed(() => shownStaged.value.filter(change => picked.value.has(`${groupOf(true)}${change.path}`)))
/** The changes chosen in the working tree, among those the list shows. */
const chosenUnstaged = computed(() => shownUnstaged.value.filter(change => picked.value.has(`${groupOf(false)}${change.path}`)))
/** The changes chosen in the working tree that may be thrown away. */
const chosenDiscardable = computed(() => chosenUnstaged.value.filter(change => !isConflict(change)))
/** The paths of the files chosen, each once. */
const chosenPaths = computed(() => [...new Set([...chosenStaged.value, ...chosenUnstaged.value].map(change => change.path))])

watch(() => props.checkout.changes, () => {
  const current = new Set([...staged.value.map(change => `${groupOf(true)}${change.path}`), ...unstaged.value.map(change => `${groupOf(false)}${change.path}`)])
  if ([...picked.value].some(key => !current.has(key))) {
    picked.value = new Set([...picked.value].filter(key => current.has(key)))
  }
}, { immediate: true })

/**
 * Tells whether changes of a group are chosen: all of them, some of them, or none.
 * @param inIndex Whether they are in the group of the changes in the index.
 * @param changes The changes.
 * @returns True for all, `indeterminate` for some, false for none.
 */
function choiceOf (inIndex: boolean, changes: GitChange[]): boolean | 'indeterminate' {
  const count = changes.filter(change => picked.value.has(`${groupOf(inIndex)}${change.path}`)).length
  return count === 0 ? false : count === changes.length ? true : 'indeterminate'
}

/**
 * Chooses changes of a group for an action, or leaves them out.
 * @param inIndex Whether they are in the group of the changes in the index.
 * @param changes The changes.
 * @param on Whether they are chosen.
 */
function setChosen (inIndex: boolean, changes: GitChange[], on: boolean): void {
  const next = new Set(picked.value)
  for (const change of changes) {
    const key = `${groupOf(inIndex)}${change.path}`
    if (on) {
      next.add(key)
    } else {
      next.delete(key)
    }
  }
  picked.value = next
}

/** How the boxes of the files pick them, Shift picking those the list shows between two. */
const filePick = useRangePick(
  () => rows.value.flatMap(row => (row.kind === 'entry' && row.row.item && (row.staged || !isDraftedOnly(row.row.item.path)) ? [{ staged: row.staged, change: row.row.item }] : [])),
  file => `${groupOf(file.staged)}${file.change.path}`,
  (files, on) => {
    setChosen(true, files.filter(file => file.staged).map(file => file.change), on)
    setChosen(false, files.filter(file => !file.staged).map(file => file.change), on)
  }
)

/**
 * Tells why files cannot be stashed now: a command running in the checkout, or edits of one of them not saved.
 * @param paths The paths of the files.
 * @returns Why, null when they can be.
 */
function stashRefusal (paths: string[]): string | null {
  if (props.busy) {
    return 'A git command runs in the checkout'
  }
  const unsaved = paths.find(path => drafts.value[draftOf(path)])
  return unsaved ? `Save or throw away the edits of ${unsaved} first` : null
}

/** The file whose blame is shown, null for none. */
const blamed = ref<string | null>(null)
/** Whether the window showing the blame of a file is open. */
const blameOpen = ref(false)

/** What the file manager of this computer is called, the devtool running on it. */
const FILE_MANAGER = /Mac/i.test(navigator.userAgent) ? 'Finder' : 'the file manager'

/**
 * Opens a file or a folder of the checkout in the file manager or VS Code.
 * @param path The path, from the root of the checkout.
 * @param target Where it is opened.
 */
function openIn (path: string, target: GitOpenTarget): void {
  gitStore.forgetResult(props.repository, props.checkout.path)
  wsStore.gitOpen(props.repository, props.checkout.path, path.replace(/\/+$/, ''), target)
}

/**
 * Opens the window showing which commit last changed each line of a file.
 * @param path The path of the file.
 */
function showBlame (path: string): void {
  blamed.value = path
  blameOpen.value = true
}

/**
 * Gives the path of a file or a folder of the checkout from the root of the disk, with the separator of the checkout.
 * @param path The path, from the root of the checkout.
 * @returns The whole path.
 */
function fullPath (path: string): string {
  const root = props.checkout.path.replace(/[\\/]+$/, '')
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  return `${root}${separator}${path.replace(/\/+$/, '').split('/').join(separator)}`
}

/** The path the window ignoring through a pattern leaves out, whether it is a folder and whether it stops being tracked. */
const ignoring = ref<{ path: string, folder: boolean, untrack: boolean } | null>(null)
/** Whether the window ignoring through a pattern is open. */
const ignoreOpen = ref(false)
/** The pattern the window ignoring writes. */
const ignorePattern = ref('')
/** The ignore file the window ignoring writes to, kept in this browser. */
const ignoreInto = useLocalStorage<GitIgnoreFile>('devtool-git-ignore-into', 'gitignore')
/** Where a pattern can be written. */
const IGNORE_FILES: { label: string, value: GitIgnoreFile }[] = [
  { label: '.gitignore (shared through commits)', value: 'gitignore' },
  { label: '.git/info/exclude (this computer only)', value: 'exclude' }
]

/**
 * Opens the window leaving out a path through a pattern given, the path itself from the root offered first.
 * @param path The path of the file or of the folder.
 * @param folder Whether it is a folder.
 * @param untrack Whether the path stops being tracked too.
 */
function askIgnore (path: string, folder: boolean, untrack: boolean): void {
  const bare = path.replace(/\/+$/, '')
  ignoring.value = { path: folder ? `${bare}/` : bare, folder, untrack }
  ignorePattern.value = `/${bare}${folder ? '/' : ''}`
  ignoreOpen.value = true
}

/**
 * Writes the pattern given to the ignore file chosen, the path taken out of the index first when asked.
 */
function ignoreThroughPattern (): void {
  const target = ignoring.value
  ignoreOpen.value = false
  if (!target || !ignorePattern.value.trim()) {
    return
  }
  gitStore.forgetResult(props.repository, props.checkout.path)
  wsStore.gitRun({ repository: props.repository, checkout: props.checkout.path, action: 'ignore', path: target.path, kind: 'pattern', pattern: ignorePattern.value, into: ignoreInto.value === 'exclude' ? 'exclude' : 'gitignore', ...(target.untrack ? { untrack: true } : {}) })
}

/**
 * Takes a file, or the files of a folder, out of the index, kept on disk: committing it then removes it from the
 * repository.
 * @param path The path of the file or of the folder.
 */
function untrack (path: string): void {
  gitStore.forgetResult(props.repository, props.checkout.path)
  wsStore.gitRun({ repository: props.repository, checkout: props.checkout.path, action: 'untrack', path })
}

/** The files the window naming a stash puts aside, null when it is closed. */
const stashing = ref<string[] | null>(null)
/** The message of the stash being named, git's own when empty. */
const stashMessage = ref('')
/** Whether the staged changes of the files stashed stay in the index and on disk. */
const stashKeepIndex = ref(false)
/** The first untracked file among those stashed, which git cannot stash while keeping the index. */
const stashUntracked = computed(() => stashing.value?.find(path => props.checkout.changes.some(change => change.path === path && change.status === '??')) ?? null)
/** Whether the window naming a stash is open, the files it puts aside kept until it is confirmed or opened again. */
const stashOpen = ref(false)
/** How many files the window naming a stash was opened for, kept while it closes. */
const stashCount = ref(0)

/**
 * Asks the message of a stash of files, as VS Code does, before putting them aside.
 * @param paths The paths of the files.
 */
function stashFiles (paths: string[]): void {
  if (!paths.length || stashRefusal(paths)) {
    return
  }
  stashMessage.value = ''
  stashKeepIndex.value = false
  stashing.value = paths
  stashCount.value = paths.length
  stashOpen.value = true
}

/**
 * Puts the whole changes of the files asked aside in a stash with the message given, their staged changes kept when
 * asked, the other changes of the checkout kept as they are; asked once per opening of the window.
 */
function stash (): void {
  const paths = stashing.value
  const keepIndex = stashKeepIndex.value && !stashUntracked.value
  stashing.value = null
  stashOpen.value = false
  if (!paths || stashRefusal(paths)) {
    return
  }
  wsStore.gitRun({ repository: props.repository, checkout: props.checkout.path, action: 'stashPush', message: stashMessage.value.trim(), untracked: false, ...(keepIndex ? { keepIndex } : {}), paths })
}

/**
 * Asks to confirm throwing away changes.
 * @param changes The changes.
 */
function askDiscard (changes: GitChange[]): void {
  discarding.value = changes
  discardOpen.value = true
}

/**
 * Tells whether a file is listed only for its edits not written yet, its working tree holding no change.
 * @param file The path of the file.
 * @returns True when it is.
 */
function isDraftedOnly (file: string): boolean {
  return draftedOnly.value.some(change => change.path === file)
}

/**
 * Asks to confirm throwing away the edits not written yet of a file.
 * @param file The path of the file.
 */
function askDropDraft (file: string): void {
  droppingDraft.value = file
  dropDraftOpen.value = true
}

/**
 * Throws away the edits confirmed, the file shown then let go when they were its own.
 */
function dropDraft (): void {
  const file = droppingDraft.value
  if (file === null) {
    return
  }
  const key = draftOf(file)
  if (shownDraft.value === key) {
    diffView.value?.discardEdits()
    selected.value = null
  }
  drop(key)
}

/**
 * Throws away the changes confirmed, the edits of those files not written yet thrown away once the files are.
 */
function discard (): void {
  if (discarding.value.length) {
    discarded.value = new Set(discarding.value.map(change => change.path))
    gitStore.forgetResult(props.repository, props.checkout.path)
    wsStore.gitDiscard(props.repository, props.checkout.path, discarding.value.map(change => change.path))
  }
}

/**
 * Tells whether a change is staged or thrown away as a whole only: a file not tracked, renamed, or in conflict.
 * @param file The file shown, and whether its change in the index is shown.
 * @param file.path The path of the file.
 * @param file.staged Whether its change in the index is shown.
 * @returns True when its lines cannot be changed one by one.
 */
function isWhole (file: { path: string, staged: boolean }): boolean {
  const change = props.checkout.changes.find(entry => entry.path === file.path)
  return !change || change.status === '??' || change.folder || change.from !== null || isConflict(change) || (!file.staged && isDraftedOnly(file.path))
}

/**
 * Tells whether the diff of a file shows the file on disk as its version after, a text that can be edited and saved:
 * a change of the working tree, or a file listed for its edits only, not a folder, not in conflict and not deleted.
 * @param file The file, as chosen.
 * @param file.path Its path.
 * @param file.staged Whether its change in the index is shown.
 * @returns True when it can be edited.
 */
function isEditable (file: { path: string, staged: boolean }): boolean {
  const change = [...unstaged.value, ...draftedOnly.value].find(entry => entry.path === file.path)
  return !file.staged && change !== undefined && !change.folder && !isConflict(change) && change.status[1] !== 'D'
}

/**
 * Writes the file shown with its edits, only while the file on disk is still the one they started from, the diff read
 * again once the checkout is read again; the edits are let go once the diff shows them written.
 */
function saveFile (): void {
  if (!selected.value || !shownDraft.value || !drafts.value[shownDraft.value]) {
    return
  }
  void saveDrafts(props.repository, props.checkout.path, [selected.value.path])
  linesPending.value = true
}

/**
 * Keeps the edits of a file not written yet, or lets them go once there are none.
 * @param key The name of the edits.
 * @param text The text edited, null for none.
 * @param written The fingerprint of the file the edits start from.
 */
function edit (key: string, text: string | null, written: string | null): void {
  if (text === null) {
    drop(key)
  } else if (written) {
    keep(key, text, written)
  }
}

/**
 * Stages, unstages or throws away changes of the diff shown, once confirmed for throwing away, the diff read again
 * once the checkout is read again; in a file with edits, as VS Code does, the changes are staged from the file as
 * edited, and thrown away from its edits, which are then written.
 * @param action What is done with the changes.
 * @param changes The changes.
 * @param edited The file as edited when they were chosen, null when it has no edits.
 */
function changeLines (action: GitLinesAction, changes: GitLineChange[], edited: string | null): void {
  const seen = diff.value?.seen
  if (!selected.value || !seen || !changes.length) {
    return
  }
  if (action === 'discard') {
    discardingLines.value = { path: selected.value.path, changes, seen, edited }
    discardLinesOpen.value = true
    return
  }
  sendLines(action, { path: selected.value.path, changes, seen, edited })
}

/**
 * Throws away the lines confirmed: in the edits of the file when they were chosen in them, else on disk.
 * @param chosen The file, its changes, the fingerprint of its diff and the file as edited.
 * @param chosen.path The path of the file.
 * @param chosen.changes The changes.
 * @param chosen.seen The fingerprint of the diff.
 * @param chosen.edited The file as edited when they were chosen, null when it had no edits.
 */
function discardLines (chosen: { path: string, changes: GitLineChange[], seen: string, edited: string | null }): void {
  if (chosen.edited === null) {
    sendLines('discard', { ...chosen, edited: null })
  } else if (selected.value?.path !== chosen.path || !diffView.value?.revertLines(chosen.changes, chosen.edited)) {
    gitStore.loadResult({ repository: props.repository, checkout: props.checkout.path, error: `${chosen.path} was edited since the lines were chosen: choose them again` })
  }
}

/**
 * Sends changes of a diff to make or undo, with the fingerprint of the diff they were chosen in.
 * @param action What is done with the changes.
 * @param chosen The file, its changes, the fingerprint of its diff, and the file as edited to stage from.
 * @param chosen.path The path of the file.
 * @param chosen.changes The changes.
 * @param chosen.seen The fingerprint of the diff.
 * @param chosen.edited The file as edited the changes to stage were chosen against, null for the file on disk.
 */
function sendLines (action: GitLinesAction, chosen: { path: string, changes: GitLineChange[], seen: string, edited: string | null }): void {
  wsStore.gitStageLines(props.repository, props.checkout.path, chosen.path, action, chosen.changes, chosen.seen, chosen.edited)
  linesPending.value = true
}

/**
 * Counts the lines changes remove and add.
 * @param changes The changes.
 * @returns How many.
 */
function countLines (changes: readonly GitLineChange[]): number {
  return changes.reduce((count, change) => count
    + (change.originalEndLineNumber ? change.originalEndLineNumber - change.originalStartLineNumber + 1 : 0)
    + (change.modifiedEndLineNumber ? change.modifiedEndLineNumber - change.modifiedStartLineNumber + 1 : 0), 0)
}

watch(() => props.checkout, () => {
  if (linesPending.value && target.value) {
    linesPending.value = false
    wsStore.gitDiffRead(target.value)
  }
})

/**
 * Commits what the index holds, every change when it holds nothing, or replaces the last commit with it and the
 * message given, with its co-authors and options, pushed after when asked; its outcome shown on the checkout, the form
 * emptied once it succeeds.
 * @param include The files whose content on disk goes in the index with the commit.
 */
function commit (include: string[] = []): void {
  committedAfter.value = props.checkout.action?.startedAt ?? 0
  committedFrom.value = props.checkout.lastCommit?.hash ?? null
  gitStore.forgetResult(props.repository, props.checkout.path)
  const trailers = coAuthors.value.map(author => `Co-authored-by: ${author.name} <${author.email}>`).join('\n')
  wsStore.gitRun({
    repository: props.repository,
    checkout: props.checkout.path,
    action: 'commit',
    message: trailers ? `${message.value.trimEnd()}\n\n${trailers}` : message.value,
    amend: amend.value,
    head: props.checkout.lastCommit?.hash,
    signOff: signOff.value,
    noVerify: noVerify.value,
    ...(commitAll.value ? { all: commitAllTracked.value ? 'tracked' as const : 'everything' as const } : {}),
    push: pushAfter.value,
    ...(include.length ? { include } : {})
  })
  pushAfter.value = false
}

/**
 * Commits, as VS Code does, once asked whether to write first the edits not written yet the commit would leave out:
 * those of the files in the index, or of every file when the index holds nothing.
 * @param push Whether the commit is pushed once made.
 */
function askCommit (push = false): void {
  pushAfter.value = push
  diffView.value?.flushEdits()
  const inIndex = new Set(staged.value.map(change => change.path))
  const files = draftedFiles(props.repository, props.checkout.path)
  const left = inIndex.size ? files.filter(file => inIndex.has(file)) : files
  if (!left.length) {
    commit()
    return
  }
  unsavedForCommit.value = left
  unsavedCommitOpen.value = true
}

/**
 * Writes the edits a commit would leave out, then commits them with the index, the files of the index put in it again
 * as written; nothing is committed when one of them is not written.
 */
async function saveAndCommit (): Promise<void> {
  const files = unsavedForCommit.value
  savingForCommit.value = true
  try {
    if (await saveDrafts(props.repository, props.checkout.path, files)) {
      const inIndex = new Set(staged.value.map(change => change.path))
      commit(files.filter(file => inIndex.has(file)))
    }
  } finally {
    savingForCommit.value = false
  }
}

/**
 * Asks to confirm a commit asked with Enter in its message, when it can be made.
 * @param event The key pressed.
 */
function confirmCommit (event: KeyboardEvent): void {
  if (event.isComposing) {
    return
  }
  event.preventDefault()
  if (canCommit.value) {
    commitConfirmOpen.value = true
  }
}

watch(amend, value => {
  if (value && (!message.value.trim() || message.value === (props.checkout.commitTemplate ?? null))) {
    message.value = props.checkout.lastCommit?.subject ?? ''
  }
})
watch(() => props.checkout.commitTemplate ?? null, (template, previous) => {
  if (!amend.value && (!message.value || message.value === previous)) {
    message.value = template ?? ''
  }
}, { immediate: true })

const discardTitle = computed(() => {
  const changes = discarding.value
  if (changes.length !== 1) {
    return `Throw away ${changes.length} changes`
  }
  return isNewFile(changes[0]) ? 'Remove a new file' : 'Throw away the changes of a file'
})
</script>

<template>
  <div :class="fill ? 'mt-2 flex min-h-0 flex-1 flex-col gap-2' : 'mt-2 space-y-2'">
    <GitExpandable
      v-model:expanded="expanded"
      v-model:side-hidden="sideHidden"
      :title="selected?.path ?? 'Changes'"
      side
      :class="fill && 'min-h-40 flex-1'"
      :style="fill ? undefined : { height: `${boxHeight}px` }"
    >
      <ResizablePanelGroup
        :key="expanded ? 'expanded' : 'inline'"
        direction="horizontal"
        :auto-save-id="expanded ? 'devtool-git-checkout-expanded' : 'devtool-git-checkout'"
        class="surface min-h-0 flex-1 rounded-md border"
      >
        <template v-if="!(expanded && sideHidden)">
          <ResizablePanel
            id="files"
            :default-size="35"
            :min-size="22"
            :order="1"
            class="flex flex-col"
          >
            <div class="flex h-8 shrink-0 items-center gap-1 border-b px-2 text-xs text-muted-foreground">
              <span class="min-w-0 flex-1 truncate">{{ fileFilter.trim() ? `${shownStaged.length + shownUnstaged.length} of ${checkout.changes.length}` : checkout.changes.length }} {{ checkout.changes.length === 1 ? 'change' : 'changes' }}</span>
              <GitFoldButtons
                v-if="tree"
                @expand="closed = new Set()"
                @collapse="collapseAll"
              />
              <GitFilesViewToggle v-model="tree" />
            </div>
            <div
              v-if="checkout.changes.length > 1"
              class="flex shrink-0 items-center gap-1.5 border-b px-2 py-1"
            >
              <Search class="size-3.5 shrink-0 text-muted-foreground" />
              <input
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
            <div
              v-if="chosenPaths.length"
              class="flex shrink-0 items-center gap-1 border-b bg-accent/40 px-2 py-1 text-xs"
            >
              <span class="shrink-0 font-medium tabular-nums">{{ chosenPaths.length }}</span>
              <span class="min-w-0 flex-1 truncate">{{ chosenPaths.length === 1 ? 'file' : 'files' }} selected</span>
              <Button
                size="icon"
                variant="ghost"
                class="size-6"
                title="Stage the files selected"
                aria-label="Stage the files selected"
                :disabled="!chosenUnstaged.length"
                @click="stage(chosenUnstaged, true)"
              >
                <Plus class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-6"
                title="Unstage the files selected"
                aria-label="Unstage the files selected"
                :disabled="!chosenStaged.length"
                @click="stage(chosenStaged, false)"
              >
                <Minus class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-6"
                :title="stashRefusal(chosenPaths) ?? 'Stash the files selected, the other changes kept'"
                aria-label="Stash the files selected"
                :disabled="stashRefusal(chosenPaths) !== null"
                @click="stashFiles(chosenPaths)"
              >
                <Archive class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-6 text-destructive"
                title="Discard the changes of the files selected"
                aria-label="Discard the changes of the files selected"
                :disabled="!chosenDiscardable.length"
                @click="askDiscard(chosenDiscardable)"
              >
                <Undo2 class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-6"
                title="Clear the selection"
                aria-label="Clear the selection"
                @click="picked = new Set()"
              >
                <X class="size-3.5" />
              </Button>
            </div>
            <div
              v-bind="containerProps"
              class="min-h-0 flex-1 p-1 outline-none"
              tabindex="-1"
              @keydown="moveWithArrows"
            >
              <div v-bind="wrapperProps">
                <div
                  v-for="{ data: entry } in list"
                  :key="entry.kind === 'header' ? `header:${entry.staged}` : `${entry.staged}:${entry.row.key}`"
                  class="h-7"
                >
                  <div
                    v-if="entry.kind === 'header'"
                    class="flex h-7 items-center gap-1 px-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
                  >
                    <Checkbox
                      class="mr-1"
                      :model-value="choiceOf(entry.staged, entry.staged ? shownStaged : shownUnstaged)"
                      :disabled="!(entry.staged ? shownStaged : shownUnstaged).length"
                      :aria-label="entry.staged ? 'Select the staged files shown' : 'Select the unstaged files shown'"
                      @update:model-value="on => setChosen(entry.staged, entry.staged ? shownStaged : shownUnstaged, on === true)"
                    />
                    <span class="flex-1 truncate">{{ entry.staged ? 'Staged' : 'Unstaged' }} · {{ entry.count }}</span>
                    <Button
                      size="icon"
                      variant="ghost"
                      class="size-5"
                      :title="stashRefusal((entry.staged ? shownStaged : shownUnstaged).map(change => change.path)) ?? (entry.staged ? 'Stash the staged files shown, with their whole changes' : 'Stash the unstaged files shown, with their whole changes')"
                      :aria-label="entry.staged ? 'Stash the staged files' : 'Stash the unstaged files'"
                      :disabled="!(entry.staged ? shownStaged : shownUnstaged).length || stashRefusal((entry.staged ? shownStaged : shownUnstaged).map(change => change.path)) !== null"
                      @click="stashFiles([...new Set((entry.staged ? shownStaged : shownUnstaged).map(change => change.path))])"
                    >
                      <Archive class="size-3.5" />
                    </Button>
                    <Button
                      v-if="entry.staged"
                      size="icon"
                      variant="ghost"
                      class="size-5"
                      :title="fileFilter.trim() ? 'Unstage the files shown' : 'Unstage all'"
                      :disabled="!shownStaged.length"
                      @click="stage(shownStaged, false)"
                    >
                      <Minus class="size-3.5" />
                    </Button>
                    <template v-else>
                      <Button
                        size="icon"
                        variant="ghost"
                        class="size-5"
                        :title="fileFilter.trim() ? 'Stage the files shown' : 'Stage all'"
                        :disabled="!shownUnstaged.length"
                        @click="stage(shownUnstaged, true)"
                      >
                        <Plus class="size-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        class="size-5 text-destructive"
                        :title="fileFilter.trim() ? 'Discard the files shown' : 'Discard all'"
                        :disabled="!shownDiscardable.length"
                        @click="askDiscard(shownDiscardable)"
                      >
                        <Undo2 class="size-3.5" />
                      </Button>
                    </template>
                  </div>
                  <ContextMenu
                    v-else-if="entry.row.item === null"
                    :entries="menuOf(entry.staged, changesUnder(entry.staged, entry.row.key), entry.row.key, true)"
                  >
                    <div
                      class="group/folder flex h-7 items-center gap-1.5 rounded pr-2 text-xs text-muted-foreground hover:bg-accent/50"
                      :style="{ paddingLeft: `${entry.row.depth * INDENT + 8}px` }"
                      @click.self="toggleFolder(entry.staged, entry.row.key)"
                    >
                      <Checkbox
                        :model-value="choiceOf(entry.staged, changesUnder(entry.staged, entry.row.key))"
                        :aria-label="`Select the folder ${entry.row.key}`"
                        @update:model-value="on => setChosen(entry.staged, changesUnder(entry.staged, entry.row.key), on === true)"
                      />
                      <button
                        type="button"
                        class="flex min-w-0 flex-1 items-center gap-1.5 self-stretch text-left"
                        :title="entry.row.key"
                        :aria-expanded="!closed.has(`${groupOf(entry.staged)}${entry.row.key}`)"
                        @click="toggleFolder(entry.staged, entry.row.key)"
                      >
                        <ChevronRight
                          v-if="closed.has(`${groupOf(entry.staged)}${entry.row.key}`)"
                          class="size-3.5 shrink-0"
                        />
                        <ChevronDown
                          v-else
                          class="size-3.5 shrink-0"
                        />
                        <Folder class="size-3.5 shrink-0" />
                        <span class="min-w-0 flex-1 truncate font-mono">{{ entry.row.label }}</span>
                        <span class="shrink-0 tabular-nums">{{ entry.row.count }}</span>
                      </button>
                      <Button
                        size="icon"
                        variant="ghost"
                        class="size-5 opacity-0 group-hover/folder:opacity-100 focus-visible:opacity-100"
                        :title="entry.staged ? `Unstage the folder ${entry.row.key}` : `Stage the folder ${entry.row.key}`"
                        :aria-label="entry.staged ? `Unstage the folder ${entry.row.key}` : `Stage the folder ${entry.row.key}`"
                        @click="stage(changesUnder(entry.staged, entry.row.key), !entry.staged)"
                      >
                        <component
                          :is="entry.staged ? Minus : Plus"
                          class="size-3"
                        />
                      </Button>
                    </div>
                  </ContextMenu>
                  <ContextMenu
                    v-else
                    :entries="menuOf(entry.staged, [entry.row.item], entry.row.item.path, false)"
                  >
                    <div
                      :class="cn('group flex h-7 items-center gap-2 rounded pr-2 text-xs hover:bg-accent/50', selected?.path === entry.row.item.path && selected.staged === entry.staged && 'bg-accent')"
                      :style="{ paddingLeft: `${entry.row.depth * INDENT + 8}px` }"
                      @click.self="choose({ path: entry.row.item!.path, staged: entry.staged })"
                    >
                      <Checkbox
                        :model-value="choiceOf(entry.staged, [entry.row.item])"
                        :disabled="!entry.staged && isDraftedOnly(entry.row.item.path)"
                        :aria-label="`Select ${entry.row.item.path}`"
                        @mousedown="filePick.press"
                        @update:model-value="on => filePick.pick({ staged: entry.staged, change: entry.row.item! }, on === true)"
                      />
                      <button
                        type="button"
                        class="flex min-w-0 flex-1 items-center gap-2 self-stretch text-left"
                        :title="entry.row.item.from ? `${entry.row.item.from} → ${entry.row.item.path}` : entry.row.item.path"
                        @click="choose({ path: entry.row.item!.path, staged: entry.staged })"
                      >
                        <span :class="cn('w-3 shrink-0 font-mono', statusClass(changeLetter(entry.row.item, entry.staged)))">{{ changeLetter(entry.row.item, entry.staged) }}</span>
                        <span class="min-w-0 flex-1 truncate font-mono">{{ entry.row.label }}</span>
                        <span
                          v-if="!entry.staged && drafts[draftOf(entry.row.item.path)]"
                          class="size-2 shrink-0 rounded-full bg-foreground/70"
                          title="Edits not saved"
                          aria-label="Edits not saved"
                        />
                      </button>
                      <Button
                        v-if="entry.staged || !isDraftedOnly(entry.row.item.path)"
                        size="icon"
                        variant="ghost"
                        class="size-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        :title="entry.staged ? `Unstage ${entry.row.item.path}` : `Stage ${entry.row.item.path}`"
                        :aria-label="entry.staged ? `Unstage ${entry.row.item.path}` : `Stage ${entry.row.item.path}`"
                        @click="stage([entry.row.item!], !entry.staged)"
                      >
                        <component
                          :is="entry.staged ? Minus : Plus"
                          class="size-3"
                        />
                      </Button>
                      <Button
                        v-if="!entry.staged && isDraftedOnly(entry.row.item.path)"
                        size="icon"
                        variant="ghost"
                        class="size-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        :title="`Throw away the edits of ${entry.row.item.path}`"
                        @click="askDropDraft(entry.row.item!.path)"
                      >
                        <Undo2 class="size-3" />
                      </Button>
                      <Button
                        v-else-if="!entry.staged && !isConflict(entry.row.item)"
                        size="icon"
                        variant="ghost"
                        class="size-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        :title="isNewFile(entry.row.item) ? `Remove ${entry.row.item.path}` : `Throw away the changes of ${entry.row.item.path}`"
                        @click="askDiscard([entry.row.item!])"
                      >
                        <Undo2 class="size-3" />
                      </Button>
                    </div>
                  </ContextMenu>
                </div>
              </div>
            </div>
          </ResizablePanel>
          <ResizableHandle />
        </template>
        <ResizablePanel
          id="diff"
          :default-size="65"
          :min-size="25"
          :order="2"
        >
          <GitDiffView
            ref="diffView"
            :path="selected?.path ?? null"
            :content="diff?.content ?? null"
            :error="diff?.error"
            :lines="selected && !isWhole(selected) ? (selected.staged ? 'staged' : 'unstaged') : null"
            :busy="busy || !diff?.seen"
            :editable="selected !== null && isEditable(selected)"
            :written="diff?.written ?? null"
            :draft="shownDraft ? drafts[shownDraft]?.text ?? null : null"
            :draft-key="shownDraft ?? undefined"
            :saving="shownDraft !== null && shownDraft in saving"
            @lines="changeLines"
            @save="saveFile"
            @edit="edit"
          />
        </ResizablePanel>
      </ResizablePanelGroup>
    </GitExpandable>
    <div class="flex flex-wrap gap-2">
      <Input
        v-model="message"
        class="h-8 min-w-48 flex-1 text-sm"
        placeholder="Message of the commit"
        aria-label="Message of the commit"
        @keydown.enter="confirmCommit"
      />
      <label
        class="flex items-center gap-1.5 text-xs"
        :title="lastPushed ? 'The last commit is on the remote branch already: pushing it amended replaces it there' : 'Replace the last commit with what the index holds and this message'"
      >
        <Checkbox
          :model-value="amend"
          :disabled="!checkout.lastCommit || !!checkout.operation"
          @update:model-value="value => amend = value === true"
        />
        Amend
      </label>
      <div class="flex">
        <Button
          type="button"
          size="sm"
          class="rounded-r-none"
          :disabled="!canCommit"
          @click="askCommit()"
        >
          {{ commitLabel }}
        </Button>
        <DropdownMenuRoot @update:open="readAuthors">
          <DropdownMenuTrigger as-child>
            <Button
              type="button"
              size="icon"
              class="size-8 rounded-l-none border-l border-primary-foreground/20"
              aria-label="More ways to commit"
            >
              <ChevronDown class="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent
              align="end"
              :side-offset="4"
              class="z-50 w-64 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
            >
              <DropdownMenuItem
                class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-disabled:opacity-50 data-highlighted:bg-accent"
                :disabled="!canCommit || (amend && lastPushed)"
                @select="askCommit(true)"
              >
                <Upload class="size-3.5 shrink-0" />
                <span class="min-w-0 flex-1">
                  <span class="block">{{ commitLabel }} and push</span>
                  <span
                    v-if="amend && lastPushed"
                    class="block text-xs text-muted-foreground"
                  >The amended commit replaces a pushed one: push it from the card, which asks for a force push.</span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator class="my-1 h-px bg-border" />
              <DropdownMenuCheckboxItem
                v-model="signOff"
                class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                @select.prevent
              >
                <CheckMark :checked="signOff" />
                Sign off the commit
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                v-model="noVerify"
                class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                @select.prevent
              >
                <CheckMark :checked="noVerify" />
                Skip the hooks
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                v-if="!amend && !staged.length"
                v-model="commitAllTracked"
                class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                @select.prevent
              >
                <CheckMark
                  class="mt-0.5 self-start"
                  :checked="commitAllTracked"
                />
                <span class="min-w-0 flex-1">
                  <span class="block">Commit all: tracked files only</span>
                  <span class="block text-xs text-muted-foreground">When nothing is staged, leave the untracked files out.</span>
                </span>
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator class="my-1 h-px bg-border" />
              <DropdownMenuSub v-model:open="coAuthorMenuOpen">
                <DropdownMenuSubTrigger class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent">
                  <UserPlus class="size-3.5 shrink-0" />
                  <span class="flex-1">Add a co-author</span>
                  <ChevronRight class="size-3.5" />
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent class="z-50 flex max-h-80 w-64 flex-col rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md">
                    <input
                      ref="coAuthorSearchField"
                      v-model="coAuthorSearch"
                      class="mb-1 h-7 w-full shrink-0 rounded-sm border bg-transparent px-2 text-sm outline-none"
                      placeholder="Search authors"
                      aria-label="Search authors"
                      @keydown="keepSearchKeys"
                    >
                    <div class="min-h-0 overflow-y-auto">
                      <p
                        v-if="!coAuthorChoices.length"
                        class="px-2 py-1.5 text-xs text-muted-foreground"
                      >
                        {{ !authorsRead ? 'Reading the authors…' : coAuthorSearch.trim() ? 'No author matches.' : 'No other author.' }}
                      </p>
                      <DropdownMenuItem
                        v-for="author in coAuthorChoices"
                        :key="author.email"
                        class="flex cursor-default flex-col rounded-sm px-2 py-1 outline-none data-highlighted:bg-accent"
                        @select="coAuthors = [...coAuthors, { name: author.name, email: author.email }]"
                      >
                        <span class="truncate">{{ author.name }}</span>
                        <span class="truncate text-xs text-muted-foreground">{{ author.email }}</span>
                      </DropdownMenuItem>
                    </div>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
      </div>
    </div>
    <div
      v-if="coAuthors.length || signOff || noVerify"
      class="flex flex-wrap items-center gap-1.5 text-xs"
    >
      <span
        v-for="author in coAuthors"
        :key="author.email"
        class="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5"
      >
        Co-authored-by {{ author.name }}
        <button
          type="button"
          class="rounded-full text-muted-foreground hover:text-foreground"
          :aria-label="`Remove ${author.name} from the co-authors`"
          @click="coAuthors = coAuthors.filter(entry => entry.email !== author.email)"
        >
          <X class="size-3" />
        </button>
      </span>
      <span
        v-if="signOff"
        class="rounded-full bg-muted px-2 py-0.5"
      >Signed off</span>
      <span
        v-if="noVerify"
        class="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-400"
      >Hooks skipped</span>
    </div>
    <p
      v-if="amend && lastPushed"
      class="text-xs text-amber-600"
    >
      The last commit is on {{ checkout.upstream }} already: once amended, pushing it replaces it there, which others may have pulled.
    </p>
    <ConfirmDialog
      v-model:open="commitConfirmOpen"
      :title="`${commitLabel}?`"
      confirm-label="Commit"
      safe
      enter-confirms
      :disabled="!canCommit"
      @confirm="askCommit()"
    >
      <p class="font-mono text-xs whitespace-pre-wrap text-foreground">
        {{ message.trim() }}
      </p>
      <p
        v-if="coAuthors.length || signOff || noVerify"
        class="mt-2 text-xs"
      >
        {{ [...coAuthors.map(author => `Co-authored-by ${author.name}`), ...(signOff ? ['signed off'] : []), ...(noVerify ? ['hooks skipped'] : [])].join(' · ') }}
      </p>
      <p class="mt-3 text-xs">
        Enter commits, Escape cancels.
      </p>
    </ConfirmDialog>
    <GitBlameDialog
      v-model:open="blameOpen"
      :repository="repository"
      :checkout="checkout.path"
      :path="blamed"
    />
    <ConfirmDialog
      v-model:open="ignoreOpen"
      :title="ignoring?.untrack ? `Stop tracking ${ignoring.path} and ignore it` : `Ignore ${ignoring?.path ?? ''}`"
      confirm-label="Ignore"
      safe
      enter-confirms
      :disabled="!ignorePattern.trim()"
      @confirm="ignoreThroughPattern"
    >
      <p v-if="ignoring?.untrack">
        It leaves the index and stays on disk: committing then removes it from the repository for everyone, and the pattern keeps it out.
      </p>
      <p v-else>
        The pattern is checked to leave it out before it is written.
      </p>
      <Input
        v-model="ignorePattern"
        class="mt-3 h-8 font-mono text-sm"
        aria-label="Pattern to ignore"
        data-autofocus
      />
      <Select
        v-model="ignoreInto"
        class="mt-2"
        :options="IGNORE_FILES"
        aria-label="Ignore file"
      />
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="stashOpen"
      :title="`Stash ${stashCount} ${stashCount === 1 ? 'file' : 'files'}`"
      confirm-label="Stash"
      safe
      enter-confirms
      @confirm="stash"
    >
      <p>Their changes are put aside in a stash; the other changes of the checkout stay as they are.</p>
      <Input
        v-model="stashMessage"
        class="mt-3 h-8 text-sm"
        placeholder="Message of the stash (optional)"
        aria-label="Message of the stash"
        data-autofocus
      />
      <label
        class="mt-3 flex items-start gap-2 text-xs"
        :class="stashUntracked ? 'opacity-60' : 'cursor-pointer'"
      >
        <Checkbox
          class="mt-px"
          :model-value="stashKeepIndex && !stashUntracked"
          :disabled="!!stashUntracked"
          @update:model-value="value => stashKeepIndex = value === true"
        />
        <span>
          <span class="block text-foreground">Keep the staged changes in the index</span>
          <span class="block">{{ stashUntracked ? `${stashUntracked} is not tracked: git cannot stash it while keeping the index.` : 'They are stashed too, and stay staged and on disk.' }}</span>
        </span>
      </label>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="discardOpen"
      :title="discardTitle"
      confirm-label="Throw away"
      @confirm="discard"
    >
      <p>These changes are lost for good, they cannot be brought back:</p>
      <ul class="mt-2 max-h-48 overflow-y-auto font-mono text-xs">
        <li
          v-for="change in discarding"
          :key="change.path"
          class="truncate"
          :title="change.path"
        >
          <template v-if="change.folder">
            remove every file not tracked in {{ change.path }}, ignored files kept
          </template>
          <template v-else>
            {{ isNewFile(change) ? 'remove' : 'restore' }} {{ change.path }}
          </template>
        </li>
      </ul>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="discardLinesOpen"
      title="Throw away lines"
      confirm-label="Throw away"
      @confirm="discardingLines && discardLines(discardingLines)"
    >
      <p>
        The changes of {{ countLines(discardingLines?.changes ?? []) }} lines of
        <span class="font-mono">{{ discardingLines?.path }}</span> are lost for good, the other changes of the file kept.
      </p>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="dropDraftOpen"
      title="Throw away edits not saved"
      confirm-label="Throw away"
      @confirm="dropDraft"
    >
      <p>
        The edits of <span class="font-mono">{{ droppingDraft }}</span> not saved yet are lost for good, the file on
        disk kept as it is.
      </p>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="unsavedCommitOpen"
      title="Edits not saved"
      confirm-label="Save all and commit"
      alternate-label="Commit anyway"
      safe
      @confirm="saveAndCommit"
      @alternate="commit()"
    >
      <p>
        {{ unsavedForCommit.length === 1 ? 'This file has edits not saved, which the commit leaves out:' : `These ${unsavedForCommit.length} files have edits not saved, which the commit leaves out:` }}
      </p>
      <ul class="mt-2 max-h-48 overflow-y-auto font-mono text-xs">
        <li
          v-for="file in unsavedForCommit"
          :key="file"
          class="truncate"
          :title="file"
        >
          {{ file }}
        </li>
      </ul>
    </ConfirmDialog>
  </div>
</template>

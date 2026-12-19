<script setup lang="ts">
import { computed, inject, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useLocalStorage } from '@vueuse/core'
import { Check, Copy, ExternalLink, Eye, EyeOff, History, LoaderCircle, MessageSquarePlus, X } from '@lucide/vue'
import type { ForgeChangesTarget, ForgeDiscussion, ForgePendingComment, GitFileChange } from '@appsys-sas/devtool-shared'
import { forgeChangesTargetName } from '@appsys-sas/devtool-shared'
import type { ContextMenuEntry } from '@/components/ContextMenu.vue'
import type { DiffAnchor, DiffCommentTarget } from '@/components/DiffEditor.vue'
import Hint from '@/components/Hint.vue'
import ForgeComposer, { type ForgeComposerOptions } from '@/components/forge/ForgeComposer.vue'
import ForgeReviewBar from '@/components/forge/ForgeReviewBar.vue'
import ForgeThread from '@/components/forge/ForgeThread.vue'
import GitChangeColumns from '@/components/git/GitChangeColumns.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useDiffPrefetch } from '@/composables/useDiffPrefetch'
import { isStringList, useKeptState } from '@/composables/useKeptState'
import { useRouteQuery } from '@/composables/useRouteQuery'
import { FILE_HISTORY } from '@/lib/file-history'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'
import { pendingDiscussion } from '@/lib/forge-pending'
import { fileRows, FILES_TREE_KEY, shortHash } from '@/lib/git'
import forgeItemsStore from '@/stores/forge-items'
import forgeListsStore from '@/stores/forge-lists'
import gitStore, { forgeChangesKey } from '@/stores/git'
import wsStore from '@/stores/ws'

/** How many files after the one shown have their diff read ahead, the reading going down the list most often. */
const FORGE_FILES_AHEAD = 3

const props = defineProps<{
  /** The key of the items of the integration. */
  forgeKey: string
  /** The number of the pull request. */
  number: number
}>()

/** Which changes of the pull request are shown, null for the whole pull request. */
const target = defineModel<ForgeChangesTarget | null>('target', { default: null })
const context = inject(FORGE_ITEM_CONTEXT, null)
/** Opens the history of a file, null outside the Git page. */
const showFileHistory = inject(FILE_HISTORY, null)
const route = useRoute()
const file = ref<string | null>(null)
const whole = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, null)] ?? null)
/** The commits of the pull request, the newest first. */
const commits = computed(() => [...(whole.value?.commits ?? [])].reverse())
const changes = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, target.value)] ?? null)
const diff = computed(() => (file.value === null ? null : gitStore.forgeDiffs.value[`${forgeChangesKey(props.forgeKey, props.number, target.value)}\0${file.value}`] ?? null))
const detail = computed(() => forgeListsStore.itemOf(props.forgeKey, props.number)?.detail ?? null)
/** Whether the lines of the diff may be commented on: the whole pull request is shown and the person may comment. */
const commentable = computed(() => context !== null && target.value === null && detail.value?.permissions.comment === true)
/** Whether a comment on the code can only go into the review of the person, as GitHub refuses another one meanwhile. */
const reviewOnly = computed(() => context?.provider === 'github' && detail.value?.pullRequest?.reviewing === true)

/**
 * The commits of the pull request the changes shown are made of, from the oldest to the newest, null when they are
 * not a run of its commits.
 */
const chosen = computed((): { first: string, last: string } | null => {
  const shown = target.value
  if (!shown) {
    return null
  }
  const from = shown.type === 'range' ? shown.from : shown.from ?? changes.value?.base
  const to = shown.type === 'range' ? shown.to : changes.value?.head
  const first = commits.value.find(entry => sameCommit(entry.parents[0], from))
  const last = commits.value.find(entry => sameCommit(entry.hash, to))
  return first && last ? { first: first.hash, last: last.hash } : null
})

/**
 * Tells whether two hashes name the same commit, one of them possibly the start of the other, as links give them.
 * @param hash A hash, whole or its start.
 * @param other Another hash, whole or its start.
 * @returns Whether they are the same commit.
 */
function sameCommit (hash: string | null | undefined, other: string | null | undefined): boolean {
  return !!hash && !!other && Math.min(hash.length, other.length) >= 7 && (hash.startsWith(other) || other.startsWith(hash))
}

/** What the changes shown are: a version of the pull request, or changes that are not a run of its commits. */
const described = computed(() => {
  const shown = target.value
  if (!shown || (shown.type === 'range' && chosen.value)) {
    return null
  }
  if (shown.type === 'version') {
    return shown.from ? `Version ${shown.version} compared with ${shortHash(shown.from)}` : `Version ${shown.version} of the diff`
  }
  return `Changes from ${shortHash(shown.from)} to ${shortHash(shown.to)}`
})

/** The discussions of the timeline read so far, those of the reviews included. */
const discussions = computed(() => (forgeItemsStore.timelineOf(props.forgeKey, props.number)?.events ?? [])
  .flatMap(event => (event.type === 'discussion' ? [event.discussion] : event.type === 'review' ? event.discussions : [])))

/**
 * The discussions about the file chosen, with those the comments waiting in the review of the person start, empty
 * when the changes shown are not the whole pull request.
 */
const fileDiscussions = computed((): ForgeDiscussion[] => {
  const path = file.value
  if (target.value !== null || path === null) {
    return []
  }
  return [
    ...discussions.value,
    ...(context?.pending ?? []).filter(comment => !comment.reply).map(pendingDiscussion)
  ].filter(discussion => discussion.position?.path === path)
})

/** The discussions about the lines of the file chosen, as the code shown places them, those outdated left out. */
const threads = computed(() => fileDiscussions.value.filter((discussion): discussion is ForgeDiscussion & { position: NonNullable<ForgeDiscussion['position']> & { line: number } } =>
  discussion.position !== null && !discussion.position.file && !discussion.position.outdated && discussion.position.line !== null))

/** The discussions about the whole file shown. */
const fileThreads = computed(() => fileDiscussions.value.filter(discussion => discussion.position?.file === true))

/** The key of the discussion of the diff to bring into view once it is placed. */
const revealed = ref<string | null>(null)
/** The file the discussion to bring into view is about. */
let revealedFile: string | null = null
/** The discussion to bring into view, kept in the address so it is brought into view once the page loads. */
const threadQuery = useRouteQuery('thread', 'replace')

watch(file, (path, previous) => {
  if (path !== revealedFile) {
    revealed.value = null
    if (previous !== null && threadQuery.value !== null) {
      threadQuery.value = null
    }
  }
})
watch(revealed, key => {
  if (threadQuery.value !== key) {
    threadQuery.value = key
  }
})
watch([threads, threadQuery], ([shown, key]) => {
  if (key !== null && key !== revealed.value && shown.some(discussion => discussion.id === key)) {
    revealedFile = file.value
    revealed.value = key
  }
}, { immediate: true })

/**
 * Shows a comment of the review of the person where it stands: its file among all the changes, and its discussion in
 * the diff, a reply standing where the discussion it replies to stands.
 * @param comment The comment.
 */
function openPending (comment: ForgePendingComment): void {
  const replied = comment.discussionId === null ? undefined : discussions.value.find(discussion => discussion.id === comment.discussionId)
  const path = comment.path ?? replied?.position?.path ?? null
  if (path === null) {
    return
  }
  target.value = null
  file.value = path
  revealedFile = path
  const key = replied?.id ?? fileDiscussions.value.find(discussion => discussion.notes.some(note => note.id === comment.id))?.id
  revealed.value = threads.value.some(discussion => discussion.id === key) ? key ?? null : null
}
/** The place the comment on the whole file shown is written in, the devtool keeping it until it is sent or cancelled. */
const fileCommentSlot = computed(() => `file:${file.value ?? ''}`)
/** Whether the person writes a comment on the whole file shown. */
const writingFileComment = ref(false)

/**
 * Sends the comment on the whole file shown, at once or waiting in the review of the person.
 * @param body The comment, in Markdown.
 * @param options Whether it waits in the review.
 * @returns Why the forge refused it, null once sent.
 */
async function commentFile (body: string, options: ForgeComposerOptions): Promise<string | null> {
  const change = changes.value?.files.find(entry => entry.path === file.value)
  if (!context || !change) {
    return 'Nothing can be sent here'
  }
  return context.act({ type: 'fileComment', path: change.path, oldPath: change.from, body, pending: options.pending })
}

watch([file, () => context?.draftOf(fileCommentSlot.value) ?? null], ([, kept]) => {
  writingFileComment.value = kept !== null
}, { immediate: true })

/** The lines the person is writing a comment on, in the file it was started on. */
const draft = ref<{ path: string, target: DiffCommentTarget } | null>(null)
/** Where the comment on lines is written, in the file shown, null for none. */
const writtenPlace = computed(() => {
  const place = draft.value
  return place && place.path === file.value ? { side: place.target.side, line: place.target.end.line } : null
})

const anchors = computed((): DiffAnchor[] => [
  ...threads.value.map(discussion => ({ key: discussion.id, side: discussion.position.side, line: discussion.position.line })),
  ...(writtenPlace.value ? [{ key: 'draft', side: writtenPlace.value.side, line: writtenPlace.value.line }] : [])
])

/**
 * Opens the comment on lines of a file, or closes it, the devtool keeping where it is written until it is sent or
 * cancelled.
 * @param at The file and the lines commented, null to close the comment.
 */
function writeAt (at: { path: string, target: DiffCommentTarget } | null): void {
  draft.value = at
  context?.keepDraft('code-target', at ? JSON.stringify(at) : null)
}

/**
 * Reads where a comment on lines kept by the devtool is written.
 * @param raw What the devtool keeps.
 * @returns The file and the lines, null when what is kept is not that.
 */
function keptPlaceOf (raw: string): { path: string, target: DiffCommentTarget } | null {
  try {
    const place = JSON.parse(raw) as { path?: unknown, target?: { side?: unknown, end?: { line?: unknown } } }
    return typeof place.path === 'string' && (place.target?.side === 'old' || place.target?.side === 'new') && typeof place.target.end?.line === 'number'
      ? place as { path: string, target: DiffCommentTarget }
      : null
  } catch {
    return null
  }
}

/** The element of each place under a line the page shows a discussion or the comment being written in. */
const zones = shallowRef<Record<string, HTMLElement>>({})

/**
 * Sends the comment being written on lines, at once or waiting in the review of the person.
 * @param body The comment, in Markdown.
 * @param options Whether it waits in the review.
 * @returns Why the forge refused it, null once sent.
 */
async function comment (body: string, options: ForgeComposerOptions): Promise<string | null> {
  const written = draft.value
  const change = changes.value?.files.find(entry => entry.path === written?.path)
  if (!context || !written) {
    return 'Nothing can be sent here'
  }
  return context.act({
    type: 'codeComment',
    target: { path: written.path, oldPath: change?.from ?? null, side: written.target.side, end: written.target.end, start: written.target.start, commit: changes.value?.head ?? null },
    body,
    pending: options.pending
  })
}

/**
 * Writes the block suggesting a change of the lines commented, holding their code to edit: GitLab names how many
 * lines above the commented one it replaces, GitHub replaces the lines commented.
 * @param lines The lines commented.
 * @returns The block.
 */
function suggestionOf (lines: DiffCommentTarget): string {
  const above = lines.start ? lines.end.line - lines.start.line : 0
  const fence = context?.provider === 'gitlab' ? `\`\`\`suggestion:-${above}+0` : '```suggestion'
  return `${fence}\n${lines.code}\n\`\`\`\n`
}

/**
 * Shows the changes of the commits chosen in the column of commits: from the parent of the oldest to the newest.
 * @param commit The commit chosen first, null for the whole pull request.
 * @param through The other end of the commits chosen, null for the commit alone.
 */
function choose (commit: string | null, through: string | null): void {
  const ends = [commit, through ?? commit].map(hash => commits.value.findIndex(entry => entry.hash === hash))
  const newest = commits.value[Math.min(...ends)]
  const oldest = commits.value[Math.max(...ends)]
  const from = oldest?.parents[0]
  target.value = commit === null || !newest || !from ? null : { type: 'range', from, to: newest.hash }
}

/** Whether the files marked viewed are left out of the list of files. */
const hideViewed = useLocalStorage('devtool-forge-hide-viewed', false)
/** What the devtool keeps about the pull request, the files marked viewed among it for a forge that keeps no such mark. */
const local = computed(() => forgeListsStore.localOf(props.forgeKey, props.number))
/** The marks just given, until the forge or the devtool tells them back. */
const marking = ref<Record<string, boolean>>({})
const viewedError = ref<string | null>(null)

/** The paths of the files of the pull request marked viewed, unless they changed since. */
const viewed = computed(() => new Set((whole.value?.files ?? [])
  .filter(entry => marking.value[entry.path] ?? (entry.viewed === null ? local.value?.viewed[entry.path] === entry.fingerprint : entry.viewed === 'viewed'))
  .map(entry => entry.path)))
const shownFiles = computed(() => (hideViewed.value && changes.value ? changes.value.files.filter(entry => !viewed.value.has(entry.path) || entry.path === file.value) : changes.value?.files ?? null))
/** The paths of the files picked together in the list, kept for the pull request. */
const pickedPaths = useKeptState(() => `forge-files-picked:${props.forgeKey}#${props.number}`, () => [], isStringList)
/** The files picked together in the list, with Shift or Cmd, to mark them viewed at once, those no longer listed left out. */
const picked = computed<ReadonlySet<string>>({
  get: () => {
    const listed = changes.value ? new Set(changes.value.files.map(entry => entry.path)) : null
    return new Set(listed ? pickedPaths.value.filter(path => listed.has(path)) : pickedPaths.value)
  },
  set: value => {
    pickedPaths.value = [...value]
  }
})

/** The change of the file shown. */
const shownChange = computed(() => changes.value?.files.find(entry => entry.path === file.value) ?? null)
/** Whether the path of the file shown was just copied. */
const pathCopied = ref(false)

/** The page of the file shown on the forge, at the commit holding it: the last one, or the one compared with for a file deleted. */
const fileUrl = computed(() => {
  const change = shownChange.value
  const commit = change?.status === 'D' ? changes.value?.base : changes.value?.head
  if (!change || !commit || !context?.baseUrl) {
    return null
  }
  const route = `${context.provider === 'gitlab' ? '-/blob' : 'blob'}/${commit}/${change.path.split('/').map(encodeURIComponent).join('/')}`
  return `${context.baseUrl.replace(/\/$/, '')}/${route}`
})

/**
 * Copies the path of a file, telling it was copied for a moment.
 * @param path The path.
 */
async function copyPath (path: string): Promise<void> {
  await navigator.clipboard.writeText(path)
  pathCopied.value = true
  setTimeout(() => {
    pathCopied.value = false
  }, 1500)
}

/** Whether the files are listed as a tree, the way the list of files shows them. */
const filesTree = useLocalStorage(FILES_TREE_KEY, false)

/**
 * Gives the file to show once a file is marked viewed: the next one the list shows that is not viewed yet, from the
 * file marked and around to the first, the file marked when every other is viewed.
 * @param path The path of the file marked viewed.
 * @returns The path of the file to show.
 */
function nextToView (path: string): string {
  const order = fileRows(changes.value?.files ?? [], entry => entry.path, filesTree.value, new Set()).flatMap(row => (row.item ? [row.item.path] : []))
  const from = order.indexOf(path)
  const after = [...order.slice(from + 1), ...order.slice(0, Math.max(from, 0))]
  return after.find(candidate => !viewed.value.has(candidate)) ?? path
}

/**
 * Marks a file of the pull request viewed, or not: on the forge when it keeps the mark, else in the devtool, with the
 * fingerprint of its changes so that it shows again once they change.
 * @param path The path of the file.
 * @param on Whether it is marked viewed.
 * @param follow Whether the next file not viewed yet is shown when the file shown is marked viewed.
 */
async function markViewed (path: string, on: boolean, follow = true): Promise<void> {
  const found = whole.value?.files.find(entry => entry.path === path)
  if (!found || !context) {
    return
  }
  if (follow) {
    viewedError.value = null
  }
  if (on && follow && path === file.value) {
    file.value = nextToView(path)
  }
  marking.value = { ...marking.value, [path]: on }
  if (found.viewed === null) {
    forgeListsStore.keepViewed(props.forgeKey, props.number, path, on ? found.fingerprint : null)
    return
  }
  const failed = await context.act({ type: 'viewFile', path, viewed: on })
  if (failed !== null) {
    marking.value = Object.fromEntries(Object.entries(marking.value).filter(([marked]) => marked !== path))
    viewedError.value = failed
  }
}

/**
 * Marks files of the pull request viewed, or not, one after the other, the first failure kept to show; then lets the
 * files picked go, and shows the next file not viewed yet when the file shown was marked viewed.
 * @param paths The paths of the files.
 * @param on Whether they are marked viewed.
 */
async function markAllViewed (paths: readonly string[], on: boolean): Promise<void> {
  viewedError.value = null
  let failed: string | null = null
  for (const path of paths) {
    await markViewed(path, on, false)
    failed ??= viewedError.value
  }
  viewedError.value = failed
  picked.value = new Set()
  if (on && file.value !== null && paths.includes(file.value) && viewed.value.has(file.value)) {
    file.value = nextToView(file.value)
  }
}

/**
 * Gives the files of the pull request among some paths that the list shows, in its order.
 * @param paths The paths.
 * @returns The paths of the files shown.
 */
function filesAmong (paths: ReadonlySet<string>): string[] {
  return (shownFiles.value ?? []).filter(entry => paths.has(entry.path)).map(entry => entry.path)
}

/**
 * Marks viewed, or not, the files picked, else the file shown: viewed unless they all are already.
 */
function toggleViewed (): void {
  const pickedShown = filesAmong(picked.value)
  const paths = pickedShown.length ? pickedShown : file.value ? filesAmong(new Set([file.value])) : []
  if (paths.length) {
    void markAllViewed(paths, !paths.every(path => viewed.value.has(path)))
  }
}

/**
 * Gives the entries of the menu a right click on a file opens: for the files picked when it is one of them, else for
 * the file, its history from the commit of the pull request holding it included.
 * @param change The file.
 * @returns The entries.
 */
function fileMenu (change: GitFileChange): ContextMenuEntry[] {
  if (picked.value.has(change.path)) {
    const paths = filesAmong(picked.value)
    return [
      { label: `Mark ${paths.length} ${paths.length === 1 ? 'file' : 'files'} as viewed`, icon: Eye, disabled: paths.every(path => viewed.value.has(path)), run: () => void markAllViewed(paths, true) },
      { label: `Mark ${paths.length} ${paths.length === 1 ? 'file' : 'files'} as not viewed`, icon: EyeOff, disabled: !paths.some(path => viewed.value.has(path)), run: () => void markAllViewed(paths, false) }
    ]
  }
  const marked = viewed.value.has(change.path)
  const repository = typeof route.params.repository === 'string' ? route.params.repository : null
  const commit = change.status === 'D' ? changes.value?.base : changes.value?.head
  return [
    ...(whole.value?.files.some(entry => entry.path === change.path)
      ? [{ label: marked ? 'Mark as not viewed' : 'Mark as viewed', icon: marked ? EyeOff : Eye, run: () => void markViewed(change.path, !marked) }]
      : []),
    ...(showFileHistory && repository && commit
      ? [{ label: 'Show the history of the file…', icon: History, run: () => showFileHistory({ repository, path: change.path, start: { commit }, checkout: null }) }]
      : [])
  ]
}

/**
 * Gives the entries of the menu a right click on a folder of the tree opens: marking its files viewed, or not, those
 * the list hides as viewed included.
 * @param folder The key of the folder, ending with `/`.
 * @returns The entries.
 */
function folderMenu (folder: string): ContextMenuEntry[] {
  const paths = (changes.value?.files ?? []).filter(entry => entry.path.startsWith(folder) && whole.value?.files.some(candidate => candidate.path === entry.path)).map(entry => entry.path)
  if (!paths.length) {
    return []
  }
  return paths.every(path => viewed.value.has(path))
    ? [{ label: 'Mark the folder as not viewed', icon: EyeOff, run: () => void markAllViewed(paths, false) }]
    : [{ label: 'Mark the folder as viewed', icon: Eye, run: () => void markAllViewed(paths, true) }]
}

watch([whole, local], () => {
  marking.value = {}
})
/** The item whose comment on lines being written when it was left was given back, null for none yet. */
let placeGivenFor: string | null = null
watch([() => context?.draftOf('code-target') ?? null, whole, local], ([raw, read, kept]) => {
  const item = `${props.forgeKey}#${props.number}`
  if (placeGivenFor === item || !read || !kept) {
    return
  }
  placeGivenFor = item
  const place = raw === null ? null : keptPlaceOf(raw)
  if (place && !draft.value && target.value === null && read.files.some(entry => entry.path === place.path)) {
    draft.value = place
    file.value = place.path
  }
}, { immediate: true })
watch(() => forgeListsStore.localErrors.value[`${props.forgeKey}#${props.number}`], failed => {
  if (failed) {
    marking.value = {}
    viewedError.value = failed
  }
})
watch([() => props.forgeKey, () => props.number], () => {
  target.value = null
  file.value = null
  draft.value = null
  viewedError.value = null
  picked.value = new Set()
})
watch(() => forgeChangesTargetName(target.value), () => {
  file.value = null
  picked.value = new Set()
})
watch([() => forgeChangesTargetName(target.value), wsStore.ready], ([, ready]) => {
  if (ready && target.value !== null) {
    wsStore.forgeChangesRead(props.forgeKey, props.number, target.value)
  }
}, { immediate: true })
/** The file shown, kept in the address so it is shown again once the page loads. */
const fileQuery = useRouteQuery('file', 'replace')
watch([changes, fileQuery], ([value, path]) => {
  if (!value) {
    return
  }
  if (path !== null && path !== file.value && value.files.some(entry => entry.path === path)) {
    file.value = path
  } else if (file.value === null || !value.files.some(entry => entry.path === file.value)) {
    file.value = value.files[0]?.path ?? null
  }
}, { immediate: true })
watch(file, path => {
  if (changes.value && fileQuery.value !== path) {
    fileQuery.value = path
  }
})
watch([file, () => forgeChangesTargetName(target.value), diff], ([path, , read]) => {
  if (path !== null && !read) {
    wsStore.forgeDiffRead(props.forgeKey, props.number, target.value, path)
  }
}, { immediate: true })

const columns = useTemplateRef<InstanceType<typeof GitChangeColumns>>('columns')

useDiffPrefetch(() => columns.value?.shownPaths ?? [], () => file.value, {
  keyOf: path => `${forgeChangesKey(props.forgeKey, props.number, target.value)}\0${path}`,
  isRead: path => !!gitStore.forgeDiffs.value[`${forgeChangesKey(props.forgeKey, props.number, target.value)}\0${path}`],
  read: path => wsStore.forgeDiffRead(props.forgeKey, props.number, target.value, path)
}, FORGE_FILES_AHEAD)

/**
 * Shows the next or the previous file of the pull request.
 * @param step 1 for the next file, -1 for the previous one.
 */
function moveFile (step: 1 | -1): void {
  columns.value?.moveFile(step)
}

/**
 * Gives the focus to the filter of the files.
 */
function focusFilter (): void {
  columns.value?.focusFilter()
}

defineExpose({ moveFile, focusFilter, toggleViewed })
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-2">
    <ForgeReviewBar
      v-if="commentable && detail?.pullRequest"
      :state-key="`${forgeKey}#${number}`"
      :reviewing="detail.pullRequest.reviewing"
      :pending="detail.pullRequest.pendingComments"
      :comments="detail.pullRequest.pending"
      :approvable="detail.permissions.approve"
      @open="openPending"
    />
    <div
      v-if="described"
      class="flex items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm"
    >
      <LoaderCircle
        v-if="!changes"
        class="size-3.5 shrink-0 animate-spin text-muted-foreground"
      />
      <span class="min-w-0 flex-1 truncate">{{ described }}{{ changes ? "" : ": reading the files" }}</span>
      <Button
        size="sm"
        variant="ghost"
        class="h-7 gap-1.5"
        @click="target = null"
      >
        <X class="size-3.5" />
        All changes
      </Button>
    </div>
    <GitChangeColumns
      ref="columns"
      v-model:file="file"
      v-model:revealed="revealed"
      v-model:picked="picked"
      class="flex-1"
      auto-save-id="devtool-git-pr-files"
      :state-key="`forge:${forgeKey}#${number}:${forgeChangesTargetName(target)}`"
      ranges
      :commit="chosen?.last ?? null"
      :through="chosen && chosen.first !== chosen.last ? chosen.first : null"
      :commits="commits"
      :files="shownFiles"
      :files-error="changes?.error"
      multiple
      :viewed="viewed"
      :file-menu="fileMenu"
      :folder-menu="folderMenu"
      :truncated="changes?.truncated"
      :content="diff?.content ?? null"
      :diff-error="diff?.error"
      :anchors="anchors"
      :commentable="commentable"
      :comment-lines="changes?.files.find(entry => entry.path === file)?.commentLines ?? null"
      @update:commit="commit => choose(commit, null)"
      @update:through="through => choose(chosen?.last ?? null, through)"
      @zones="elements => zones = elements"
      @comment="lines => file && writeAt({ path: file, target: lines })"
    >
      <template #files-actions>
        <span
          v-if="whole?.files.length"
          class="shrink-0 tabular-nums"
        >{{ viewed.size }} / {{ whole.files.length }} viewed</span>
        <Hint :label="hideViewed ? 'Show the files viewed' : 'Hide the files viewed'">
          <Button
            size="icon"
            variant="ghost"
            class="size-6 shrink-0"
            :aria-label="hideViewed ? 'Show the files viewed' : 'Hide the files viewed'"
            :aria-pressed="hideViewed"
            @click="hideViewed = !hideViewed"
          >
            <component
              :is="hideViewed ? EyeOff : Eye"
              class="size-3.5"
            />
          </Button>
        </Hint>
      </template>
      <template #diff-actions>
        <template v-if="shownChange">
          <span
            v-if="shownChange.from"
            class="max-w-48 shrink truncate text-xs text-muted-foreground"
            :title="`Renamed from ${shownChange.from}`"
          >← {{ shownChange.from }}</span>
          <span
            v-if="shownChange.additions !== null && shownChange.deletions !== null"
            class="shrink-0 text-xs tabular-nums"
          ><span class="text-emerald-600">+{{ shownChange.additions }}</span> <span class="text-destructive">−{{ shownChange.deletions }}</span></span>
          <Hint :label="pathCopied ? 'Copied' : 'Copy the path of the file'">
            <Button
              size="icon"
              variant="ghost"
              class="size-6 shrink-0"
              aria-label="Copy the path of the file"
              @click="copyPath(shownChange.path)"
            >
              <component
                :is="pathCopied ? Check : Copy"
                class="size-3.5"
              />
            </Button>
          </Hint>
          <Hint
            v-if="commentable && !writingFileComment"
            label="Comment on this file"
          >
            <Button
              size="icon"
              variant="ghost"
              class="size-6 shrink-0"
              aria-label="Comment on this file"
              @click="writingFileComment = true"
            >
              <MessageSquarePlus class="size-3.5" />
            </Button>
          </Hint>
          <Hint
            v-if="fileUrl"
            label="Open the file on the forge"
          >
            <Button
              as="a"
              size="icon"
              variant="ghost"
              class="size-6 shrink-0"
              :href="fileUrl"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open the file on the forge"
            >
              <ExternalLink class="size-3.5" />
            </Button>
          </Hint>
        </template>
        <span
          v-if="viewedError"
          class="max-w-64 shrink truncate text-xs text-destructive"
          :title="viewedError"
        >{{ viewedError }}</span>
        <label
          v-if="file && whole?.files.some(entry => entry.path === file)"
          class="flex shrink-0 items-center gap-1.5 text-xs"
        >
          <Checkbox
            :model-value="viewed.has(file)"
            @update:model-value="value => file && markViewed(file, value === true)"
          />
          Viewed
        </label>
      </template>
      <template #diff-top>
        <section
          v-if="file && target === null && (fileThreads.length || writingFileComment)"
          class="max-h-72 shrink-0 space-y-2 overflow-y-auto border-b p-2"
          aria-label="Comments on the file"
        >
          <ForgeThread
            v-for="discussion in fileThreads"
            :key="discussion.id"
            :discussion="discussion"
            :base-url="context?.baseUrl ?? ''"
            :media="forgeItemsStore.timelineOf(forgeKey, number)?.media ?? {}"
            in-diff
          />
          <div
            v-if="writingFileComment"
            class="rounded-lg border bg-card p-2"
          >
            <p class="mb-1 text-xs text-muted-foreground">
              Comment on the whole file
            </p>
            <ForgeComposer
              :submit-label="reviewOnly ? undefined : 'Add comment now'"
              :review-label="detail?.pullRequest?.reviewing ? 'Add to review' : 'Start a review'"
              placeholder="Comment on the file, in Markdown"
              :draft-slot="fileCommentSlot"
              :state-key="`${forgeKey}#${number}:${fileCommentSlot}`"
              cancellable
              :send="commentFile"
              @cancel="writingFileComment = false"
              @sent="writingFileComment = false"
            />
          </div>
        </section>
      </template>
    </GitChangeColumns>
    <template
      v-for="discussion in threads"
      :key="discussion.id"
    >
      <Teleport
        v-if="zones[discussion.id]"
        :to="zones[discussion.id]"
      >
        <ForgeThread
          :discussion="discussion"
          :base-url="context?.baseUrl ?? ''"
          :media="forgeItemsStore.timelineOf(forgeKey, number)?.media ?? {}"
          in-diff
        />
      </Teleport>
    </template>
    <Teleport
      v-if="draft && zones.draft"
      :to="zones.draft"
    >
      <div class="rounded-lg border bg-card p-2 shadow-sm">
        <p class="mb-1 text-xs text-muted-foreground">
          Comment on {{ draft.target.start ? `lines ${draft.target.start.line} to ${draft.target.end.line}` : `line ${draft.target.end.line}` }}
          {{ draft.target.side === "old" ? "of the code removed" : "" }}
        </p>
        <ForgeComposer
          :submit-label="reviewOnly ? undefined : 'Add comment now'"
          :review-label="detail?.pullRequest?.reviewing ? 'Add to review' : 'Start a review'"
          :suggestion="draft.target.side === 'new' ? suggestionOf(draft.target) : undefined"
          placeholder="Comment on the code, in Markdown"
          draft-slot="code"
          :state-key="`${forgeKey}#${number}:code`"
          cancellable
          :send="comment"
          @cancel="writeAt(null)"
          @sent="writeAt(null)"
        />
      </div>
    </Teleport>
  </div>
</template>

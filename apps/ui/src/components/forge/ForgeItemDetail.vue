<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, provide, reactive, ref, useTemplateRef, watch } from 'vue'
import { type RouteLocationRaw, RouterLink, useRoute, useRouter } from 'vue-router'
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { useEventListener, useIntervalFn, useLocalStorage, useMutationObserver } from '@vueuse/core'
import { ArrowDownWideNarrow, ArrowLeft, ArrowUpNarrowWide, ChevronDown, ChevronUp, CircleCheck, FileCheck, FilePen, GitPullRequest, GitPullRequestClosed, GitPullRequestCreate, LoaderCircle, Lock, MessagesSquare, Pencil, RotateCcw } from '@lucide/vue'
import LoadingRows from '@/components/LoadingRows.vue'
import type { ForgeAction, ForgeChangesTarget, ForgeEntry, ForgeItemsPayload, ForgeKind, ForgeTimelineEvent, IntegrationDefinition } from '@appsys-sas/devtool-shared'
import { forgeChangesTargetName, forgeChangesTargetOf, forgeEntries } from '@appsys-sas/devtool-shared'
import MarkdownPreview from '@/components/files/MarkdownPreview.vue'
import ForgeChangesView from '@/components/forge/ForgeChangesView.vue'
import ForgeCommitsView from '@/components/forge/ForgeCommitsView.vue'
import ForgeComposer, { type ForgeComposerOptions } from '@/components/forge/ForgeComposer.vue'
import ForgeImageViewer from '@/components/forge/ForgeImageViewer.vue'
import ForgeCodeMenu from '@/components/forge/ForgeCodeMenu.vue'
import ForgeNewPullRequestDialog from '@/components/forge/ForgeNewPullRequestDialog.vue'
import ForgeHoverCard from '@/components/forge/ForgeHoverCard.vue'
import ForgeItemActions from '@/components/forge/ForgeItemActions.vue'
import ForgeItemMenu from '@/components/forge/ForgeItemMenu.vue'
import ForgeItemSidebar from '@/components/forge/ForgeItemSidebar.vue'
import ForgeItemSummary from '@/components/forge/ForgeItemSummary.vue'
import ForgeMergeWidget from '@/components/forge/ForgeMergeWidget.vue'
import ForgePipelines from '@/components/forge/ForgePipelines.vue'
import ForgeReports from '@/components/forge/ForgeReports.vue'
import ForgeReactions from '@/components/forge/ForgeReactions.vue'
import ForgeTimeline from '@/components/forge/ForgeTimeline.vue'
import Hint from '@/components/Hint.vue'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/composables/useConfirm'
import { useForgeAutoRefresh } from '@/composables/useForgeRefresh'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { usePageShortcuts } from '@/composables/usePageShortcuts'
import ShortcutsDialog from '@/components/ShortcutsDialog.vue'
import type { PageShortcut } from '@/lib/page-shortcuts'
import { useRouteQuery } from '@/composables/useRouteQuery'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import type { AgentPlace } from '@/lib/agents'
import { FORGE_CHECK_STATES, type ForgeActivityFilter, forgeFileUrl, forgeItemIcon, forgeItemReference, forgeLink, startForgeAction, withListQuery } from '@/lib/forge'
import { tabRoute } from '@/lib/git-page'
import { TASK_NOT_FOUND, toggleTask } from '@/lib/markdown-tasks'
import { pendingDiscussion } from '@/lib/forge-pending'
import { FORGE_ITEM_CONTEXT, type ForgeItemContext } from '@/lib/forge-context'
import forgeItemsStore from '@/stores/forge-items'
import forgeListsStore from '@/stores/forge-lists'
import gitStore, { forgeChangesKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  integration: IntegrationDefinition
  /** The section or project declaring the integration, where the agents work. */
  place: AgentPlace
  /** The items, as last read. */
  state: ForgeItemsPayload
  /** The key of the items of the integration. */
  forgeKey: string
  /** The page of the list of the items. */
  listRoute: RouteLocationRaw
  /** The number of the item shown. */
  number: number
}>()

/** The choices of what the activity shows. */
const ACTIVITY_FILTERS: { value: ForgeActivityFilter, label: string }[] = [
  { value: 'all', label: 'All activity' },
  { value: 'comments', label: 'Comments' },
  { value: 'history', label: 'History' }
]

/** What the activity shows and in which order, kept between visits. */
const activity = useLocalStorage<ForgeActivityFilter>('devtool-forge-activity', 'all')
const newestFirst = useLocalStorage('devtool-forge-newest-first', true)

/** How far from the bar of the activity a thread counts as below or above it, in pixels. */
const THREAD_MARGIN = 24
/** The space kept between the bar of the activity and a thread reached, in pixels. */
const THREAD_GAP = 8
/** How long a thread reached stays framed, in milliseconds. */
const THREAD_FRAME_MS = 1500

/** The class of the triggers of the tabs of the page. */
const TAB_CLASS = 'flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground data-[state=active]:border-foreground data-[state=active]:text-foreground'

const route = useRoute()
const router = useRouter()
const alone = computed(() => forgeListsStore.itemOf(props.forgeKey, props.number))
const entry = computed((): ForgeEntry | null => {
  const read = alone.value
  if (read?.item) {
    return read.kind === 'pullRequests' && 'branch' in read.item ? { kind: 'pullRequests', item: read.item } : { kind: 'issues', item: read.item }
  }
  const listed = Object.values(forgeListsStore.views.value).flatMap(view => view.entries)
  return [...forgeEntries(props.state), ...listed].find(item => item.item.number === props.number) ?? null
})
const backRoute = computed(() => withListQuery(props.listRoute, route.query))
const detail = computed(() => alone.value?.detail ?? null)
const provider = computed(() => props.integration.provider?.name ?? null)
const forgeLabel = computed(() => props.integration.provider?.label ?? 'the forge')
const reference = computed(() => forgeItemReference(provider.value, props.integration.type === 'issues' ? 'issues' : 'pullRequests', props.number))

watch([() => props.forgeKey, () => props.number, wsStore.ready], ([integration, number, ready]) => {
  if (ready) {
    forgeListsStore.readItem(integration, number)
  }
}, { immediate: true })
useForgeAutoRefresh(() => props.forgeKey, () => (props.integration.type === 'issues' ? 'issues' : 'pullRequests'), () => forgeListsStore.readItem(props.forgeKey, props.number))
const icon = computed(() => (entry.value ? forgeItemIcon(entry.value) : null))
const timeline = computed(() => forgeItemsStore.timelineOf(props.forgeKey, props.number))
/** The comments waiting in the review of the person that the discussions of the timeline do not hold, none until it is read. */
const pending = computed(() => {
  if (!timeline.value) {
    return []
  }
  const shown = new Set(timeline.value.events
    .flatMap(event => (event.type === 'discussion' ? [event.discussion] : event.type === 'review' ? event.discussions : []))
    .flatMap(discussion => discussion.notes.map(note => note.id)))
  return (detail.value?.pullRequest?.pending ?? []).filter(comment => !shown.has(comment.id))
})
/** The events of the timeline, followed by the comments about the item waiting in the review of the person. */
const shownEvents = computed((): ForgeTimelineEvent[] => [
  ...timeline.value?.events ?? [],
  ...pending.value
    .filter(comment => comment.path === null && !comment.reply)
    .map((comment): ForgeTimelineEvent => ({ type: 'discussion', actor: comment.author, createdAt: '', discussion: pendingDiscussion(comment) }))
])
const loadingPrevious = ref(false)
const pullRequest = computed(() => (entry.value?.kind === 'pullRequests' ? entry.value.item : null))
/** The tabs of a pull request, the conversation being the one shown when the address names none. */
const TABS = ['conversation', 'commits', 'files', 'pipelines', 'reports'] as const
const shownTab = useRouteQuery('show', 'push')
/** Whether the forge compares the reports of a pull request with its target branch in a tab of their own. */
const hasReports = computed(() => provider.value === 'gitlab')
const tab = computed<typeof TABS[number]>({
  get: () => TABS.find(name => name === shownTab.value && (name !== 'reports' || hasReports.value)) ?? 'conversation',
  set: value => {
    shownTab.value = value === 'conversation' ? null : value
  }
})
const wholeChanges = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, null)] ?? null)
const fileCount = computed(() => (wholeChanges.value && !wholeChanges.value.error ? wholeChanges.value.files.length : null))
const commitCount = computed(() => (wholeChanges.value && !wholeChanges.value.error ? wholeChanges.value.commits.length : null))
const pipelineCount = computed(() => {
  const read = forgeListsStore.pipelinesOf(props.forgeKey, props.number)
  return read?.pipelines.length ? `${read.pipelines.length}${read.more ? '+' : ''}` : read && !read.error ? '0' : null
})
const checks = computed(() => detail.value?.pullRequest?.checks ?? null)

/** Whether the last pipeline of the pull request runs, its reports then still to come. */
const reportsRunning = computed(() => forgeListsStore.reportsOf(props.forgeKey, props.number)?.reports?.pipeline?.running === true)

/** How many reports the last pipeline made, null while it runs, when none ran or when it made none. */
const reportCount = computed(() => {
  const read = forgeListsStore.reportsOf(props.forgeKey, props.number)?.reports
  if (!read || !read.pipeline || read.pipeline.running) {
    return null
  }
  const tests = read.tests && (read.tests.total || read.tests.suites.length) ? read.tests : null
  const count = [read.security ?? (read.securityPending ? [] : null), read.codeQuality, tests, read.statusChecks].filter(report => report !== null).length
  return count ? String(count) : null
})

const tabList = useTemplateRef<{ $el: HTMLElement }>('tabList')
watch([tab, () => tabList.value?.$el, commitCount, fileCount, pipelineCount, reportCount, () => checks.value?.state], async () => {
  await nextTick()
  const row = tabList.value?.$el
  const active = row?.querySelector('[data-state="active"]')
  if (!row || !active) {
    return
  }
  const shown = row.getBoundingClientRect()
  const place = active.getBoundingClientRect()
  if (place.right > shown.right) {
    row.scrollLeft += place.right - shown.right
  } else if (place.left < shown.left) {
    row.scrollLeft -= shown.left - place.left
  }
}, { immediate: true })
watch(() => checks.value?.state, (state, before) => {
  if (hasReports.value && before !== undefined && state !== before && wsStore.ready.value) {
    forgeListsStore.readReports(props.forgeKey, props.number)
  }
})

/** How long between two reads of a pull request while its checks run, in milliseconds. */
const RUNNING_CHECKS_EVERY = 10_000

useIntervalFn(() => {
  const state = checks.value?.state
  if ((state === 'running' || state === 'pending') && wsStore.ready.value) {
    forgeListsStore.readItem(props.forgeKey, props.number)
  }
}, RUNNING_CHECKS_EVERY)
/** Which changes of the pull request the Files tab shows, null for the whole pull request. */
const filesTarget = ref<ForgeChangesTarget | null>(null)
/** Which changes the Files tab shows, kept in the address so they are shown again once the page loads. */
const shownChanges = useRouteQuery('changes')
watch(shownChanges, name => {
  const target = name ? forgeChangesTargetOf(name) : null
  if (forgeChangesTargetName(target) !== forgeChangesTargetName(filesTarget.value)) {
    filesTarget.value = target
  }
}, { immediate: true })
watch(filesTarget, target => {
  const name = forgeChangesTargetName(target) || null
  if (shownChanges.value !== name) {
    shownChanges.value = name
  }
})
/** The commit of the pull request the address asks the Files tab to show, opened once the commits are read. */
const shownCommit = useRouteQuery('commit')
watch([shownCommit, wholeChanges], ([sha, changes]) => {
  if (sha && changes) {
    openCommit(sha)
    shownCommit.value = null
  }
}, { immediate: true })
/** The pipeline and the job the Pipelines tab shows, null for the last pipeline and for its jobs. */
const shownPipeline = useRouteQuery('pipeline')
const shownJob = useRouteQuery('job')

/**
 * Shows a job and its log in the Pipelines tab, in the pipeline that holds it.
 * @param id The identifier of the job.
 */
function showJob (id: string): void {
  shownPipeline.value = null
  shownJob.value = id
  tab.value = 'pipelines'
}

/** The report and the pipeline the Reports tab shows, null for the first report and for the last pipeline. */
const shownReport = useRouteQuery('report')
const shownReportPipeline = useRouteQuery('reportPipeline')

/**
 * Shows a report of the last pipeline in the Reports tab.
 * @param report The report.
 */
function showReport (report: 'tests' | 'codeQuality' | 'security'): void {
  if (!hasReports.value) {
    return
  }
  shownReportPipeline.value = null
  shownReport.value = report
  tab.value = 'reports'
}

/** The file of the changes of the pull request the Files tab shows next, its address asking for it. */
const shownFile = useRouteQuery('file')

/** The file a report asked to show, waiting for the changes of the pull request to tell where to show it. */
const askedFile = ref<{ path: string, commit: string | null } | null>(null)

/**
 * Shows a file of the repository: in the Files tab when the pull request changes it, otherwise in the Tree of the
 * repository, or on the forge when git is off for it, at the commit given or at the latest one, once the changes of the
 * pull request are read.
 * @param path The path of the file.
 * @param commit The commit the file is read at, such as that of the pipeline of a report.
 */
function showFile (path: string, commit: string | null): void {
  askedFile.value = { path, commit }
}

watch([askedFile, wholeChanges], ([asked, changes]) => {
  if (!asked || !changes) {
    return
  }
  askedFile.value = null
  if (!changes.error && changes.files.some(entry => entry.path === asked.path)) {
    filesTarget.value = null
    shownFile.value = asked.path
    tab.value = 'files'
    return
  }
  const repository = gitStore.repositoryWithGit(props.forgeKey)
  if (repository) {
    void router.push({ ...tabRoute(repository.id, 'tree'), query: { path: asked.path, ...(asked.commit ? { commit: asked.commit } : {}) } })
    return
  }
  window.open(forgeFileUrl(props.integration.url, provider.value, asked.commit ?? changes.head ?? 'HEAD', asked.path), '_blank', 'noopener,noreferrer')
})
/** The images of the conversation the viewer goes through, and the place of the one it shows, null when closed. */
const images = ref<{ src: string, alt: string }[]>([])
const imageIndex = ref<number | null>(null)
const conversation = useTemplateRef<HTMLElement>('conversation')
/** The column holding the conversation and the sidebar, which scrolls in place of the conversation on narrow windows. */
const conversationPane = useTemplateRef<HTMLElement>('conversationPane')
/** The column of the Commits tab, which scrolls its list. */
const commitsPane = useTemplateRef<HTMLElement>('commitsPane')
useKeptScroll(() => conversation.value, () => `forge-conversation:${props.forgeKey}#${props.number}`)
useKeptScroll(() => conversationPane.value, () => `forge-conversation-pane:${props.forgeKey}#${props.number}`)
useKeptScroll(() => commitsPane.value, () => `forge-commits:${props.forgeKey}#${props.number}`)
/** The image the viewer shows, kept in the address so the viewer opens on it again once the page loads. */
const shownImage = useRouteQuery('image', 'replace')

/**
 * Lists the images of the conversation, which the viewer goes through.
 * @returns The images, in the order of the page.
 */
function conversationImages (): HTMLImageElement[] {
  return [...(conversation.value?.querySelectorAll('.markdown-preview img') ?? [])].filter(found => found instanceof HTMLImageElement)
}

/**
 * Opens the viewer on an image of the conversation, going through all of them.
 * @param all The images of the conversation.
 * @param index The place of the image shown among them.
 */
function openImage (all: HTMLImageElement[], index: number): void {
  images.value = all.map(found => ({ src: found.currentSrc || found.src, alt: found.alt }))
  imageIndex.value = index
}

/**
 * Opens the viewer on the image the address names, once the conversation shows it.
 */
function restoreImage (): void {
  const src = shownImage.value
  if (src === null || imageIndex.value !== null) {
    return
  }
  const all = conversationImages()
  const index = all.findIndex(found => found.src === src || found.currentSrc === src)
  if (index >= 0) {
    openImage(all, index)
  }
}

watch(() => (imageIndex.value === null ? null : images.value[imageIndex.value]?.src ?? null), src => {
  if (shownImage.value !== src) {
    shownImage.value = src
  }
})
watch([shownImage, conversation], restoreImage, { immediate: true, flush: 'post' })
useMutationObserver(conversation, restoreImage, { childList: true, subtree: true })
useEventListener(conversation, 'pointerdown', () => {
  if (imageIndex.value === null && shownImage.value !== null) {
    shownImage.value = null
  }
}, { passive: true })
/** The bar of the activity, which stays at the top of the conversation as it scrolls. */
const activityBar = useTemplateRef<HTMLElement>('activityBar')

/** How many threads of the pull request are not resolved, and how many may be, null when the forge does not tell. */
const openThreads = computed(() => {
  const threads = detail.value?.pullRequest?.threads
  return threads ? { open: threads.resolvable - threads.resolved, total: threads.resolvable } : null
})

/** The thread not resolved shown last by {@link goToThread}, null before any. */
let shownThread: HTMLElement | null = null

/**
 * Shows a thread not resolved of the conversation, framed for a moment: the first, or the one after or before the
 * thread shown last, or, before any, from where the conversation is scrolled; going round at the ends.
 * @param which Which thread.
 */
async function goToThread (which: 'first' | 'next' | 'previous'): Promise<void> {
  tab.value = 'conversation'
  await nextTick()
  const found = [...conversation.value?.querySelectorAll<HTMLElement>('[data-unresolved]') ?? []]
  const last = shownThread ? found.indexOf(shownThread) : -1
  const top = activityBar.value?.getBoundingClientRect().bottom ?? 0
  let shown: HTMLElement | undefined
  if (which === 'first') {
    shown = found[0]
  } else if (last >= 0) {
    shown = found[(last + (which === 'next' ? 1 : found.length - 1)) % found.length]
  } else {
    shown = which === 'next'
      ? found.find(element => element.getBoundingClientRect().top > top + THREAD_MARGIN) ?? found[0]
      : [...found].reverse().find(element => element.getBoundingClientRect().top < top - THREAD_MARGIN) ?? found.at(-1)
  }
  if (!shown) {
    return
  }
  shownThread = shown
  shown.style.scrollMarginTop = `${(activityBar.value?.offsetHeight ?? 0) + THREAD_GAP}px`
  shown.scrollIntoView({ behavior: 'smooth', block: 'start' })
  shown.classList.add('ring-2', 'ring-primary')
  setTimeout(() => shown.classList.remove('ring-2', 'ring-primary'), THREAD_FRAME_MS)
}
const page = useTemplateRef<HTMLElement>('page')
const sidebar = useTemplateRef<InstanceType<typeof ForgeItemSidebar>>('sidebar')
const codeMenu = useTemplateRef<InstanceType<typeof ForgeCodeMenu>>('codeMenu')
const editingTitle = ref(false)
const editingDescription = ref(false)
const title = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

/**
 * Does something to the item shown.
 * @param action What is done.
 * @returns Why the forge refused it or could not be reached, null once done.
 */
function act (action: ForgeAction): Promise<string | null> {
  return forgeListsStore.act(props.forgeKey, props.number, action)
}

const mainComposer = useTemplateRef<InstanceType<typeof ForgeComposer>>('mainComposer')

/**
 * Adds a quote to the comment of the item being written, and moves to it.
 * @param block The Markdown of the quote.
 */
async function quoteInComment (block: string): Promise<void> {
  await mainComposer.value?.append(block)
}

/** How long the message telling what a shortcut did is shown, in milliseconds. */
const NOTICE_MS = 1500

const changes = useTemplateRef<InstanceType<typeof ForgeChangesView>>('changes')
/** Whether the help of the keyboard shortcuts is shown. */
const shortcutsShown = ref(false)
/** A short message telling what a shortcut did, null when none is shown. */
const shortcutNotice = ref<string | null>(null)
/** Whether the diffs show the two sides of a file next to each other, kept as the diffs keep it. */
const sideBySide = useLocalStorage('devtool-git-diff-side-by-side', false)
let noticeTimer: ReturnType<typeof setTimeout> | null = null
onBeforeUnmount(() => {
  if (noticeTimer !== null) {
    clearTimeout(noticeTimer)
  }
})

/**
 * Tells what a shortcut did for a moment.
 * @param text What it did.
 */
function notice (text: string): void {
  shortcutNotice.value = text
  if (noticeTimer !== null) {
    clearTimeout(noticeTimer)
  }
  noticeTimer = setTimeout(() => {
    shortcutNotice.value = null
  }, NOTICE_MS)
}

/**
 * Copies a text, telling it was copied.
 * @param text The text.
 * @param what What the text is, as the message names it.
 */
async function copy (text: string, what: string): Promise<void> {
  await navigator.clipboard.writeText(text).then(() => notice(`Copied the ${what}`), () => notice(`Could not copy the ${what}`))
}

/**
 * Starts a comment quoting the text chosen in the page, or gives the focus to the comment when none is.
 */
async function quoteSelection (): Promise<void> {
  const chosen = window.getSelection()
  const text = chosen && page.value && chosen.anchorNode && page.value.contains(chosen.anchorNode) ? chosen.toString().trim() : ''
  tab.value = 'conversation'
  await nextTick()
  if (text) {
    await quoteInComment(text.split('\n').map(line => `> ${line}`).join('\n'))
  } else {
    await mainComposer.value?.focus()
  }
}

/**
 * Tells whether a part of the sidebar can be edited from where it is shown.
 * @param name The name of the part.
 * @returns Whether its menu is in view.
 */
function editable (name: string): boolean {
  return Boolean(page.value?.querySelector<HTMLElement>(`[data-field="${name}"]`)?.offsetParent)
}

/** The keyboard shortcuts of the page, as the forges give them. */
const shortcuts = computed((): PageShortcut[] => {
  const files = (): boolean => tab.value === 'files'
  return [
    {
      keys: ['?'],
      label: 'Show the keyboard shortcuts',
      group: 'Page',
      run: () => {
        shortcutsShown.value = true
      }
    },
    { keys: ['r'], label: 'Comment, quoting the text chosen', group: 'Page', available: () => detail.value?.permissions.comment === true, run: () => void quoteSelection() },
    {
      keys: ['e'],
      label: 'Edit the description',
      group: 'Page',
      available: () => detail.value?.permissions.update === true,
      run: () => {
        tab.value = 'conversation'
        editingDescription.value = true
      }
    },
    { keys: ['a'], label: 'Change the assignees', group: 'Page', available: () => editable('Assignees'), run: () => sidebar.value?.edit('Assignees') },
    { keys: ['l'], label: 'Change the labels', group: 'Page', available: () => editable('Labels'), run: () => sidebar.value?.edit('Labels') },
    { keys: ['m'], label: 'Change the milestone', group: 'Page', available: () => editable('Milestone'), run: () => sidebar.value?.edit('Milestone') },
    { keys: ['q'], label: 'Ask for a review', group: 'Page', available: () => editable('Reviewers'), run: () => sidebar.value?.edit('Reviewers') },
    { keys: ['n'], label: 'Go to the next unresolved thread', group: 'Page', available: () => Boolean(openThreads.value?.open), run: () => void goToThread('next') },
    { keys: ['p'], label: 'Go to the previous unresolved thread', group: 'Page', available: () => Boolean(openThreads.value?.open), run: () => void goToThread('previous') },
    { keys: ['b'], label: 'Copy the name of the source branch', group: 'Page', available: () => Boolean(pullRequest.value), run: () => void copy(pullRequest.value?.branch ?? '', 'name of the branch') },
    { keys: ['c r'], label: 'Copy the reference', group: 'Page', run: () => void copy(reference.value, 'reference') },
    { keys: [']', 'j'], label: 'Show the next file', group: 'Files', available: files, run: () => changes.value?.moveFile(1) },
    { keys: ['[', 'k'], label: 'Show the previous file', group: 'Files', available: files, run: () => changes.value?.moveFile(-1) },
    { keys: ['t'], label: 'Filter the files', group: 'Files', available: files, run: () => changes.value?.focusFilter() },
    { keys: ['v'], label: 'Mark the file shown, or the files picked, as viewed or not', group: 'Files', available: files, run: () => changes.value?.toggleViewed() },
    {
      keys: ['shift+d'],
      label: 'Show the diffs side by side or inline',
      group: 'Files',
      available: files,
      run: () => {
        sideBySide.value = !sideBySide.value
      }
    }
  ]
})

usePageShortcuts(() => shortcuts.value, page)

/** The identifiers of the code suggestions put aside to be applied together. */
const suggestionBatch = ref<string[]>([])
const batchMessage = ref('')
const applyingBatch = ref(false)
const batchError = ref<string | null>(null)

/**
 * Puts a code suggestion aside to be applied with the others, or takes it back.
 * @param id The identifier of the suggestion.
 */
function toggleSuggestion (id: string): void {
  suggestionBatch.value = suggestionBatch.value.includes(id) ? suggestionBatch.value.filter(entry => entry !== id) : [...suggestionBatch.value, id]
}

/**
 * Applies the suggestions put aside in one commit, emptying the batch once applied.
 */
async function applyBatch (): Promise<void> {
  if (applyingBatch.value || !suggestionBatch.value.length) {
    return
  }
  applyingBatch.value = true
  batchError.value = await act({ type: 'applySuggestions', ids: suggestionBatch.value, message: batchMessage.value.trim() || null })
  applyingBatch.value = false
  if (batchError.value === null) {
    suggestionBatch.value = []
    batchMessage.value = ''
  }
}

const { asked: confirmAsked, open: confirmOpen, confirm, accept: confirmAccept } = useConfirm()

const context: ForgeItemContext = reactive({
  quote: quoteInComment,
  confirm,
  draftOf: (slot: string) => forgeListsStore.localOf(props.forgeKey, props.number)?.drafts[slot] ?? null,
  keepDraft: (slot: string, text: string | null) => forgeListsStore.keepDraft(props.forgeKey, props.number, slot, text),
  suggestionBatch,
  toggleSuggestion,
  act,
  openLink,
  provider,
  forgeKey: computed(() => props.forgeKey),
  kind: computed((): ForgeKind => (props.integration.type === 'issues' ? 'issues' : 'pullRequests')),
  baseUrl: computed(() => props.integration.url),
  permissions: computed(() => detail.value?.permissions ?? null),
  reviewing: computed(() => detail.value?.pullRequest?.reviewing ?? false),
  pending,
  author: computed(() => entry.value?.item.author?.username ?? null)
})
provide(FORGE_ITEM_CONTEXT, context)

/**
 * Asks the person to confirm closing the item.
 * @returns Whether they confirmed.
 */
function confirmClosing (): Promise<boolean> {
  const noun = pullRequest.value ? (provider.value === 'gitlab' ? 'merge request' : 'pull request') : 'issue'
  return confirm({ title: `Close ${noun} ${reference.value}?`, body: `The ${noun} is closed on the forge; it can be reopened.`, confirmLabel: `Close ${noun}` })
}

/** The integration listing the pull requests of the repository of an issue shown in the Git page, null otherwise. */
const pullsKey = computed(() => (route.name === 'git' && props.integration.type === 'issues' ? gitStore.integrationBeside(props.forgeKey, 'pullRequests', 'issues') : null))
/** What a pull request is called on the forge. */
const requestNoun = computed(() => (provider.value === 'gitlab' ? 'merge request' : 'pull request'))
/** The branch the pull request resolving the issue is opened from, until its window closes. */
const requestBranch = ref<string | null>(null)
const requestOpen = ref(false)
/** Whether the branch of the issue is being made on the forge. */
const branching = ref(false)

/**
 * Opens a pull request resolving the issue once the person confirms it: its branch is made on the forge when the issue
 * has none, then the window writing the pull request opens from it.
 */
async function startRequest (): Promise<void> {
  const key = pullsKey.value
  if (!key || branching.value) {
    return
  }
  const confirmed = await confirm({
    title: `Create a ${requestNoun.value} for ${reference.value}?`,
    body: `A branch for the issue is created on the forge from the default branch, unless it has one already; the ${requestNoun.value} is then written before it is opened.`,
    confirmLabel: 'Create the branch',
    safe: true
  })
  if (!confirmed || branching.value) {
    return
  }
  branching.value = true
  const issue = `${props.forgeKey}\0${props.number}`
  const answer = await forgeListsStore.createIssueBranch(props.forgeKey, props.number)
  branching.value = false
  if (issue !== `${props.forgeKey}\0${props.number}`) {
    return
  }
  error.value = answer.error
  if (answer.branch !== null) {
    requestBranch.value = answer.branch
    requestOpen.value = true
  }
}

/**
 * Runs a new pipeline for the pull request, once the person confirms it when its branch comes from a fork, whose code
 * then runs in the project.
 * @returns Why the forge refused it, null once done or when the person did not confirm.
 */
async function runPipeline (): Promise<string | null> {
  const confirmed = !detail.value?.pullRequest?.fromFork || await confirm({
    title: 'Run a pipeline for this fork?',
    body: 'Its jobs run the code of the fork in the project, with the variables and secrets of the project.',
    confirmLabel: 'Run pipeline'
  })
  return confirmed ? act({ type: 'runPipeline' }) : null
}

/**
 * Does something to the item from its header, telling why the forge refused it.
 * @param action What is done.
 */
async function headerAct (action: ForgeAction): Promise<void> {
  if (busy.value || (action.type === 'state' && !action.open && !await confirmClosing())) {
    return
  }
  busy.value = true
  error.value = await act(action)
  busy.value = false
}

/**
 * Writes the new title of the item, the field closed once the forge took it.
 */
async function saveTitle (): Promise<void> {
  const value = title.value.trim()
  if (!value || value === entry.value?.item.title) {
    editingTitle.value = false
    return
  }
  await headerAct({ type: 'title', title: value })
  if (error.value === null) {
    editingTitle.value = false
  }
}

/**
 * Makes the pull request merge into another branch once the person confirms it, then reads its changes again, which
 * are compared with that branch.
 * @param branch The branch.
 */
async function changeBase (branch: string): Promise<void> {
  const current = pullRequest.value?.base
  const confirmed = await confirm({
    title: `Merge ${reference.value} into ${branch}?`,
    body: `The ${requestNoun.value} merges into ${branch} instead of ${current ?? 'its target branch'}; its commits and changes are compared with ${branch}.`,
    confirmLabel: 'Change target branch',
    safe: true
  })
  if (!confirmed) {
    return
  }
  await headerAct({ type: 'base', branch })
  if (error.value === null && wsStore.ready.value) {
    wsStore.forgeChangesRead(props.forgeKey, props.number, null)
    forgeListsStore.readPipelines(props.forgeKey, props.number)
  }
}

/**
 * Opens the field of the title, filled with the title.
 */
function editTitle (): void {
  title.value = entry.value?.item.title ?? ''
  editingTitle.value = true
}

/**
 * Opens the files of a commit of the pull request in the Files tab.
 * @param sha The hash of the commit, whole or its start.
 * @returns Whether the pull request holds the commit.
 */
function openCommit (sha: string): boolean {
  const found = gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, null)]?.commits.find(commit => commit.hash.startsWith(sha))
  const parent = found?.parents[0]
  if (!found || !parent) {
    return false
  }
  filesTarget.value = { type: 'range', from: parent, to: found.hash }
  tab.value = 'files'
  return true
}

/**
 * Checks or unchecks a task of the description, as the description was read, the forge refusing the change when the
 * description changed since.
 * @param index The place of the task among those of the description.
 * @param checked Whether the task is done.
 * @param total How many tasks the description shows.
 * @returns Whether the forge took it.
 */
async function checkTask (index: number, checked: boolean, total: number): Promise<boolean> {
  if (busy.value) {
    return false
  }
  const base = entry.value?.item.body ?? ''
  const body = toggleTask(base, index, checked, total)
  if (body === null) {
    error.value = TASK_NOT_FOUND
    return false
  }
  await headerAct({ type: 'description', body, base })
  return error.value === null
}

/**
 * Shows in the devtool what a click in the conversation leads to: an image in the viewer among the images of the
 * conversation, a commit of the pull request in the Files tab, a pull request or an issue of the repository on its page;
 * any other link opens as it is.
 * @param event The click.
 */
function followLink (event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return
  }
  const target = event.target instanceof Element ? event.target : null
  const picture = target?.closest('.markdown-preview img')
  if (picture instanceof HTMLImageElement) {
    event.preventDefault()
    const all = conversationImages()
    openImage(all, Math.max(0, all.indexOf(picture)))
    return
  }
  const anchor = target?.closest('a')
  if (anchor && showLink(anchor.href)) {
    event.preventDefault()
  }
}

/**
 * Shows in the devtool what a link of the forge leads to: a commit of the pull request in the Files tab, a pull request
 * or an issue of the repository on its page.
 * @param href The address of the link.
 * @returns Whether the devtool shows it, the link then not to be followed.
 */
function showLink (href: string): boolean {
  const link = forgeLink(href, props.integration.url)
  if (!link) {
    return false
  }
  if (link.type === 'commit') {
    if (pullRequest.value && openCommit(link.sha)) {
      return true
    }
    const key = route.name === 'git' ? gitStore.integrationBeside(props.forgeKey, 'pullRequests', props.integration.type === 'issues' ? 'issues' : 'pullRequests') : null
    if (!key) {
      return false
    }
    void showCommitRequest(key, link.sha, href)
    return true
  }
  if (link.type === 'changes') {
    if (!pullRequest.value || (link.number !== null && link.number !== props.number)) {
      return false
    }
    filesTarget.value = link.target
    tab.value = 'files'
    return true
  }
  const kind = props.integration.type === 'issues' ? 'issues' : 'pullRequests'
  if (link.kind === kind && link.number === props.number) {
    if (href.includes('/diffs') || href.includes('/files')) {
      filesTarget.value = null
      tab.value = 'files'
    }
    return true
  }
  if (link.kind === kind) {
    void router.push({ name: route.name ?? undefined, params: { ...route.params, number: String(link.number) } })
    return true
  }
  if (route.name === 'git') {
    void router.push({ name: 'git', params: { ...route.params, tab: link.kind === 'pullRequests' ? 'pulls' : 'issues', number: String(link.number) } })
    return true
  }
  return false
}

/**
 * Shows a commit in the Files tab of the pull request holding it, found on the forge; on the forge when none does.
 * @param key The integration listing the pull requests of the repository.
 * @param sha The hash of the commit, whole or its start.
 * @param href The address of the commit on the forge.
 */
async function showCommitRequest (key: string, sha: string, href: string): Promise<void> {
  const found = await forgeListsStore.commitRequests(key, sha)
  const number = found.numbers[0]
  if (number === undefined) {
    if (!window.open(href, '_blank', 'noopener,noreferrer')) {
      error.value = found.error ?? `No pull request holds the commit ${sha}`
    }
    return
  }
  void router.push({ name: 'git', params: { ...route.params, tab: 'pulls', number: String(number) }, query: { show: 'files', commit: sha } })
}

/**
 * Opens a link of the forge: in the devtool when it shows what it leads to, else in a new window.
 * @param href The address of the link.
 */
function openLink (href: string): void {
  if (!showLink(href)) {
    window.open(href, '_blank', 'noopener,noreferrer')
  }
}

/**
 * Shows a commit of the timeline: its files in the Files tab when the pull request holds it, else as its page on the
 * forge leads.
 * @param sha The hash of the commit, whole or its start.
 */
function openTimelineCommit (sha: string): void {
  openLink(`${props.integration.url.replace(/\/+$/, '')}${provider.value === 'gitlab' ? '/-' : ''}/commit/${sha}`)
}

/**
 * Shows a commit of the repository in its Tree, or as one of the timeline when git is off for the repository.
 * @param sha The hash of the commit.
 */
function openTreeCommit (sha: string): void {
  const repository = gitStore.repositoryWithGit(props.forgeKey)
  if (repository) {
    void router.push({ ...tabRoute(repository.id, 'tree'), query: { commit: sha } })
  } else {
    openTimelineCommit(sha)
  }
}

watch(
  [() => props.forgeKey, () => props.number],
  () => {
    filesTarget.value = shownChanges.value ? forgeChangesTargetOf(shownChanges.value) : null
    editingTitle.value = false
    editingDescription.value = false
    error.value = null
    suggestionBatch.value = []
    batchError.value = null
  },
  { immediate: true }
)
watch(() => context.draftOf('description'), draft => {
  if (draft !== null && detail.value?.permissions.update) {
    editingDescription.value = true
  }
}, { immediate: true })
watch(
  [() => props.forgeKey, () => props.number, wsStore.ready],
  ([integration, number, ready]) => {
    if (ready) {
      wsStore.forgeTimelineRead(integration, number)
      forgeListsStore.readLocal(integration, number)
    }
  },
  { immediate: true }
)
watch(
  [() => props.forgeKey, () => props.number, () => entry.value?.kind === 'pullRequests', wsStore.ready],
  ([integration, number, isPullRequest, ready]) => {
    if (isPullRequest && ready) {
      wsStore.forgeChangesRead(integration, number, null)
      forgeListsStore.readPipelines(integration, number)
      if (hasReports.value) {
        forgeListsStore.readReports(integration, number)
      }
    }
  },
  { immediate: true }
)
watch(timeline, () => {
  loadingPrevious.value = false
})

/**
 * Asks for the events of the timeline before those shown.
 */
function loadPrevious (): void {
  if (timeline.value?.before) {
    loadingPrevious.value = true
    wsStore.forgeTimelineRead(props.forgeKey, props.number, timeline.value.before)
  }
}

/**
 * Writes the new description of the item, refused by the forge when the item no longer has the one it replaces.
 * @param body The description, in Markdown.
 * @param options What the composer sends with it.
 * @param options.base The description it replaces.
 * @returns Why the forge refused it, null once written.
 */
function saveDescription (body: string, { base }: { base: string }): Promise<string | null> {
  return act({ type: 'description', body, base })
}

/**
 * Comments on the item, then closes or reopens it when asked, telling in the header why that failed once the comment
 * is sent.
 * @param body The comment.
 * @param options Whether only the members of the project see it, whether it starts a thread or waits in the review,
 * and whether the item is closed or reopened with it.
 * @returns Why the forge refused the comment, empty when the person did not confirm closing the item, null once sent.
 */
async function comment (body: string, options: ForgeComposerOptions): Promise<string | null> {
  if (options.close && entry.value?.item.state === 'open' && !await confirmClosing()) {
    return ''
  }
  const failed = await act({ type: 'comment', body, internal: options.internal, discussionId: null, thread: options.thread, pending: options.pending, resolve: null })
  if (failed === null && options.close) {
    error.value = await act({ type: 'state', open: entry.value?.item.state !== 'open' })
  }
  return failed
}

/** The words of the button commenting then closing or reopening the item, none when the person cannot. */
const closeLabel = computed(() => {
  const state = entry.value?.item.state
  if (!detail.value?.permissions.close || state === 'merged') {
    return undefined
  }
  const noun = pullRequest.value ? (provider.value === 'gitlab' ? 'merge request' : 'pull request') : 'issue'
  return state === 'open' ? `Comment & close ${noun}` : `Comment & reopen ${noun}`
})
</script>

<template>
  <div
    ref="page"
    class="flex min-h-0 flex-1 flex-col"
  >
    <ForgeHoverCard
      :root="page"
      :forge-key="forgeKey"
      :kind="integration.type === 'issues' ? 'issues' : 'pullRequests'"
      :provider="provider"
      :base-url="integration.url"
    />
    <div
      class="w-full shrink-0 space-y-4 px-4 pt-4"
      :class="!pullRequest && 'pb-3'"
    >
      <div class="flex flex-wrap items-center gap-1.5">
        <Button
          as-child
          size="sm"
          variant="ghost"
          class="gap-1.5"
        >
          <RouterLink :to="backRoute">
            <ArrowLeft class="size-3.5" />
            {{ integration.name }}
          </RouterLink>
        </Button>
        <div
          v-if="entry"
          class="ml-auto flex items-center gap-1.5"
        >
          <ForgeItemActions
            :entry="entry"
            :forge="forgeLabel"
            :actions="integration.agentActions"
            :compact="false"
            @start="(action, agent) => entry && startForgeAction(place, entry, action, agent)"
          />
          <template v-if="detail && entry.item.state !== 'merged'">
            <Hint
              v-if="pullsKey && entry.item.state === 'open' && detail.permissions.createBranch"
              :label="`Create ${requestNoun}`"
            >
              <Button
                size="icon"
                variant="outline"
                class="size-8"
                :aria-label="`Create ${requestNoun}`"
                :disabled="busy || branching"
                @click="startRequest"
              >
                <LoaderCircle
                  v-if="branching"
                  class="size-4 animate-spin"
                />
                <GitPullRequestCreate
                  v-else
                  class="size-4"
                />
              </Button>
            </Hint>
            <Hint
              v-if="pullRequest && entry.item.state === 'open' && detail.permissions.update"
              :label="pullRequest.draft ? 'Mark as ready' : 'Mark as draft'"
            >
              <Button
                size="icon"
                variant="outline"
                class="size-8"
                :aria-label="pullRequest.draft ? 'Mark as ready' : 'Mark as draft'"
                :disabled="busy"
                @click="headerAct({ type: 'draft', draft: !pullRequest.draft })"
              >
                <component
                  :is="pullRequest.draft ? FileCheck : FilePen"
                  class="size-4"
                />
              </Button>
            </Hint>
            <Hint
              v-if="detail.permissions.close"
              :label="entry.item.state === 'open' ? 'Close' : 'Reopen'"
            >
              <Button
                size="icon"
                variant="outline"
                class="size-8"
                :aria-label="entry.item.state === 'open' ? 'Close' : 'Reopen'"
                :disabled="busy"
                @click="headerAct({ type: 'state', open: entry.item.state !== 'open' })"
              >
                <component
                  :is="entry.item.state === 'open' ? (pullRequest ? GitPullRequestClosed : CircleCheck) : (pullRequest ? GitPullRequest : RotateCcw)"
                  class="size-4"
                />
              </Button>
            </Hint>
          </template>
          <ForgeCodeMenu
            v-if="pullRequest"
            ref="codeMenu"
            :forge-key="forgeKey"
            :provider="provider"
            :number="number"
            :branch="pullRequest.branch"
            :head="detail?.pullRequest?.head ?? null"
            :fork="detail?.pullRequest?.fromFork ?? false"
            @error="message => { error = message }"
          />
          <ForgeItemMenu
            :entry="entry"
            :detail="detail"
            @error="message => { error = message }"
          />
        </div>
      </div>
      <p
        v-if="!entry && alone?.error"
        class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
      >
        {{ alone.error }}
      </p>
      <LoadingRows
        v-else-if="!entry && !alone"
        :label="`Reading ${reference}`"
        :rows="3"
      />
      <p
        v-else-if="!entry"
        class="rounded-md border border-dashed p-4 text-sm text-muted-foreground"
      >
        {{ reference }} does not exist.
      </p>
      <header
        v-else
        class="flex items-start gap-3"
      >
        <component
          :is="icon.icon"
          v-if="icon"
          class="mt-1 size-5 shrink-0"
          :class="icon.class"
        />
        <div class="min-w-0 flex-1 space-y-1.5">
          <form
            v-if="editingTitle"
            class="flex items-center gap-2"
            @submit.prevent="saveTitle"
          >
            <input
              v-model="title"
              class="h-8 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-base font-semibold outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              aria-label="Title"
              @keydown.esc="editingTitle = false"
            >
            <Button
              type="submit"
              size="sm"
              class="h-8"
              :disabled="busy"
            >
              Save
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              class="h-8"
              @click="editingTitle = false"
            >
              Cancel
            </Button>
          </form>
          <h1
            v-else
            class="group/title pr-7 text-lg leading-snug font-semibold break-words"
          >
            <span
              v-if="pullRequest?.draft"
              class="text-muted-foreground"
            >Draft: </span>{{ entry.item.title }}<span
              v-if="detail?.permissions.update"
              class="relative inline-block w-0"
            ><button
              type="button"
              class="absolute -top-5 left-1 inline-flex rounded-sm p-1 text-muted-foreground opacity-0 group-hover/title:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
              title="Edit the title"
              aria-label="Edit the title"
              @click="editTitle"
            >
              <Pencil class="size-3.5" />
            </button></span>
          </h1>
          <ForgeItemSummary
            :entry="entry"
            :provider="provider"
            :locked="detail?.locked === true"
            :commits="detail?.pullRequest?.merge.commits ?? null"
            :base-choices="pullRequest && entry.item.state === 'open' && detail?.permissions.update ? forgeKey : null"
            @base="changeBase"
          />
          <p
            v-if="error"
            class="text-xs text-destructive"
          >
            {{ error }}
          </p>
          <p
            v-else-if="alone?.error"
            class="text-xs text-destructive"
          >
            Could not read it again: {{ alone.error }}
          </p>
        </div>
      </header>
      <TabsRoot
        v-if="entry && pullRequest"
        v-model="tab"
      >
        <TabsList
          ref="tabList"
          class="flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--border)] [scrollbar-width:none]"
        >
          <TabsTrigger
            value="conversation"
            :class="TAB_CLASS"
          >
            Conversation
            <Hint
              v-if="openThreads?.open"
              :label="`${openThreads.open} unresolved thread${openThreads.open === 1 ? '' : 's'}`"
            >
              <span class="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">{{ openThreads.open }}</span>
            </Hint>
          </TabsTrigger>
          <TabsTrigger
            value="commits"
            :class="TAB_CLASS"
          >
            Commits
            <span
              v-if="commitCount !== null"
              class="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums"
            >{{ commitCount }}</span>
          </TabsTrigger>
          <TabsTrigger
            value="files"
            :class="TAB_CLASS"
          >
            Files
            <span
              v-if="fileCount !== null"
              class="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums"
            >{{ fileCount }}</span>
          </TabsTrigger>
          <TabsTrigger
            value="pipelines"
            :class="TAB_CLASS"
          >
            {{ provider === "github" ? "Checks" : "Pipelines" }}
            <span
              v-if="pipelineCount !== null"
              class="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums"
            >{{ pipelineCount }}</span>
            <component
              :is="FORGE_CHECK_STATES[checks.state].icon"
              v-if="checks"
              class="size-3.5"
              :class="FORGE_CHECK_STATES[checks.state].class"
            />
          </TabsTrigger>
          <TabsTrigger
            v-if="hasReports"
            value="reports"
            :class="TAB_CLASS"
          >
            Reports
            <Hint
              v-if="reportsRunning"
              label="The pipeline runs: its reports come once it ends"
            >
              <LoaderCircle class="size-3.5 animate-spin text-muted-foreground" />
            </Hint>
            <span
              v-else-if="reportCount !== null"
              class="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums"
            >{{ reportCount }}</span>
          </TabsTrigger>
        </TabsList>
      </TabsRoot>
    </div>
    <div
      v-if="entry && pullRequest && tab === 'commits'"
      ref="commitsPane"
      class="min-h-0 flex-1 overflow-auto p-4"
    >
      <ForgeCommitsView
        :forge-key="forgeKey"
        :number="number"
        @browse="openCommit"
      />
    </div>
    <div
      v-else-if="entry && pullRequest && tab === 'files'"
      class="flex min-h-0 flex-1 flex-col p-4"
    >
      <ForgeChangesView
        ref="changes"
        v-model:target="filesTarget"
        :forge-key="forgeKey"
        :number="number"
      />
    </div>
    <div
      v-else-if="entry && pullRequest && tab === 'pipelines'"
      class="flex min-h-0 flex-1 flex-col p-4"
    >
      <ForgePipelines
        v-model:pipeline-id="shownPipeline"
        v-model:job="shownJob"
        :forge-key="forgeKey"
        :target="number"
        :forge="forgeLabel"
        :provider="provider"
        :operable="detail?.permissions.pipelines ?? false"
        :act="act"
        :run="provider === 'gitlab' && detail?.permissions.pipelines ? runPipeline : undefined"
      />
    </div>
    <div
      v-else-if="entry && pullRequest && tab === 'reports'"
      class="flex min-h-0 flex-1 flex-col p-4"
    >
      <ForgeReports
        :forge-key="forgeKey"
        :number="number"
        @pipelines="tab = 'pipelines'"
        @file="showFile"
      />
    </div>
    <div
      v-else-if="entry"
      ref="conversationPane"
      class="flex min-h-0 flex-1 flex-col overflow-auto xl:flex-row xl:overflow-hidden"
    >
      <ForgeImageViewer
        v-model="imageIndex"
        :images="images"
      />
      <div
        ref="conversation"
        class="min-w-0 shrink-0 p-4 xl:min-h-0 xl:flex-1 xl:overflow-auto xl:pt-0"
        @click="followLink"
      >
        <div class="space-y-4 xl:pt-4">
          <section
            class="group/description relative rounded-lg border bg-card"
          >
            <Button
              v-if="detail?.permissions.update && !editingDescription"
              size="icon"
              variant="outline"
              class="absolute top-2 right-2 size-7 opacity-0 group-hover/description:opacity-100 focus-visible:opacity-100"
              title="Edit the description"
              aria-label="Edit the description"
              @click="editingDescription = true"
            >
              <Pencil class="size-3.5" />
            </Button>
            <ForgeComposer
              v-if="editingDescription"
              class="p-3"
              submit-label="Save"
              placeholder="Describe it, in Markdown"
              :initial="entry.item.body"
              draft-slot="description"
              :state-key="`${forgeKey}#${number}:description`"
              cancellable
              :send="saveDescription"
              @cancel="editingDescription = false"
              @sent="editingDescription = false"
            />
            <MarkdownPreview
              v-else-if="entry.item.body.trim()"
              :source="entry.item.body"
              :html="detail?.html || undefined"
              :base-url="integration.url"
              :media="detail?.media"
              :check="detail?.permissions.update ? checkTask : undefined"
            />
            <p
              v-else
              class="px-6 py-4 text-sm text-muted-foreground"
            >
              No description.
            </p>
            <ForgeReactions
              v-if="detail"
              class="border-t px-6 py-3"
              :reactions="detail.reactions"
              :subject-id="detail.id"
              :allowed="detail.permissions.react"
              full
            />
          </section>
          <ForgeMergeWidget
            v-if="pullRequest && detail?.pullRequest"
            :item="pullRequest"
            :detail="detail.pullRequest"
            :permissions="detail.permissions"
            @pipelines="tab = 'pipelines'"
            @job="showJob"
            @reports="showReport"
            @conflicts="codeMenu?.resolveConflicts(pullRequest.base)"
            @commit="openTreeCommit"
            @threads="goToThread('first')"
            @reviewers="sidebar?.edit('Reviewers')"
          />
          <section class="flex flex-col gap-3">
            <div
              ref="activityBar"
              class="sticky top-0 z-10 -mx-4 space-y-2 bg-background px-4 py-2"
            >
              <div class="@container flex flex-wrap items-center gap-2">
                <h2 class="text-sm font-semibold">
                  Activity
                </h2>
                <div
                  v-if="openThreads && openThreads.total"
                  class="flex items-center gap-1 text-xs text-muted-foreground"
                >
                  <template v-if="openThreads.open">
                    <Hint :label="`${openThreads.open} unresolved thread${openThreads.open === 1 ? '' : 's'}`">
                      <span class="flex items-center gap-1 tabular-nums">
                        <MessagesSquare class="size-3.5" />
                        {{ openThreads.open }}<span class="hidden @xl:inline"> unresolved thread{{ openThreads.open === 1 ? "" : "s" }}</span>
                      </span>
                    </Hint>
                    <Hint label="Go to the previous unresolved thread">
                      <Button
                        size="icon"
                        variant="ghost"
                        class="size-6"
                        aria-label="Go to the previous unresolved thread"
                        @click="goToThread('previous')"
                      >
                        <ChevronUp class="size-3.5" />
                      </Button>
                    </Hint>
                    <Hint label="Go to the next unresolved thread">
                      <Button
                        size="icon"
                        variant="ghost"
                        class="size-6"
                        aria-label="Go to the next unresolved thread"
                        @click="goToThread('next')"
                      >
                        <ChevronDown class="size-3.5" />
                      </Button>
                    </Hint>
                  </template>
                  <template v-else>
                    <CircleCheck class="size-3.5 text-emerald-600" />
                    All threads resolved
                  </template>
                </div>
                <div class="ml-auto flex items-center gap-2">
                  <div
                    class="flex overflow-hidden rounded-md border text-xs"
                    role="radiogroup"
                    aria-label="Activity shown"
                  >
                    <button
                      v-for="choice in ACTIVITY_FILTERS"
                      :key="choice.value"
                      type="button"
                      role="radio"
                      :aria-checked="activity === choice.value"
                      class="px-2.5 py-1 not-first:border-l"
                      :class="activity === choice.value ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/50'"
                      @click="activity = choice.value"
                    >
                      {{ choice.label }}
                    </button>
                  </div>
                  <Button
                    size="icon"
                    variant="outline"
                    class="size-7"
                    :title="newestFirst ? 'Newest first: show the oldest first' : 'Oldest first: show the newest first'"
                    :aria-label="newestFirst ? 'Show the oldest first' : 'Show the newest first'"
                    @click="newestFirst = !newestFirst"
                  >
                    <component
                      :is="newestFirst ? ArrowDownWideNarrow : ArrowUpNarrowWide"
                      class="size-3.5"
                    />
                  </Button>
                </div>
              </div>
              <form
                v-if="suggestionBatch.length"
                class="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm shadow-sm"
                @submit.prevent="applyBatch"
              >
                <span class="font-medium">{{ suggestionBatch.length }} suggestion{{ suggestionBatch.length === 1 ? "" : "s" }} in the batch</span>
                <input
                  v-model="batchMessage"
                  class="h-7 min-w-48 flex-1 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
                  placeholder="Commit message, the forge's own when empty"
                  aria-label="Commit message"
                >
                <Button
                  type="submit"
                  size="sm"
                  class="h-7 gap-1.5"
                  :disabled="applyingBatch"
                >
                  <LoaderCircle
                    v-if="applyingBatch"
                    class="size-3.5 animate-spin"
                  />
                  Apply suggestion{{ suggestionBatch.length === 1 ? "" : "s" }}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  class="h-7"
                  :disabled="applyingBatch"
                  @click="suggestionBatch = []"
                >
                  Discard batch
                </Button>
                <p
                  v-if="batchError"
                  class="w-full text-xs text-destructive"
                >
                  {{ batchError }}
                </p>
              </form>
            </div>
            <p
              v-if="detail?.locked"
              class="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
              :class="!newestFirst && 'order-last'"
            >
              <Lock class="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              {{ detail.permissions.comment ? "This conversation is locked: only the members of the project can comment." : "This conversation is locked to the members of the project." }}
            </p>
            <ForgeComposer
              v-if="detail?.permissions.comment"
              ref="mainComposer"
              :class="!newestFirst && 'order-last'"
              submit-label="Comment"
              :internal="provider === 'gitlab' && detail.permissions.internal"
              :threadable="provider === 'gitlab'"
              :close-label="closeLabel"
              :review-label="provider === 'gitlab' && pullRequest ? (context.reviewing ? 'Add to review' : 'Start a review') : undefined"
              draft-slot="comment"
              :state-key="`${forgeKey}#${number}:comment`"
              :send="comment"
            />
            <LoadingRows
              v-if="!timeline"
              label="Reading what happened"
              :rows="5"
              icon
              two-lines
            />
            <p
              v-else-if="timeline.error"
              class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {{ timeline.error }}
            </p>
            <p
              v-else-if="!shownEvents.length && !timeline.before"
              class="text-sm text-muted-foreground"
            >
              Nothing happened yet.
            </p>
            <ForgeTimeline
              v-else
              :events="shownEvents"
              :remaining="timeline.before ? timeline.remaining : 0"
              :loading="loadingPrevious"
              :base-url="integration.url"
              :media="timeline.media"
              :filter="activity"
              :newest-first="newestFirst"
              @load-previous="loadPrevious"
              @open-commit="openTimelineCommit"
            />
          </section>
        </div>
      </div>
      <ForgeItemSidebar
        ref="sidebar"
        class="shrink-0 border-t p-4 xl:w-64 xl:overflow-y-auto xl:border-t-0 xl:border-l"
        :entry="entry"
        :forge-key="forgeKey"
        :detail="detail"
      />
    </div>
    <ForgeNewPullRequestDialog
      v-if="pullsKey"
      v-model:open="requestOpen"
      :pulls-key="pullsKey"
      :provider="provider"
      :base-url="integration.url"
      :initial-source="requestBranch"
      @open="pullRequest => openLink(pullRequest.url)"
    />
    <ShortcutsDialog
      v-model:open="shortcutsShown"
      :shortcuts="shortcuts.filter(shortcut => shortcut.available?.() ?? true)"
    />
    <Transition
      enter-from-class="opacity-0"
      leave-to-class="opacity-0"
      enter-active-class="transition-opacity"
      leave-active-class="transition-opacity"
    >
      <p
        v-if="shortcutNotice"
        role="status"
        class="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md border bg-popover px-3 py-1.5 text-sm text-popover-foreground shadow-md"
      >
        {{ shortcutNotice }}
      </p>
    </Transition>
    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="confirmAsked?.title ?? ''"
      :confirm-label="confirmAsked?.confirmLabel ?? ''"
      :safe="confirmAsked?.safe"
      @confirm="confirmAccept"
    >
      {{ confirmAsked?.body }}
    </ConfirmDialog>
  </div>
</template>

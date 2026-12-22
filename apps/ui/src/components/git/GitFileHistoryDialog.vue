<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { DialogClose, DialogContent, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { Copy, GitCommitHorizontal, History, RotateCcw, ScanText, X } from '@lucide/vue'
import type { GitAvatar, GitDiffTarget, GitFileHistoryCommit } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import GitBlameDialog from '@/components/git/GitBlameDialog.vue'
import GitDiffView from '@/components/git/GitDiffView.vue'
import GitRefusal from '@/components/git/GitRefusal.vue'
import { Button } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useDiffPrefetch } from '@/composables/useDiffPrefetch'
import { useGitAvatars } from '@/composables/useGitAvatars'
import { useRouteQuery } from '@/composables/useRouteQuery'
import type { FileHistoryRequest } from '@/lib/file-history'
import { commitDate, shortHash } from '@/lib/git'
import { cn } from '@/lib/utils'
import gitStore, { diffKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The file whose history is shown. */
  request: FileHistoryRequest
}>()

const open = defineModel<boolean>('open', { required: true })

/** How close to the end of the list, in pixels, the next page is asked for. */
const LOAD_MARGIN_PX = 200

/** What the right side shows of the commit chosen: its changes to the file, the file it gives, or that file against the one on disk. */
type Shown = 'diff' | 'file' | 'disk'
/** What the right side can show, the first shown at first. */
const SHOWN: Shown[] = ['diff', 'file', 'disk']

const router = useRouter()

/** The number of the request of the history shown, the pages of another request being ignored. */
const requestId = ref(0)
/** The hash of the commit chosen. */
const selected = ref<string | null>(null)
const filter = ref('')
const shown = ref<Shown>('diff')
/** The commit chosen, the filter and what the right side shows, kept in the address so they come back once the page loads. */
const selectedQuery = useRouteQuery('historyCommit')
const filterQuery = useRouteQuery('historyFilter')
const shownQuery = useRouteQuery('historyShow')
const list = useTemplateRef<HTMLElement>('list')
const blameOpen = ref(false)
const restoreOpen = ref(false)

/** The pages of the history read for the request shown. */
const pages = computed(() => (gitStore.fileHistory.value?.request === requestId.value ? gitStore.fileHistory.value.pages : []))
const commits = computed<GitFileHistoryCommit[]>(() => pages.value.flatMap(page => page.commits))
const error = computed(() => pages.value.find(page => page.error)?.error ?? null)
/** Where the next page starts, null once the history is read to its end or cannot be read. */
const next = computed(() => (error.value ? null : pages.value.at(-1)?.next ?? null))
/** Whether the history is read to its end. */
const ended = computed(() => pages.value.length > 0 && next.value === null)
/** How many pages were asked for so far, more than read while one is on its way. */
const askedPages = ref(0)
const loading = computed(() => !error.value && askedPages.value > pages.value.length)
/** The commits the filter keeps: by message, author, email or hash. */
const filtered = computed(() => {
  const search = filter.value.trim().toLowerCase()
  return search ? commits.value.filter(entry => [entry.subject, entry.author, entry.email, entry.hash].some(text => text.toLowerCase().includes(search))) : commits.value
})
const commit = computed(() => commits.value.find(entry => entry.hash === selected.value) ?? null)
/** The authors as the forge of the repository knows them, the initials drawn for one without a picture. */
const authorAvatars = useGitAvatars(() => props.request.repository)
watch(filtered, entries => {
  authorAvatars.want(entries.map(entry => ({ email: entry.email, name: entry.author })))
}, { immediate: true })
/**
 * Gives the author of a commit as the forge knows them.
 * @param entry The commit.
 * @returns The picture and username, undefined while they are not read.
 */
function authorOf (entry: GitFileHistoryCommit): GitAvatar | undefined {
  return authorAvatars.avatars.value[entry.email.toLowerCase()]
}
/** The checkout the versions are compared with and brought back to, the main working tree unless one is given. */
const checkout = computed(() => {
  const checkouts = gitStore.repositories.value?.find(entry => entry.id === props.request.repository)?.checkouts ?? []
  return checkouts.find(entry => (props.request.checkout === null ? entry.main : entry.path === props.request.checkout)) ?? null
})
/** Why the file on disk cannot be compared with the version of the commit chosen, null when it can. */
const diskRefusal = computed(() => (!checkout.value ? 'No checkout of the repository to compare with' : commit.value?.status === 'D' ? 'The commit deletes the file' : null))
/** Why the file cannot be brought back as the commit chosen holds it, null when it can. */
const restoreRefusal = computed(() => {
  if (!checkout.value || !commit.value) {
    return 'No checkout of the repository to bring the file back to'
  }
  if (commit.value.status === 'D') {
    return 'The commit deletes the file'
  }
  return commit.value.path === props.request.path ? null : `The file was at ${commit.value.path} then`
})
/** Whether bringing the file back loses its changes in the checkout. */
const overwritten = computed(() => checkout.value?.changes.some(change => change.path === props.request.path) ?? false)

/**
 * Gives the changes a commit made to the file.
 * @param entry The commit.
 * @returns The diff.
 */
function commitTarget (entry: GitFileHistoryCommit): GitDiffTarget {
  return { repository: props.request.repository, base: null, tip: entry.hash, path: entry.path }
}

/**
 * Gives the file a commit holds against the one on disk in the checkout, null when the commit deletes it or no
 * checkout is there.
 * @param entry The commit.
 * @returns The diff.
 */
function diskTarget (entry: GitFileHistoryCommit): GitDiffTarget | null {
  return checkout.value && entry.status !== 'D' ? { repository: props.request.repository, worktree: checkout.value.path, commit: entry.hash, from: entry.path, path: props.request.path } : null
}

/** The diff the right side reads for what it shows, null before a commit is chosen. */
const target = computed<GitDiffTarget | null>(() => (commit.value ? (shown.value === 'disk' ? diskTarget(commit.value) : null) ?? commitTarget(commit.value) : null))
const diff = computed(() => (target.value ? gitStore.diffs.value[diffKey(target.value)] ?? null : null))
useDiffPrefetch(() => (shown.value === 'disk' ? [] : filtered.value.map(commitTarget)), () => target.value)
/**
 * What the editor shows: the diff read, or, for the file, the version the commit gives on both sides, so that the
 * same editor shows it with no change marked.
 */
const content = computed(() => {
  const read = diff.value?.content ?? null
  return shown.value === 'file' && read?.kind === 'text' ? { kind: 'text' as const, before: read.after, after: read.after } : read
})

/**
 * Asks for the next page of the history, from where the pages read end.
 */
function loadMore (): void {
  const after = next.value
  if (!after || loading.value) {
    return
  }
  askedPages.value = pages.value.length + 1
  wsStore.gitFileHistoryRead(props.request.repository, requestId.value, props.request.start, props.request.path, after)
}

/**
 * Asks for the next page once the list is scrolled close to its end.
 */
function onScroll (): void {
  const element = list.value
  if (element && element.scrollTop + element.clientHeight >= element.scrollHeight - LOAD_MARGIN_PX) {
    loadMore()
  }
}

/**
 * Chooses the commit before or after the one chosen, among those the filter keeps.
 * @param step -1 for the newer one, 1 for the older one.
 */
function move (step: -1 | 1): void {
  const index = filtered.value.findIndex(entry => entry.hash === selected.value)
  const next = filtered.value[Math.min(Math.max(index + step, 0), filtered.value.length - 1)]
  if (next) {
    selected.value = next.hash
    list.value?.querySelector(`[data-commit="${next.hash}"]`)?.scrollIntoView({ block: 'nearest' })
  }
}

/**
 * Tells what a commit did to the file, in a few words.
 * @param entry The commit.
 * @returns The words.
 */
function change (entry: GitFileHistoryCommit): string {
  if (entry.status === 'A') {
    return 'added'
  }
  if (entry.status === 'D') {
    return 'deleted'
  }
  if (entry.status === 'R' || entry.status === 'C') {
    return entry.status === 'R' ? 'renamed' : 'copied'
  }
  if (entry.additions === null) {
    return entry.parents.length > 1 ? 'merge' : 'binary'
  }
  return `+${entry.additions} −${entry.deletions ?? 0}`
}

/**
 * Shows the commit chosen in the whole history of the repository, the window closed.
 */
function showInTree (): void {
  if (!commit.value) {
    return
  }
  open.value = false
  void router.push({ name: 'git', params: { repository: props.request.repository, tab: 'tree' }, query: { commit: commit.value.hash } })
}

/**
 * Copies the whole hash of the commit chosen.
 */
function copyHash (): void {
  if (commit.value) {
    void navigator.clipboard.writeText(commit.value.hash)
  }
}

/**
 * Brings the file back on disk in the checkout as the commit chosen holds it.
 */
function restore (): void {
  const chosen = commit.value
  if (!chosen || !checkout.value || restoreRefusal.value) {
    return
  }
  gitStore.forgetResult(props.request.repository, checkout.value.path)
  wsStore.gitRun({ repository: props.request.repository, checkout: checkout.value.path, action: 'restoreFile', commit: chosen.hash, path: props.request.path, overwrite: overwritten.value })
}

watch([open, () => props.request], ([shownNow]) => {
  if (!shownNow) {
    gitStore.askFileHistory(null)
    for (const query of [selectedQuery, filterQuery, shownQuery]) {
      if (query.value !== null) {
        query.value = null
      }
    }
    return
  }
  requestId.value += 1
  selected.value = selectedQuery.value
  filter.value = filterQuery.value ?? ''
  shown.value = SHOWN.find(entry => entry === shownQuery.value) ?? SHOWN[0]
  askedPages.value = 1
  gitStore.askFileHistory(requestId.value)
  wsStore.gitFileHistoryRead(props.request.repository, requestId.value, props.request.start, props.request.path, null)
}, { immediate: true })
watch([selected, filter, shown], ([hash, text, mode]) => {
  if (!open.value) {
    return
  }
  if (selectedQuery.value !== hash) {
    selectedQuery.value = hash
  }
  if (filterQuery.value !== (text || null)) {
    filterQuery.value = text || null
  }
  const shownName = mode === SHOWN[0] ? null : mode
  if (shownQuery.value !== shownName) {
    shownQuery.value = shownName
  }
})
watch([diskRefusal, () => gitStore.repositories.value !== null], ([refusal, read]) => {
  if (read && refusal !== null && shown.value === 'disk') {
    shown.value = 'diff'
  }
}, { immediate: true })
watch(commits, value => {
  if (!value.length) {
    return
  }
  if (selected.value === null) {
    selected.value = value[0].hash
  } else if (!value.some(entry => entry.hash === selected.value)) {
    if (next.value) {
      loadMore()
    } else {
      selected.value = value[0].hash
    }
  }
})
watch(commit, chosen => {
  const wanted = chosen ? commitTarget(chosen) : null
  if (wanted && !(diffKey(wanted) in gitStore.diffs.value)) {
    wsStore.gitDiffRead(wanted)
  }
}, { immediate: true })
watch([commit, () => checkout.value?.changes, open], ([chosen]) => {
  const disk = chosen && open.value ? diskTarget(chosen) : null
  if (disk) {
    wsStore.gitDiffRead(disk)
  }
}, { immediate: true })
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        :data-forge-key="gitStore.authorsForge(request.repository)"
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 flex h-[calc(100dvh-4rem)] w-[calc(100%-4rem)] max-w-7xl -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-lg border p-4 shadow-lg"
      >
        <div class="flex items-center gap-2">
          <History class="size-4 shrink-0 text-muted-foreground" />
          <DialogTitle class="min-w-0 flex-1 truncate text-sm font-semibold">
            History of the file · <span class="font-mono font-normal">{{ request.path }}</span>
          </DialogTitle>
          <DialogClose
            class="rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="Close"
          >
            <X class="size-4" />
          </DialogClose>
        </div>
        <p
          v-if="pages[0]?.fallback"
          class="text-xs text-muted-foreground"
        >
          The commit asked for is not in the local repository: the history is read from the commit the main folder has checked out.
        </p>
        <GitRefusal
          v-if="checkout"
          :repository="request.repository"
          :checkout="checkout.path"
        />
        <div class="grid min-h-0 flex-1 grid-cols-[22rem_minmax(0,1fr)] gap-3">
          <div class="flex min-h-0 flex-col rounded-md border">
            <div class="border-b p-2">
              <Input
                v-model="filter"
                class="h-7 text-xs"
                placeholder="Filter by message, author or hash"
                aria-label="Filter the commits"
              />
            </div>
            <div
              ref="list"
              class="min-h-0 flex-1 overflow-y-auto outline-none"
              tabindex="0"
              role="listbox"
              aria-label="Commits of the file"
              @scroll.passive="onScroll"
              @keydown.down.prevent="move(1)"
              @keydown.up.prevent="move(-1)"
            >
              <p
                v-if="error"
                class="p-3 text-sm text-destructive"
              >
                {{ error }}
              </p>
              <p
                v-else-if="!pages.length"
                class="p-3 text-sm text-muted-foreground"
              >
                Reading the history…
              </p>
              <p
                v-else-if="!commits.length"
                class="p-3 text-sm text-muted-foreground"
              >
                No commit changes this file.
              </p>
              <button
                v-for="entry in filtered"
                :key="entry.hash"
                type="button"
                role="option"
                tabindex="-1"
                :aria-selected="entry.hash === selected"
                :data-commit="entry.hash"
                :class="cn('flex w-full items-start gap-2 border-b px-2 py-1.5 text-left outline-none hover:bg-accent/60', entry.hash === selected && 'bg-accent')"
                @click="selected = entry.hash; list?.focus()"
              >
                <GitAuthorAvatar
                  :name="entry.author"
                  :email="entry.email"
                  :url="authorOf(entry)?.url ?? null"
                  :size="18"
                  :data-forge-user="authorOf(entry)?.username"
                />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-xs">{{ entry.subject }}</span>
                  <span class="block truncate text-[11px] text-muted-foreground"><span :data-forge-user="authorOf(entry)?.username">{{ entry.author }}</span> · {{ commitDate(entry) }}</span>
                  <span
                    v-if="entry.path !== request.path"
                    class="block truncate font-mono text-[11px] text-amber-600 dark:text-amber-400"
                  >{{ entry.from ? `${entry.from} → ${entry.path}` : entry.path }}</span>
                </span>
                <span class="shrink-0 text-right text-[11px]">
                  <span class="block font-mono text-muted-foreground">{{ shortHash(entry.hash) }}</span>
                  <span class="block text-muted-foreground">{{ change(entry) }}</span>
                </span>
              </button>
              <p
                v-if="loading"
                class="p-2 text-center text-xs text-muted-foreground"
              >
                Reading more commits…
              </p>
              <button
                v-else-if="!ended && commits.length"
                type="button"
                class="w-full p-2 text-center text-xs text-muted-foreground hover:text-foreground"
                @click="loadMore"
              >
                Read more commits
              </button>
            </div>
          </div>
          <div class="flex min-h-0 min-w-0 flex-col gap-2">
            <template v-if="commit">
              <div class="surface shrink-0 rounded-md border px-3 py-2">
                <p class="truncate text-sm font-medium">
                  {{ commit.subject }}
                </p>
                <p class="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span class="font-mono text-primary">{{ shortHash(commit.hash) }}</span>
                  <span :data-forge-user="authorOf(commit)?.username">{{ commit.author }}</span>
                  <span>{{ commitDate(commit) }}</span>
                  <span class="font-mono">{{ commit.path }}</span>
                </p>
                <div class="mt-2 flex flex-wrap items-center gap-1.5">
                  <div
                    class="flex h-7 items-center gap-0.5 rounded-md border p-0.5"
                    role="tablist"
                    aria-label="What is shown of the commit"
                  >
                    <button
                      v-for="entry in [{ value: 'diff', label: 'Diff' }, { value: 'file', label: 'File' }, { value: 'disk', label: 'Against the working copy' }] as const"
                      :key="entry.value"
                      type="button"
                      role="tab"
                      :aria-selected="shown === entry.value"
                      :disabled="entry.value === 'disk' && diskRefusal !== null"
                      :title="entry.value === 'disk' && diskRefusal ? diskRefusal : undefined"
                      :class="cn('h-full rounded px-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50', shown === entry.value && 'bg-accent text-foreground')"
                      @click="shown = entry.value"
                    >
                      {{ entry.label }}
                    </button>
                  </div>
                  <span class="flex-1" />
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-7 gap-1.5 text-xs"
                    @click="showInTree"
                  >
                    <GitCommitHorizontal class="size-3.5" />
                    Show in Tree
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-7 gap-1.5 text-xs"
                    :disabled="commit.status === 'D'"
                    @click="blameOpen = true"
                  >
                    <ScanText class="size-3.5" />
                    Blame here
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-7 gap-1.5 text-xs"
                    @click="copyHash"
                  >
                    <Copy class="size-3.5" />
                    Copy the hash
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-7 gap-1.5 text-xs"
                    :disabled="restoreRefusal !== null"
                    :title="restoreRefusal ?? undefined"
                    @click="restoreOpen = true"
                  >
                    <RotateCcw class="size-3.5" />
                    Restore this version…
                  </Button>
                </div>
              </div>
              <GitDiffView
                class="min-h-0 flex-1"
                :path="commit.path"
                :draft-key="`${shown}:${commit.hash}:${commit.path}`"
                :content="content"
                :error="diff?.error"
              />
            </template>
            <p
              v-else
              class="text-sm text-muted-foreground"
            >
              Choose a commit to see what it changed in the file.
            </p>
          </div>
        </div>
        <GitBlameDialog
          v-if="commit"
          v-model:open="blameOpen"
          :repository="request.repository"
          :checkout="null"
          :commit="commit.hash"
          :path="blameOpen ? commit.path : null"
        />
        <ConfirmDialog
          v-model:open="restoreOpen"
          title="Restore a version of the file"
          :confirm-label="overwritten ? 'Restore, losing the changes' : 'Restore'"
          @confirm="restore"
        >
          <p>
            <span class="font-mono">{{ request.path }}</span> is written on disk in the checkout as
            <span class="font-mono">{{ commit ? shortHash(commit.hash) : '' }}</span> holds it, its index left as it is.
            <template v-if="overwritten">
              Its changes in the checkout are lost.
            </template>
          </p>
        </ConfirmDialog>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script lang="ts">
/** The parameter of the address naming the commit the dialog shows, absent for the whole range. */
export const SYNC_COMMIT_QUERY = 'checkoutSyncCommit'
/** The parameter of the address naming the file the dialog shows. */
export const SYNC_FILE_QUERY = 'checkoutSyncFile'
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { X } from '@lucide/vue'
import LoadingRows from '@/components/LoadingRows.vue'
import type { GitCheckoutPayload, GitPullMode } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import GitChangeColumns from '@/components/git/GitChangeColumns.vue'
import { Button } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { useRouteQuery } from '@/composables/useRouteQuery'
import { cn } from '@/lib/utils'
import gitStore, { commitFilesKey, diffKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The identifier of the repository. */
  repository: string
  checkout: GitCheckoutPayload
  /** Whether the commits a push sends are shown, else those a pull brings. */
  direction: 'push' | 'pull'
}>()

const emit = defineEmits<{
  close: []
}>()

/** The commit and the file shown, kept in the address so they are shown again once the page loads. */
const commitQuery = useRouteQuery(SYNC_COMMIT_QUERY)
const fileQuery = useRouteQuery(SYNC_FILE_QUERY)
const commit = ref<string | null>(commitQuery.value)
const file = ref<string | null>(fileQuery.value)
const forceOpen = ref(false)
const sync = computed(() => {
  const payload = gitStore.sync.value
  return payload?.repository === props.repository && payload.checkout === props.checkout.path && payload.direction === props.direction ? payload : null
})
/** The range shown: the whole range, or one commit compared with its first parent. */
const range = computed(() => {
  if (!sync.value?.tip) {
    return null
  }
  return commit.value === null ? { base: sync.value.base, tip: sync.value.tip } : { base: null, tip: commit.value }
})
const files = computed(() => (range.value ? gitStore.commitFiles.value[commitFilesKey(props.repository, range.value.base, range.value.tip)] ?? null : null))
const target = computed(() => (range.value && file.value ? { repository: props.repository, base: range.value.base, tip: range.value.tip, path: file.value } : null))
const diff = computed(() => (target.value ? gitStore.diffs.value[diffKey(target.value)] ?? null : null))
const title = computed(() => {
  const count = sync.value?.commits.length ?? 0
  const commits = sync.value ? `${count}${sync.value.more ? '+' : ''} ${count === 1 ? 'commit' : 'commits'}` : 'commits'
  return props.direction === 'push' ? `Push ${commits}` : `Pull ${commits}`
})
const subtitle = computed(() => {
  if (!sync.value) {
    return ''
  }
  if (props.direction === 'pull') {
    return sync.value.fastForward
      ? `From ${sync.value.upstream ?? 'no remote branch'}, as last fetched: a fast-forward brings them`
      : `From ${sync.value.upstream ?? 'no remote branch'}, as last fetched: the branches diverged, rebase or merge them`
  }
  if (!sync.value.upstream) {
    return `To a new branch origin/${sync.value.branch}, followed afterwards`
  }
  return sync.value.upstream.endsWith(`/${sync.value.branch}`) ? `To ${sync.value.upstream}` : `Not to ${sync.value.upstream}, the branch it follows under another name`
})
const action = computed(() => (sync.value?.upstream ? 'Push' : `Push and track origin/${sync.value?.branch ?? ''}`))

gitStore.sync.value = null
watch(wsStore.ready, ready => {
  if (ready) {
    wsStore.gitSyncRead(props.repository, props.checkout.path, props.direction)
  }
}, { immediate: true })
watch(sync, value => {
  if (value && commit.value !== null && !value.commits.some(entry => entry.hash === commit.value)) {
    commit.value = null
  }
})
watch(range, (value, previous) => {
  if (previous && (value?.base !== previous.base || value?.tip !== previous.tip)) {
    file.value = null
  }
  if (value) {
    wsStore.gitCommitFilesRead(props.repository, value.base, value.tip)
  }
}, { immediate: true })
watch(files, value => {
  if (value && !value.files.some(entry => entry.path === file.value)) {
    file.value = value.files[0]?.path ?? null
  }
})
watch(commit, value => {
  if (commitQuery.value !== value) {
    commitQuery.value = value
  }
})
watch(file, value => {
  if (fileQuery.value !== value) {
    fileQuery.value = value
  }
})
watch(target, value => {
  if (value) {
    wsStore.gitDiffRead(value)
  }
})

/**
 * Runs the push, or the pull in the way chosen, its outcome shown on the checkout, and closes the dialog.
 * @param mode How the pull brings the commits, unused for a push.
 */
function run (mode: GitPullMode = 'ff'): void {
  wsStore.gitRun(props.direction === 'push' ? { repository: props.repository, checkout: props.checkout.path, action: 'push' } : { repository: props.repository, checkout: props.checkout.path, action: 'pull', mode })
  emit('close')
}

/**
 * Pushes replacing the remote branch, refused by git when it holds commits not fetched yet, and closes the dialog.
 */
function forcePush (): void {
  wsStore.gitRun({ repository: props.repository, checkout: props.checkout.path, action: 'push', force: true })
  emit('close')
}
</script>

<template>
  <DialogRoot
    :open="true"
    @update:open="value => !value && emit('close')"
  >
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/50" />
      <DialogContent :class="cn('fixed z-50 flex min-h-0 flex-col rounded-lg border bg-background shadow-lg', sync?.commits.length ? 'inset-6' : 'top-1/2 left-1/2 w-[min(32rem,calc(100%-3rem))] -translate-x-1/2 -translate-y-1/2')">
        <div class="flex shrink-0 items-start justify-between gap-2 border-b px-4 py-3">
          <div class="min-w-0">
            <DialogTitle class="truncate text-base font-semibold">
              {{ title }}
            </DialogTitle>
            <DialogDescription class="truncate text-xs text-muted-foreground">
              {{ subtitle }}
            </DialogDescription>
          </div>
          <DialogClose as-child>
            <Button
              size="icon"
              variant="ghost"
              class="size-7"
              title="Close"
            >
              <X class="size-4" />
            </Button>
          </DialogClose>
        </div>
        <div :class="cn('flex min-h-0 flex-col p-3', sync?.commits.length && 'flex-1')">
          <LoadingRows
            v-if="!sync"
            label="Reading the commits"
            :rows="4"
            icon
          />
          <p
            v-else-if="sync.error"
            class="p-3 text-sm text-destructive"
          >
            {{ sync.error }}
          </p>
          <p
            v-else-if="!sync.commits.length"
            class="p-3 text-sm text-muted-foreground"
          >
            <template v-if="direction === 'pull'">
              Nothing to pull since the last fetch.
            </template>
            <template v-else-if="sync.upstream">
              Nothing to push: the remote branch has every commit.
            </template>
            <template v-else>
              Every commit is already on a remote: the push only creates origin/{{ sync.branch }}.
            </template>
          </p>
          <GitChangeColumns
            v-else
            v-model:commit="commit"
            v-model:file="file"
            class="flex-1"
            fixed
            auto-save-id="devtool-git-sync"
            :state-key="`sync:${JSON.stringify([repository, checkout.path, direction])}`"
            :commits="sync.commits"
            :repository="repository"
            :files="files?.files ?? null"
            :files-error="files?.error"
            :content="diff?.content ?? null"
            :diff-error="diff?.error"
          />
        </div>
        <div class="flex shrink-0 justify-end gap-2 border-t px-4 py-3">
          <DialogClose as-child>
            <Button
              size="sm"
              variant="outline"
            >
              Cancel
            </Button>
          </DialogClose>
          <template v-if="sync?.canRun && direction === 'pull'">
            <Button
              size="sm"
              :variant="sync.fastForward ? 'outline' : 'default'"
              title="Replay the local commits on top of the remote branch"
              @click="run('rebase')"
            >
              Rebase
            </Button>
            <Button
              size="sm"
              :variant="sync.fastForward ? 'outline' : 'default'"
              title="Merge the remote branch, fast-forwarding when it can"
              @click="run('merge')"
            >
              Merge
            </Button>
            <Button
              v-if="sync.fastForward"
              size="sm"
              @click="run('ff')"
            >
              Fast-forward
            </Button>
          </template>
          <template v-else-if="sync?.canRun">
            <Button
              v-if="sync.upstream && checkout.behind"
              size="sm"
              variant="outline"
              class="text-destructive"
              :title="`Replace ${sync.upstream} with the branch, git refusing if it holds commits not fetched yet`"
              @click="forceOpen = true"
            >
              Force push
            </Button>
            <Button
              size="sm"
              @click="run()"
            >
              {{ action }}
            </Button>
          </template>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
  <ConfirmDialog
    v-model:open="forceOpen"
    title="Force push"
    confirm-label="Replace the remote branch"
    @confirm="forcePush"
  >
    <p>
      {{ sync?.upstream }} and {{ sync?.branch }} diverged: the {{ checkout.behind }} {{ checkout.behind === 1 ? 'commit' : 'commits' }} of
      {{ sync?.upstream }} that {{ sync?.branch }} lacks are dropped from it, which others may have pulled.
    </p>
    <p class="mt-2">
      Git refuses if {{ sync?.upstream }} holds commits not fetched yet: fetch and look at them first.
    </p>
  </ConfirmDialog>
</template>

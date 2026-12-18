<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import type { GitRepositoryPayload } from '@appsys-sas/devtool-shared'
import GitCheckoutCard from '@/components/git/GitCheckoutCard.vue'
import GitNewWorktreeRow from '@/components/git/GitNewWorktreeRow.vue'
import GitSyncDialog, { SYNC_COMMIT_QUERY, SYNC_FILE_QUERY } from '@/components/git/GitSyncDialog.vue'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { useRouteQuery } from '@/composables/useRouteQuery'

const props = defineProps<{
  repository: GitRepositoryPayload
}>()

const emit = defineEmits<{
  /** Asks to show a pull request of the repository. */
  openPullRequest: [number: number]
}>()

const main = computed(() => props.repository.checkouts.find(checkout => checkout.main) ?? null)
const worktrees = computed(() => props.repository.checkouts.filter(checkout => !checkout.main))
/** A push or a pull of a checkout shown in the dialog. */
interface SyncShown {
  /** The folder of the checkout. */
  path: string
  direction: 'push' | 'pull'
}

const syncQuery = useRouteQuery('checkoutSync')
const syncCommitQuery = useRouteQuery(SYNC_COMMIT_QUERY)
const syncFileQuery = useRouteQuery(SYNC_FILE_QUERY)
/**
 * The push or pull shown in the dialog, null when none is, kept in the address as its direction then the folder of its
 * checkout, so that it is shown again once the page loads; a change forgets what the dialog showed.
 */
const sync = computed({
  get: (): SyncShown | null => {
    const match = /^(push|pull):(.+)$/s.exec(syncQuery.value ?? '')
    return match ? { path: match[2], direction: match[1] === 'push' ? 'push' : 'pull' } : null
  },
  set: (value: SyncShown | null) => {
    syncQuery.value = value ? `${value.direction}:${value.path}` : null
    syncCommitQuery.value = null
    syncFileQuery.value = null
  }
})
/** The checkout a push or a pull is asked for, as last read. */
const syncCheckout = computed(() => props.repository.checkouts.find(checkout => checkout.path === sync.value?.path) ?? null)

watch(syncCheckout, checkout => {
  if (!checkout && sync.value) {
    sync.value = null
  }
}, { immediate: true })

const list = useTemplateRef<HTMLElement>('list')
useKeptScroll(() => list.value, () => `git-checkouts:${JSON.stringify(props.repository.id)}`)
</script>

<template>
  <div
    ref="list"
    class="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4"
  >
    <GitCheckoutCard
      v-if="main"
      :repository="repository"
      :checkout="main"
      @sync="direction => sync = { path: main!.path, direction }"
      @open-pull-request="number => emit('openPullRequest', number)"
    />
    <GitNewWorktreeRow
      v-if="main"
      :repository="repository.id"
      :checkout="main"
    />
    <GitCheckoutCard
      v-for="checkout in worktrees"
      :key="checkout.path"
      :repository="repository"
      :checkout="checkout"
      @sync="direction => sync = { path: checkout.path, direction }"
      @open-pull-request="number => emit('openPullRequest', number)"
    />
    <GitSyncDialog
      v-if="sync && syncCheckout"
      :key="`${sync.path}:${sync.direction}`"
      :repository="repository.id"
      :checkout="syncCheckout"
      :direction="sync.direction"
      @close="sync = null"
    />
  </div>
</template>

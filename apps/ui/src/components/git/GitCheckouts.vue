<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GitCheckoutPayload, GitRepositoryPayload } from '@appsys-sas/devtool-shared'
import GitCheckoutCard from '@/components/git/GitCheckoutCard.vue'
import GitNewWorktreeRow from '@/components/git/GitNewWorktreeRow.vue'
import GitSyncDialog from '@/components/git/GitSyncDialog.vue'

const props = defineProps<{
  repository: GitRepositoryPayload
}>()

const emit = defineEmits<{
  /** Asks to show a pull request of the repository. */
  openPullRequest: [number: number]
}>()

const main = computed(() => props.repository.checkouts.find(checkout => checkout.main) ?? null)
const worktrees = computed(() => props.repository.checkouts.filter(checkout => !checkout.main))
/** The push or pull shown in the dialog, null when none is. */
const sync = ref<{ checkout: GitCheckoutPayload, direction: 'push' | 'pull' } | null>(null)
</script>

<template>
  <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
    <GitCheckoutCard
      v-if="main"
      :repository="repository"
      :checkout="main"
      @sync="direction => sync = { checkout: main!, direction }"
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
      @sync="direction => sync = { checkout, direction }"
      @open-pull-request="number => emit('openPullRequest', number)"
    />
    <GitSyncDialog
      v-if="sync"
      :repository="repository.id"
      :checkout="sync.checkout"
      :direction="sync.direction"
      @close="sync = null"
    />
  </div>
</template>

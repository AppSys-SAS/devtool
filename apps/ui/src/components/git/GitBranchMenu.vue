<script setup lang="ts">
import { ChevronDown, GitBranch } from '@lucide/vue'
import GitBranchPicker from '@/components/git/GitBranchPicker.vue'

const props = defineProps<{
  /** The identifier of the repository. */
  repository: string
  /** The branch checked out, empty when HEAD is detached. */
  current: string
  /** Whether no branch may be chosen now. */
  disabled?: boolean
}>()

const emit = defineEmits<{
  /** Another branch was chosen, local or of a remote such as `origin/feat`. */
  choose: [branch: string]
}>()

/**
 * Passes on a branch chosen, unless it is the one checked out.
 * @param branch The branch.
 */
function chosen (branch: string): void {
  if (branch !== props.current) {
    emit('choose', branch)
  }
}
</script>

<template>
  <GitBranchPicker
    :repository="repository"
    :selected="current"
    @choose="chosen"
  >
    <button
      type="button"
      class="surface flex h-6 max-w-48 min-w-0 shrink items-center gap-1 rounded-md border border-input px-1.5 text-xs hover:bg-accent disabled:opacity-50"
      :title="current ? `${current}, switch to another branch` : 'Detached HEAD, switch to a branch'"
      :disabled="disabled"
      aria-label="Switch branch"
    >
      <GitBranch class="size-3 shrink-0" />
      <span class="truncate">{{ current || 'detached HEAD' }}</span>
      <ChevronDown class="size-3 shrink-0" />
    </button>
  </GitBranchPicker>
</template>

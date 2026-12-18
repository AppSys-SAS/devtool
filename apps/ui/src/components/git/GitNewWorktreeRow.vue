<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown, Plus } from '@lucide/vue'
import type { GitCheckoutPayload } from '@appsys-sas/devtool-shared'
import { WORKTREES_FOLDER_NAME } from '@appsys-sas/devtool-shared'
import GitBranchPicker from '@/components/git/GitBranchPicker.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isBoolean, isText, useKeptState } from '@/composables/useKeptState'
import { HEAD } from '@/lib/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The identifier of the repository. */
  repository: string
  /** Its main working tree, where worktrees are added from. */
  checkout: GitCheckoutPayload
}>()

/**
 * Names a state of the form, kept for the session of the browser tab.
 * @param state The state.
 * @returns The name it is kept under.
 */
function stateName (state: string): string {
  return `git-new-worktree:${JSON.stringify([props.repository, props.checkout.path])}:${state}`
}

const open = useKeptState(() => stateName('open'), () => false, isBoolean)
const name = useKeptState(() => stateName('name'), () => '', isText)
const branch = useKeptState(() => stateName('branch'), () => '', isText)
const base = useKeptState(() => stateName('base'), (): string => HEAD, isText)
const busy = computed(() => props.checkout.action?.status === 'running')

/**
 * Opens the form, empty, starting from the commit checked out.
 */
function start (): void {
  name.value = ''
  branch.value = ''
  base.value = HEAD
  open.value = true
}

/**
 * Adds the worktree, its outcome shown on the main working tree.
 */
function create (): void {
  wsStore.gitRun({ repository: props.repository, checkout: props.checkout.path, action: 'worktreeAdd', name: name.value.trim(), branch: branch.value.trim(), base: base.value === HEAD ? null : base.value })
  open.value = false
}
</script>

<template>
  <button
    v-if="!open"
    type="button"
    class="flex w-full items-center gap-2 rounded-lg border border-dashed p-3 text-left text-sm text-muted-foreground hover:bg-accent/30 hover:text-foreground"
    @click="start"
  >
    <Plus class="size-4" />
    New worktree
  </button>
  <form
    v-else
    class="flex flex-wrap items-end gap-3 rounded-lg border border-dashed p-3"
    @submit.prevent="create"
  >
    <label class="flex min-w-32 flex-1 flex-col gap-1 text-xs text-muted-foreground">
      Name
      <Input
        v-model="name"
        class="h-8 text-sm"
        placeholder="feature-x"
      />
    </label>
    <label class="flex min-w-32 flex-1 flex-col gap-1 text-xs text-muted-foreground">
      New branch
      <Input
        v-model="branch"
        class="h-8 text-sm"
        placeholder="feat/x"
      />
    </label>
    <label class="flex min-w-32 flex-1 flex-col gap-1 text-xs text-muted-foreground">
      From
      <GitBranchPicker
        :repository="repository"
        :selected="base"
        :head="checkout.branch"
        @choose="value => base = value"
      >
        <button
          type="button"
          class="surface flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-input px-3 text-left text-sm text-foreground hover:bg-accent/50"
          aria-label="Starting point"
        >
          <span class="min-w-0 flex-1 truncate">{{ base === HEAD ? `HEAD (${checkout.branch || 'detached'})` : base }}</span>
          <ChevronDown class="size-4 shrink-0 text-muted-foreground" />
        </button>
      </GitBranchPicker>
    </label>
    <span
      class="min-w-0 truncate pb-2 font-mono text-xs text-muted-foreground"
      :title="`${WORKTREES_FOLDER_NAME}/${name}`"
    >{{ WORKTREES_FOLDER_NAME }}/{{ name || '<name>' }}</span>
    <span class="flex-1" />
    <div class="flex gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        @click="open = false"
      >
        Cancel
      </Button>
      <Button
        type="submit"
        size="sm"
        :disabled="busy || !name.trim() || !branch.trim()"
      >
        Create
      </Button>
    </div>
  </form>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FileDown, Trash2, Undo2, Waypoints } from '@lucide/vue'
import { DropdownMenuItem, DropdownMenuSeparator } from 'reka-ui'
import WorktreeFilesDialog from '@/components/WorktreeFilesDialog.vue'
import WorktreePicker from '@/components/WorktreePicker.vue'
import WorktreeRemoveDialog from '@/components/WorktreeRemoveDialog.vue'
import { worktreeSharedHosts } from '@/lib/services'
import configStore from '@/stores/config'
import worktreesStore, { copySlug, type WorktreeEntry } from '@/stores/worktrees'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The slug of the section itself. */
  section: string
  /** The repository whose worktrees the menu offers. */
  repository: string
}>()

const filesOpen = ref(false)
const removeOpen = ref(false)

/** The worktrees of the repository holding a copy of the section. */
const entries = computed<WorktreeEntry[]>(() => (worktreesStore.byRepository.value.get(props.repository) ?? []).filter(entry => configStore.projects.value?.[copySlug(props.section, entry.name)]))
const shown = computed(() => worktreesStore.shown(props.repository))

watch(shown, () => {
  filesOpen.value = false
  removeOpen.value = false
})
/** Whether something other than what is shown runs: the folder of the section itself or another worktree. */
const elsewhere = computed(() => {
  const baseRunning = configStore.commandStreams.value.some(stream => stream.projectSlug === props.section && stream.status === 'RUNNING')
  return entries.value.some(entry => entry.running && entry.name !== shown.value) || (shown.value !== null && baseRunning)
})

/** The hosts the copies of the shown worktree in the repository share with the sections themselves, served by it or not. */
const sharedHosts = computed(() => {
  const name = shown.value
  return name ? Object.values(configStore.projects.value ?? {}).filter(project => project.worktree?.name === name && project.worktree.repository === props.repository).flatMap(worktreeSharedHosts) : []
})

/**
 * Shows the projects of the sections of the repository in a worktree, or in the folders of the sections themselves.
 * @param worktree The worktree, null for the folders of the sections themselves.
 */
function show (worktree: string | null): void {
  worktreesStore.choose(props.repository, worktree)
}

/**
 * Has the shown worktree serve every host its services share with the sections themselves, or gives back those it serves.
 * @param serve Whether the worktree serves them, else they go back to the sections.
 */
function serveAll (serve: boolean): void {
  wsStore.worktreeServe(sharedHosts.value.filter(shared => (shared.servedBy === shown.value) !== serve), serve ? shown.value : null)
}
</script>

<template>
  <WorktreePicker
    v-if="entries.length"
    :current="shown"
    :worktrees="entries.map(entry => ({ name: entry.name, title: `${entry.branch || 'detached HEAD'}, ${entry.path}`, running: entry.running }))"
    :highlighted="shown !== null"
    :dot="elsewhere"
    :label="shown ? `Worktree ${shown}, choose another` : 'Choose a worktree'"
    :title="shown ? `Showing the worktree ${shown}` : 'Showing the folder of the section, choose a worktree'"
    class="-my-1"
    @choose="show"
  >
    <template
      v-if="shown"
      #actions
    >
      <DropdownMenuItem
        class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
        @select="filesOpen = true"
      >
        <FileDown class="size-3.5" />
        Copy the local files
      </DropdownMenuItem>
      <DropdownMenuItem
        v-if="sharedHosts.some(shared => shared.servedBy !== shown)"
        class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
        title="The hosts its services share with the sections themselves go to it"
        @select="serveAll(true)"
      >
        <Waypoints class="size-3.5" />
        Serve every shared host here
      </DropdownMenuItem>
      <DropdownMenuItem
        v-if="sharedHosts.some(shared => shared.servedBy === shown)"
        class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
        @select="serveAll(false)"
      >
        <Undo2 class="size-3.5" />
        Give the shared hosts back
      </DropdownMenuItem>
      <DropdownMenuSeparator class="my-1 h-px bg-border" />
      <DropdownMenuItem
        class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-destructive outline-none data-[highlighted]:bg-accent"
        title="Removes its folder with what it holds, keeping its branch"
        @select="removeOpen = true"
      >
        <Trash2 class="size-3.5" />
        Remove the worktree…
      </DropdownMenuItem>
    </template>
  </WorktreePicker>
  <WorktreeFilesDialog
    v-if="shown && filesOpen"
    v-model:open="filesOpen"
    :section="copySlug(section, shown)"
    :worktree="shown"
  />
  <WorktreeRemoveDialog
    v-if="shown && removeOpen"
    v-model:open="removeOpen"
    :section="copySlug(section, shown)"
    :worktree="shown"
  />
</template>

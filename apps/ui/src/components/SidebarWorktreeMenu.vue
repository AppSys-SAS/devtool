<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, ChevronDown, FileDown, GitBranch, Trash2, Undo2, Waypoints } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui'
import WorktreeFilesDialog from '@/components/WorktreeFilesDialog.vue'
import WorktreeRemoveDialog from '@/components/WorktreeRemoveDialog.vue'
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

/** The services of the copies of the shown worktree in the repository sharing hosts with the sections themselves, served by it or not. */
const sharedServices = computed(() => {
  const name = shown.value
  if (!name) {
    return []
  }
  return Object.values(configStore.projects.value ?? {})
    .filter(project => project.worktree?.name === name && project.worktree.repository === props.repository)
    .flatMap(project => Object.values(project.directories).flatMap(directory => Object.values(directory.loadBalancer)
      .filter(rule => rule.sharedHosts.length)
      .map(rule => {
        const base = project.worktree!.base
        return { base, directory: directory.slug, service: rule.slug, served: configStore.projects.value?.[base]?.directories[directory.slug]?.loadBalancer[rule.slug]?.servedBy === name }
      })))
})

/**
 * Has the shown worktree serve every host its services share with the sections themselves, or gives them back.
 * @param serve Whether the worktree serves them, else they go back to the sections.
 */
function serveAll (serve: boolean): void {
  for (const service of sharedServices.value.filter(candidate => candidate.served !== serve)) {
    wsStore.worktreeServe(service.base, service.directory, service.service, serve ? shown.value : null)
  }
}
</script>

<template>
  <DropdownMenuRoot v-if="entries.length">
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        class="relative -my-1 flex h-5 max-w-28 min-w-0 items-center gap-1 rounded px-1 text-[11px] font-medium normal-case tracking-normal text-muted-foreground hover:bg-accent hover:text-foreground"
        :class="{ 'text-primary': shown !== null }"
        :title="shown ? `Showing the worktree ${shown}` : 'Showing the folder of the section, choose a worktree'"
        :aria-label="shown ? `Worktree ${shown}, choose another` : 'Choose a worktree'"
        @click.stop.prevent
      >
        <GitBranch class="size-3 shrink-0" />
        <span class="truncate">{{ shown ?? 'base' }}</span>
        <ChevronDown class="size-3 shrink-0" />
        <span
          v-if="elsewhere"
          class="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-valid"
          title="Something else of the repository runs"
        />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 max-h-(--reka-dropdown-menu-content-available-height) max-w-80 min-w-56 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <DropdownMenuItem
          class="relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
          title="The folder of the section itself"
          @select="worktreesStore.choose(repository, null)"
        >
          <Check
            v-if="shown === null"
            class="absolute left-2 size-3.5"
          />
          <span class="min-w-0 flex-1 truncate">base</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          v-for="entry in entries"
          :key="entry.name"
          class="relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
          :title="`${entry.branch || 'detached HEAD'}, ${entry.path}`"
          @select="worktreesStore.choose(repository, entry.name)"
        >
          <Check
            v-if="shown === entry.name"
            class="absolute left-2 size-3.5"
          />
          <span class="min-w-0 flex-1 truncate">{{ entry.name }}</span>
          <span
            v-if="entry.running"
            class="size-2 shrink-0 rounded-full bg-valid"
            title="A command runs in it"
          />
        </DropdownMenuItem>
        <template v-if="shown">
          <DropdownMenuSeparator class="my-1 h-px bg-border" />
          <DropdownMenuItem
            class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            @select="filesOpen = true"
          >
            <FileDown class="size-3.5" />
            Copy the local files
          </DropdownMenuItem>
          <DropdownMenuItem
            v-if="sharedServices.some(service => !service.served)"
            class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            title="The hosts its services share with the sections themselves go to it"
            @select="serveAll(true)"
          >
            <Waypoints class="size-3.5" />
            Serve every shared host here
          </DropdownMenuItem>
          <DropdownMenuItem
            v-if="sharedServices.some(service => service.served)"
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
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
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

<script setup lang="ts">
import { computed } from 'vue'
import type { DependencySource, DirectoryDependency } from '@appsys-sas/devtool-shared'
import { Undo2 } from '@lucide/vue'
import { DropdownMenuItem } from 'reka-ui'
import WorktreePicker from '@/components/WorktreePicker.vue'
import { defaultSources, sourcesFrom } from '@/lib/dependencies'

const props = defineProps<{
  /** The dependencies changed together. */
  dependencies: DirectoryDependency[]
  /** The worktree of the project taking them, null for the project in the section itself. */
  place: string | null
  /** What the picker chooses, shown on hover and read with the current choice by assistive technologies. */
  title: string
}>()

const emit = defineEmits<{
  choose: [sources: DependencySource[]]
}>()

/** The worktree every dependency comes from, null for the sections themselves, undefined when they differ. */
const current = computed(() => {
  const sources = new Set(props.dependencies.map(dependency => dependency.from))
  return sources.size === 1 ? [...sources][0] : undefined
})
/** The worktrees able to give some of the dependencies, by name, with how many they give. */
const worktrees = computed(() => {
  const counts = new Map<string, number>()
  for (const name of props.dependencies.flatMap(dependency => dependency.worktrees)) {
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([name, count]) => ({ name, note: countText(count) }))
})
/** The changes bringing the dependencies back to their default, none when no choice was made. */
const resets = computed(() => defaultSources(props.dependencies, props.place))

/**
 * Tells how many of the dependencies a source gives.
 * @param count How many.
 * @returns The text shown.
 */
function countText (count: number): string {
  return `${count} of ${props.dependencies.length}`
}
</script>

<template>
  <WorktreePicker
    v-if="worktrees.length || resets.length"
    :current="current"
    :worktrees="worktrees"
    :base-note="countText(dependencies.length)"
    :highlighted="dependencies.some(dependency => dependency.chosen)"
    :label="`${title}: ${current === undefined ? 'mixed' : current ?? 'base'}`"
    :title="title"
    @choose="worktree => emit('choose', sourcesFrom(dependencies, worktree))"
  >
    <template
      v-if="resets.length"
      #actions
    >
      <DropdownMenuItem
        class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
        @select="emit('choose', resets)"
      >
        <Undo2 class="size-3.5" />
        Reset to default
      </DropdownMenuItem>
    </template>
  </WorktreePicker>
</template>

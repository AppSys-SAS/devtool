<script setup lang="ts">
import { computed } from 'vue'
import { GitBranch } from '@lucide/vue'
import { cn } from '@/lib/utils'
import { worktreeAt, worktreeOf } from '@/stores/worktrees'

const props = withDefaults(defineProps<{
  /** The section, or its copy in a worktree, a command runs in; null outside any section. */
  projectSlug: string | null
  /** The folder the command runs in, telling the worktree of a command of a section itself run there. */
  cwd?: string | null
  /** Shows the icon alone, the worktree named on hover and for assistive technologies. */
  compact?: boolean
  /** Names the section itself `base`, as the worktree menu does, a command outside any worktree being unmarked otherwise. */
  base?: boolean
  class?: string
}>(), { cwd: null, compact: false, base: false, class: undefined })

/** The worktree the section is a copy in, or the one holding the folder of the command, null for none. */
const worktree = computed(() => worktreeOf(props.projectSlug) ?? (props.cwd ? worktreeAt(props.cwd) : null))
</script>

<template>
  <span
    v-if="worktree || base"
    :class="cn('inline-flex min-w-0 shrink items-center gap-0.5 text-[11px] text-muted-foreground', !compact && 'max-w-28', props.class)"
    :title="worktree ? `Runs in the worktree ${worktree.name}` : 'Runs in the folder of the section'"
  >
    <GitBranch class="size-3 shrink-0" />
    <span :class="compact ? 'sr-only' : 'truncate'">{{ worktree?.name ?? "base" }}</span>
  </span>
</template>

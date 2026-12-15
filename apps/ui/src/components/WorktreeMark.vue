<script setup lang="ts">
import { computed } from 'vue'
import { GitBranch } from '@lucide/vue'
import { cn } from '@/lib/utils'
import { worktreeOf } from '@/stores/worktrees'

const props = withDefaults(defineProps<{
  /** The section, or its copy in a worktree, a command runs in; null outside any section. */
  projectSlug: string | null
  /** Shows the icon alone, the worktree named on hover and for assistive technologies. */
  compact?: boolean
  class?: string
}>(), { compact: false, class: undefined })

/** The worktree the section is a copy in, null for a section itself or an unknown one. */
const worktree = computed(() => worktreeOf(props.projectSlug))
</script>

<template>
  <span
    v-if="worktree"
    :class="cn('inline-flex min-w-0 shrink items-center gap-0.5 text-[11px] text-muted-foreground', !compact && 'max-w-28', props.class)"
    :title="`Runs in the worktree ${worktree.name}`"
  >
    <GitBranch class="size-3 shrink-0" />
    <span :class="compact ? 'sr-only' : 'truncate'">{{ worktree.name }}</span>
  </span>
</template>

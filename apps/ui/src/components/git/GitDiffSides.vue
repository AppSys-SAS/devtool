<script setup lang="ts">
import { computed } from 'vue'

/** A side of a change: the version before or after. */
export type DiffSide = 'before' | 'after'

const props = defineProps<{
  /** Whether the file existed before the change. */
  before: boolean
  /** Whether the file exists after the change. */
  after: boolean
  /** What to tell under the title of each side, such as its size. */
  details?: Partial<Record<DiffSide, string>>
}>()

defineSlots<{
  /** The content of one side. */
  default: (scope: { side: DiffSide }) => unknown
}>()

const sides = computed(() => (['before', 'after'] as const).filter(side => props[side]).map(side => ({
  side,
  label: props.before && props.after ? (side === 'before' ? 'Before' : 'After') : (side === 'before' ? 'Deleted' : 'Added')
})))
</script>

<template>
  <div :class="['grid h-full min-h-0 gap-2 overflow-auto p-2', sides.length > 1 ? 'grid-cols-2' : 'grid-cols-1']">
    <figure
      v-for="entry in sides"
      :key="entry.side"
      class="flex min-h-0 min-w-0 flex-col gap-1"
      :data-side="entry.side"
    >
      <figcaption class="flex items-center justify-between gap-2 text-xs">
        <span :class="entry.label === 'Deleted' ? 'text-red-600 dark:text-red-400' : entry.label === 'Added' ? 'text-green-700 dark:text-green-400' : 'font-medium'">{{ entry.label }}</span>
        <span class="truncate text-muted-foreground">{{ details?.[entry.side] }}</span>
      </figcaption>
      <slot :side="entry.side" />
    </figure>
  </div>
</template>

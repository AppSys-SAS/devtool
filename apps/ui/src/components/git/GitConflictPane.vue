<script setup lang="ts">
import { cn } from '@/lib/utils'

defineProps<{
  title: string
  /** Why the version shows no text, null for a text. */
  note: string | null
  /** Whether the pane is the result, set apart. */
  result?: boolean
}>()

const emit = defineEmits<{
  /** Gives the element the editor of the pane is put in. */
  host: [element: HTMLDivElement]
}>()

/**
 * Hands the element of the editor to the parent once it is there.
 * @param element The element, null once removed.
 */
function hand (element: unknown): void {
  if (element instanceof HTMLDivElement) {
    emit('host', element)
  }
}
</script>

<template>
  <div :class="cn('mx-1 flex h-full min-h-0 flex-col overflow-hidden rounded-md border', result && 'border-primary/40')">
    <div class="flex h-8 shrink-0 items-center border-b px-2 text-xs font-medium">
      {{ title }}
    </div>
    <div class="relative min-h-0 flex-1">
      <div
        :ref="hand"
        class="size-full"
      />
      <p
        v-if="note"
        class="absolute inset-0 bg-background p-3 text-sm text-muted-foreground"
      >
        {{ note }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { Check } from '@lucide/vue'
import { cn } from '@/lib/utils'

/**
 * The box of a checkbox drawn inside an element that takes the clicks itself, such as an item of a menu or of a list:
 * empty, or filled and checked.
 */
const props = defineProps<{
  checked: boolean
  class?: HTMLAttributes['class']
}>()
</script>

<template>
  <span
    aria-hidden="true"
    :data-state="props.checked ? 'checked' : 'unchecked'"
    :class="cn('border-input bg-card dark:bg-input/30 dark:data-[state=checked]:bg-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground data-[state=checked]:border-primary flex size-4 shrink-0 items-center justify-center rounded-[4px] border shadow-xs', props.class)"
  >
    <Check
      v-if="props.checked"
      class="size-3.5"
    />
  </span>
</template>

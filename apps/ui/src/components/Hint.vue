<script setup lang="ts">
import { onDeactivated, ref } from 'vue'
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'

defineProps<{
  /** What the element does, in a few words. */
  label: string
  /** The keys doing the same, none when no key does. */
  keys?: string
  /** The side of the element the hint shows on, above by default. */
  side?: 'top' | 'right' | 'bottom' | 'left'
}>()

/** Whether the hint shows, closed when the view holding its element is kept aside, its element then off the page. */
const open = ref(false)

onDeactivated(() => {
  open.value = false
})
</script>

<template>
  <TooltipProvider
    :delay-duration="300"
    :skip-delay-duration="300"
    ignore-non-keyboard-focus
  >
    <TooltipRoot v-model:open="open">
      <TooltipTrigger as-child>
        <slot />
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent
          :side="side ?? 'top'"
          :side-offset="6"
          :collision-padding="8"
          class="z-50 flex items-center gap-2 rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md"
        >
          {{ label }}
          <kbd
            v-if="keys"
            class="rounded-sm bg-background/20 px-1 font-sans text-[11px]"
          >{{ keys }}</kbd>
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
</template>

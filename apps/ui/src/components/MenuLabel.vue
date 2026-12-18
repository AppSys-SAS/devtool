<script setup lang="ts">
import Hint from '@/components/Hint.vue'

/**
 * The label of an entry of a menu, cut with an ellipsis past the width of the menu, its whole text then shown on hover.
 */
defineProps<{
  text: string
}>()

/** How many characters a label holds before the width of a menu may cut it. */
const LONG_LABEL = 52
</script>

<template>
  <Hint
    v-if="text.length > LONG_LABEL"
    :label="text"
    side="right"
  >
    <span class="min-w-0 truncate">{{ text }}</span>
  </Hint>
  <span
    v-else
    class="min-w-0 truncate"
  >{{ text }}</span>
</template>

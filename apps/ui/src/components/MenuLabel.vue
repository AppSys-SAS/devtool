<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue'
import Hint from '@/components/Hint.vue'

/**
 * The label of an entry of a menu: cut with an ellipsis past the width of the menu, its whole text then shown on hover;
 * a label ending with `…`, an entry opening a window, tells so on hover.
 */
const props = defineProps<{
  text: string
}>()

const label = useTemplateRef<HTMLElement>('label')
/** Whether the width of the menu cuts the label, as measured once drawn. */
const cut = ref(false)

/** What the hover tells: the label made whole, with what its ellipsis means; null when there is nothing to add. */
const hint = computed(() => {
  if (props.text.endsWith('…')) {
    return `${props.text.slice(0, -1)} (opens a window)`
  }
  return cut.value ? props.text : null
})

onMounted(async () => {
  await nextTick()
  const element = label.value
  cut.value = element !== null && element.scrollWidth > element.clientWidth
})
</script>

<template>
  <Hint
    v-if="hint"
    :label="hint"
    side="right"
  >
    <span class="min-w-0 truncate">{{ text }}</span>
  </Hint>
  <span
    v-else
    ref="label"
    class="min-w-0 truncate"
  >{{ text }}</span>
</template>

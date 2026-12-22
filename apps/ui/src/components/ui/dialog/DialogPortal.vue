<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { DialogPortal, injectDialogRootContext } from 'reka-ui'
import { DIALOG_PRIORITY, openDialogs } from './priority'

const { priority = DIALOG_PRIORITY.ordinary } = defineProps<{
  /** The place of the dialog among those open together, one of `DIALOG_PRIORITY`, ordinary by default. */
  priority?: number
}>()

const root = injectDialogRootContext()
const id = Symbol('dialog')
const openings = ref(0)
/** Whether the dialog, asked to open, waits for a dialog before it to close. */
const waiting = ref(false)
const outranked = computed(() => [...openDialogs.values()].some(other => other > priority))

watch(root.open, open => {
  if (open) {
    openDialogs.set(id, priority)
  } else {
    openDialogs.delete(id)
  }
}, { immediate: true })

watch([root.open, outranked], ([open, isOutranked], [wasOpen]) => {
  if (!open || (wasOpen && !waiting.value)) {
    return
  }
  waiting.value = isOutranked
  if (!isOutranked) {
    openings.value++
  }
}, { immediate: true })

onScopeDispose(() => openDialogs.delete(id))
</script>

<!--
  Portal of a dialog, moved to the end of the page each time the dialog opens: the dialog opened last
  shows over the others, as it is the one receiving the pointer, the focus and Escape.
-->
<template>
  <DialogPortal
    v-if="!waiting"
    :key="openings"
  >
    <slot />
  </DialogPortal>
</template>

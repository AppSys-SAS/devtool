<script setup lang="ts">
import { ref, watch } from 'vue'
import { DialogPortal, injectDialogRootContext } from 'reka-ui'

const root = injectDialogRootContext()
const openings = ref(0)

watch(root.open, open => {
  if (open) {
    openings.value++
  }
})
</script>

<!--
  Portal of a dialog, moved to the end of the page each time the dialog opens: the dialog opened last
  shows over the others, as it is the one receiving the pointer, the focus and Escape.
-->
<template>
  <DialogPortal :key="openings">
    <slot />
  </DialogPortal>
</template>

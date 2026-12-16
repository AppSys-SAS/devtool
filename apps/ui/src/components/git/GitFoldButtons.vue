<script setup lang="ts">
import { ChevronsDownUp, ChevronsUpDown } from '@lucide/vue'
import { Button } from '@/components/ui/button'

const emit = defineEmits<{
  /** Asks to open every folder. */
  expand: []
  /** Asks to close every folder. */
  collapse: []
}>()
</script>

<template>
  <Button
    size="icon"
    variant="ghost"
    class="size-6"
    title="Expand all"
    @click="emit('expand')"
  >
    <ChevronsUpDown class="size-3.5" />
  </Button>
  <Button
    size="icon"
    variant="ghost"
    class="size-6"
    title="Collapse all"
    @click="emit('collapse')"
  >
    <ChevronsDownUp class="size-3.5" />
  </Button>
</template>

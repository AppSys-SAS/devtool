<script setup lang="ts">
import { List, ListTree } from '@lucide/vue'
import { Button } from '@/components/ui/button'

/** Whether the files show as a tree of their folders, else as a flat list. */
const tree = defineModel<boolean>({ required: true })
</script>

<template>
  <Button
    size="icon"
    variant="ghost"
    class="size-5"
    :title="tree ? 'Show as a list' : 'Show as a tree'"
    :aria-pressed="tree"
    aria-label="Show the files as a tree"
    @click="tree = !tree"
  >
    <List
      v-if="tree"
      class="size-3.5"
    />
    <ListTree
      v-else
      class="size-3.5"
    />
  </Button>
</template>

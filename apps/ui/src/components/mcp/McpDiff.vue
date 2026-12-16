<script setup lang="ts">
import DiffEditor from '@/components/DiffEditor.vue'

defineProps<{
  path: string
  before: string
  after: string
}>()
</script>

<template>
  <div class="h-64 w-full overflow-hidden rounded-md border">
    <DiffEditor
      :path="path"
      :before="before"
      :after="after"
    />
  </div>
</template>

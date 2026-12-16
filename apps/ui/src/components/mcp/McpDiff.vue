<script setup lang="ts">
import { FoldVertical, Pin, PinOff, UnfoldVertical } from '@lucide/vue'
import DiffEditor from '@/components/DiffEditor.vue'
import { Button } from '@/components/ui/button'
import { useDiffPreferences } from '@/composables/useDiffPreferences'

defineProps<{
  path: string
  before: string
  after: string
}>()

const { collapsed, sticky } = useDiffPreferences()
</script>

<template>
  <div class="relative h-64 w-full overflow-hidden rounded-md border">
    <DiffEditor
      :path="path"
      :before="before"
      :after="after"
      :collapsed="collapsed"
      :sticky="sticky"
    />
    <div class="absolute top-1 right-4 z-10 flex gap-1">
      <Button
        size="icon"
        variant="outline"
        class="size-6 bg-background"
        :title="collapsed ? 'Show the whole file' : 'Collapse the unchanged lines'"
        :aria-pressed="collapsed"
        @click="collapsed = !collapsed"
      >
        <UnfoldVertical
          v-if="collapsed"
          class="size-3.5"
        />
        <FoldVertical
          v-else
          class="size-3.5"
        />
      </Button>
      <Button
        size="icon"
        variant="outline"
        class="size-6 bg-background"
        :title="sticky ? 'Stop keeping the enclosing lines at the top' : 'Keep the enclosing lines at the top while scrolling'"
        :aria-pressed="sticky"
        @click="sticky = !sticky"
      >
        <PinOff
          v-if="sticky"
          class="size-3.5"
        />
        <Pin
          v-else
          class="size-3.5"
        />
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { RotateCcw, Square } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import WorktreeMark from '@/components/WorktreeMark.vue'
import type { HomeCommand } from '@/lib/home'
import { getStreamRoute } from '@/router/utils'
import wsStore from '@/stores/ws'

const { command } = defineProps<{
  command: HomeCommand
}>()

const stream = computed(() => command.stream)
/** The project of a command that is not its main one, whose name does not tell it. */
const project = computed(() => (stream.value.primary ? null : command.place[1] ?? null))
</script>

<template>
  <div class="flex items-center gap-2 border-t px-4 py-1.5 text-sm">
    <RouterLink
      :to="getStreamRoute(stream.projectSlug, stream.directorySlug, stream.slug, stream.primary)"
      class="min-w-0 flex-1 truncate hover:underline"
      :title="stream.name"
    >
      {{ stream.name }}
      <span
        v-if="project"
        class="text-xs text-muted-foreground"
      >{{ project }}</span>
    </RouterLink>
    <WorktreeMark
      :project-slug="stream.projectSlug"
      :cwd="stream.cwd"
    />
    <a
      v-if="command.service"
      :href="command.service.url"
      target="_blank"
      rel="noopener"
      class="max-w-1/2 min-w-0 truncate text-xs text-primary hover:underline"
      :title="command.service.url"
    >{{ command.service.host }}</a>
    <div class="flex shrink-0 items-center gap-0.5">
      <Button
        size="icon"
        variant="ghost"
        class="size-7"
        title="Restart"
        :aria-label="`Restart ${stream.name}`"
        @click="wsStore.updateCommandStream(stream.slug, 'restart')"
      >
        <RotateCcw class="size-3.5" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        class="size-7"
        title="Stop"
        :aria-label="`Stop ${stream.name}`"
        @click="wsStore.updateCommandStream(stream.slug, 'stop')"
      >
        <Square class="size-3.5" />
      </Button>
    </div>
  </div>
</template>

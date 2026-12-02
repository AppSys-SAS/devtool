<script setup lang="ts">
import { computed } from 'vue'
import type { ForgeThread } from '@appsys-sas/devtool-shared'
import MarkdownPreview from '@/components/files/MarkdownPreview.vue'
import { Badge } from '@/components/ui/badge'
import { formatRelativeDate } from '@/lib/format'

const props = defineProps<{
  thread: ForgeThread
}>()

const first = computed(() => props.thread.comments[0] ?? null)
const replies = computed(() => props.thread.comments.slice(1))
</script>

<template>
  <details
    class="rounded-lg border"
    :open="!thread.resolved"
  >
    <summary class="flex cursor-pointer items-center gap-2 bg-muted/40 px-4 py-1.5 text-xs text-muted-foreground">
      <span class="font-medium text-foreground">{{ first?.author ?? "Someone" }}</span>
      <Badge
        v-if="thread.resolved"
        variant="outline"
        class="border-transparent bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-400"
      >
        Resolved
      </Badge>
      <span v-if="first">{{ formatRelativeDate(first.createdAt) }}</span>
      <span
        v-if="replies.length"
        class="ml-auto"
      >{{ replies.length }} repl{{ replies.length > 1 ? "ies" : "y" }}</span>
    </summary>
    <div
      v-if="first?.body.trim()"
      class="border-t"
    >
      <MarkdownPreview :source="first.body" />
    </div>
    <div
      v-for="(reply, index) in replies"
      :key="index"
      class="border-t"
    >
      <div class="flex items-center gap-2 px-4 pt-2 text-xs text-muted-foreground">
        <span class="font-medium text-foreground">{{ reply.author ?? "Someone" }}</span>
        <span>{{ formatRelativeDate(reply.createdAt) }}</span>
      </div>
      <MarkdownPreview :source="reply.body" />
    </div>
  </details>
</template>

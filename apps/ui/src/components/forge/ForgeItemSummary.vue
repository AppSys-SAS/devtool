<script setup lang="ts">
import { computed } from 'vue'
import { MessageSquare } from '@lucide/vue'
import type { ForgeEntry } from '@appsys-sas/devtool-shared'
import { Badge } from '@/components/ui/badge'
import { forgeItemReference, PULL_REQUEST_CHECKS, PULL_REQUEST_REVIEWS } from '@/lib/forge'
import { formatRelativeDate } from '@/lib/format'

const props = defineProps<{
  entry: ForgeEntry
  /** The name of the forge, which writes its references its own way. */
  provider?: string | null
}>()

const WAITING_CLASS = 'border-transparent bg-sky-500/15 text-sky-700 dark:text-sky-400'

const pullRequest = computed(() => (props.entry.kind === 'pullRequests' ? props.entry.item : null))
const issue = computed(() => (props.entry.kind === 'issues' ? props.entry.item : null))
const checks = computed(() => (pullRequest.value?.checks ? PULL_REQUEST_CHECKS[pullRequest.value.checks] : null))
const review = computed(() => (pullRequest.value?.review ? PULL_REQUEST_REVIEWS[pullRequest.value.review] : null))
</script>

<template>
  <div class="space-y-1">
    <div
      v-if="pullRequest?.reviewRequested || review || issue?.assigned"
      class="flex flex-wrap items-center gap-1.5"
    >
      <Badge
        v-if="pullRequest?.reviewRequested"
        :class="WAITING_CLASS"
      >
        Your review requested
      </Badge>
      <Badge
        v-if="issue?.assigned"
        :class="WAITING_CLASS"
      >
        Assigned to you
      </Badge>
      <Badge
        v-if="review"
        variant="outline"
        :class="review.class"
      >
        {{ review.label }}
      </Badge>
    </div>
    <div class="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>{{ forgeItemReference(provider, entry.kind, entry.item.number) }}</span>
      <span
        v-if="entry.item.author"
        :title="`@${entry.item.author.username}`"
      >{{ entry.item.author.name }}</span>
      <template v-if="pullRequest">
        <span class="truncate font-mono">{{ pullRequest.branch }} → {{ pullRequest.base }}</span>
        <component
          :is="checks.icon"
          v-if="checks"
          class="size-3.5"
          :class="checks.class"
          :title="checks.title"
        />
      </template>
      <template v-if="issue">
        <span v-if="issue.assignees.length">→ {{ issue.assignees.map(assignee => assignee.name).join(", ") }}</span>
        <span
          v-if="issue.comments"
          class="flex items-center gap-0.5"
          :title="`${issue.comments} comments`"
        >
          <MessageSquare class="size-3" />
          {{ issue.comments }}
        </span>
      </template>
      <span>{{ formatRelativeDate(entry.item.updatedAt) }}</span>
    </div>
  </div>
</template>

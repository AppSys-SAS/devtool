<script setup lang="ts">
import { computed } from 'vue'
import { type RouteLocationRaw, RouterLink } from 'vue-router'
import { GitBranch, MessageSquare, Milestone, ThumbsUp } from '@lucide/vue'
import type { AgentDefinition, ForgeAgentAction, ForgeEntry, IntegrationDefinition } from '@appsys-sas/devtool-shared'
import ForgeAvatars from '@/components/forge/ForgeAvatars.vue'
import ForgeItemActions from '@/components/forge/ForgeItemActions.vue'
import ForgeLabelBadge from '@/components/forge/ForgeLabelBadge.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { Badge } from '@/components/ui/badge'
import { forgeItemIcon, forgeItemReference, PULL_REQUEST_CHECKS, PULL_REQUEST_REVIEWS } from '@/lib/forge'
import { hoverUsername } from '@/lib/forge-hover'
import { formatRelativeDate } from '@/lib/format'

const props = defineProps<{
  entry: ForgeEntry
  integration: IntegrationDefinition
  /** The key of the integration, `<section>[/<project>]/<slug>`. */
  forgeKey: string
  /** Gives the page of the item. */
  to: RouteLocationRaw
  /** The name of its repository, shown where the items of several are listed together. */
  repository?: string
}>()

const emit = defineEmits<{
  start: [action: ForgeAgentAction, agent: AgentDefinition]
}>()

const item = computed(() => props.entry.item)
const pullRequest = computed(() => (props.entry.kind === 'pullRequests' ? props.entry.item : null))
const icon = computed(() => forgeItemIcon(props.entry))
const reference = computed(() => forgeItemReference(props.integration.provider?.name, props.entry.kind, item.value.number))
const checks = computed(() => (pullRequest.value?.checks ? PULL_REQUEST_CHECKS[pullRequest.value.checks] : null))
const review = computed(() => (pullRequest.value?.review ? PULL_REQUEST_REVIEWS[pullRequest.value.review] : null))
const approvals = computed(() => {
  const counted = pullRequest.value?.approvals
  if (!counted || (!counted.given && !counted.required)) {
    return null
  }
  return { text: counted.required ? `${counted.given}/${counted.required}` : String(counted.given), done: counted.required === null ? counted.given > 0 : counted.given >= counted.required }
})
</script>

<template>
  <div
    class="@container/row flex items-start gap-3 border-t px-4 py-2.5 transition-colors hover:bg-accent/30"
    :data-forge-key="forgeKey"
  >
    <component
      :is="icon.icon"
      class="mt-0.5 size-4 shrink-0"
      :class="icon.class"
    />
    <div class="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1.5 @xl/row:grid-cols-[minmax(0,1fr)_auto_auto]">
      <div class="min-w-0 space-y-1">
        <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <RouterLink
            :to="to"
            class="text-sm font-medium break-words hover:underline"
          >
            {{ item.title }}
          </RouterLink>
          <Badge
            v-if="pullRequest?.draft"
            variant="outline"
            class="h-4 px-1.5 text-[10px] text-muted-foreground"
          >
            Draft
          </Badge>
        </div>
        <div
          v-if="item.labels.length"
          class="flex flex-wrap items-center gap-1"
        >
          <ForgeLabelBadge
            v-for="label in item.labels"
            :key="label.name"
            :label="label"
          />
        </div>
        <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          <span
            v-if="repository"
            class="font-medium text-foreground"
            :title="integration.url"
          >{{ repository }}</span>
          <span class="tabular-nums">{{ reference }}</span>
          <span>·</span>
          <span
            class="whitespace-nowrap"
            :title="new Date(item.createdAt).toLocaleString()"
          >opened {{ formatRelativeDate(item.createdAt) }}</span>
          <template v-if="item.author">
            <span>by</span>
            <a
              :href="item.author.url ?? undefined"
              target="_blank"
              rel="noopener noreferrer"
              class="flex items-center gap-1 whitespace-nowrap hover:text-foreground"
              :title="`@${item.author.username}`"
              :data-forge-user="hoverUsername(item.author)"
            >
              <GitAuthorAvatar
                :name="item.author.name"
                :email="item.author.username"
                :url="item.author.avatarUrl"
                :size="16"
              />
              {{ item.author.name }}
            </a>
          </template>
          <span
            v-if="pullRequest"
            class="flex min-w-0 items-center gap-1 font-mono"
            :title="`${pullRequest.branch} into ${pullRequest.base}`"
          >
            <GitBranch class="size-3 shrink-0" />
            <span class="truncate">{{ pullRequest.base }}</span>
          </span>
          <span
            v-if="item.milestone"
            class="flex items-center gap-1"
            :title="`Milestone ${item.milestone}`"
          >
            <Milestone class="size-3" />
            {{ item.milestone }}
          </span>
          <Badge
            v-if="review && item.state === 'open'"
            variant="outline"
            class="h-4 px-1.5 text-[10px]"
            :class="review.class"
          >
            {{ review.label }}
          </Badge>
          <span
            class="whitespace-nowrap"
            :title="new Date(item.updatedAt).toLocaleString()"
          >· updated {{ formatRelativeDate(item.updatedAt) }}</span>
        </div>
      </div>
      <div class="flex items-center gap-3 pt-0.5 text-xs text-muted-foreground">
        <component
          :is="checks.icon"
          v-if="checks"
          class="size-4"
          :class="checks.class"
          :title="checks.title"
          role="img"
          :aria-label="checks.title"
        />
        <span
          v-if="approvals"
          class="flex items-center gap-1 tabular-nums"
          :class="approvals.done && 'text-emerald-600'"
          :title="`${approvals.text} approvals`"
        >
          <ThumbsUp class="size-3.5" />
          {{ approvals.text }}
        </span>
        <ForgeAvatars
          v-if="pullRequest"
          :users="pullRequest.reviewers"
          role="Reviewer"
        />
        <ForgeAvatars
          :users="item.assignees"
          role="Assignee"
        />
        <span
          v-if="item.comments"
          class="flex items-center gap-1 tabular-nums"
          :title="`${item.comments} comments`"
        >
          <MessageSquare class="size-3.5" />
          {{ item.comments }}
        </span>
      </div>
      <ForgeItemActions
        class="col-span-2 @xl/row:col-span-1"
        :entry="entry"
        :forge="integration.provider?.label ?? 'the forge'"
        :actions="integration.agentActions"
        compact
        @start="(action, agent) => emit('start', action, agent)"
      />
    </div>
  </div>
</template>

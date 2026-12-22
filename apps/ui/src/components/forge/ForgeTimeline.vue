<script setup lang="ts">
import { type Component, computed } from 'vue'
import { CheckCheck, Circle, CircleX, Eye, FilePen, FileText, GitCommitHorizontal, GitMerge, Link, Milestone, Pencil, RotateCcw, Tag, Upload, UserPlus } from '@lucide/vue'
import type { ForgeEventKind, ForgeReviewState, ForgeTimelineEvent } from '@appsys-sas/devtool-shared'
import LoadMore from '@/components/LoadMore.vue'
import ForgeLabelBadge from '@/components/forge/ForgeLabelBadge.vue'
import ForgeNoteView from '@/components/forge/ForgeNoteView.vue'
import ForgeThread from '@/components/forge/ForgeThread.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { Badge } from '@/components/ui/badge'
import type { ForgeActivityFilter } from '@/lib/forge'
import { hoverUsername } from '@/lib/forge-hover'
import { formatRelativeDate } from '@/lib/format'
import { forgeHtml } from '@/lib/sanitize'

const props = defineProps<{
  /** What happened, the oldest first. */
  events: ForgeTimelineEvent[]
  /** About how many events come before these, 0 when there is none. */
  remaining: number
  /** Whether the events before these are being read. */
  loading: boolean
  /** The address the links of the events are relative to. */
  baseUrl: string
  /** The address of the devtool serving each file uploaded to the forge. */
  media: Record<string, string>
  /** What is shown: everything, the comments and reviews only, or the other events only. */
  filter: ForgeActivityFilter
  /** Whether the most recent events come first. */
  newestFirst: boolean
}>()

const emit = defineEmits<{
  loadPrevious: []
  /** Asks to show a commit pushed to the item, by its hash. */
  openCommit: [sha: string]
}>()

type Commit = Extract<ForgeTimelineEvent, { type: 'commit' }>

/**
 * An entry of the timeline: an event, or commits pushed one after the other, the most recent first, keyed by its
 * place from the most recent event so that loading older events keeps the entries shown.
 */
type Entry = { key: string, event: Exclude<ForgeTimelineEvent, Commit>, commits?: undefined } | { key: string, event?: undefined, commits: Commit[] }

const EVENT_ICONS: Record<ForgeEventKind, Component> = {
  label: Tag,
  assign: UserPlus,
  reviewRequest: Eye,
  merge: GitMerge,
  close: CircleX,
  reopen: RotateCcw,
  push: Upload,
  rename: Pencil,
  reference: Link,
  draft: FilePen,
  approve: CheckCheck,
  milestone: Milestone,
  description: FileText,
  other: Circle
}

const REVIEWS: Record<ForgeReviewState, { label: string, class: string }> = {
  approved: { label: 'approved', class: 'border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
  changesRequested: { label: 'requested changes', class: 'border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-400' },
  commented: { label: 'reviewed', class: '' },
  dismissed: { label: 'review dismissed', class: 'text-muted-foreground' }
}

const entries = computed(() => {
  const shown = props.events.filter(event => props.filter === 'all' || (props.filter === 'comments') === (event.type === 'discussion' || event.type === 'review'))
  return (props.newestFirst ? shown.reverse() : shown).reduce<Entry[]>((list, event, index) => {
    const last = list.at(-1)
    const key = String(props.newestFirst ? index : shown.length - 1 - index)
    if (event.type !== 'commit') {
      list.push({ key, event })
    } else if (last?.commits) {
      last.commits.push(event)
    } else {
      list.push({ key, commits: [event] })
    }
    return list
  }, [])
})
</script>

<template>
  <div class="flex flex-col items-start gap-3">
    <ol class="relative w-full space-y-3 border-l pl-5">
      <li
        v-for="entry in entries"
        :key="entry.key"
      >
        <div
          v-if="entry.commits"
          class="space-y-1 text-xs text-muted-foreground"
        >
          <div class="flex items-center gap-1.5">
            <GitCommitHorizontal class="size-3.5" />
            {{ entry.commits.length }} commit{{ entry.commits.length > 1 ? "s" : "" }}
          </div>
          <ul class="space-y-0.5 pl-5">
            <li
              v-for="commit in entry.commits"
              :key="commit.sha"
            >
              <button
                type="button"
                class="-mx-1 flex w-full min-w-0 items-baseline gap-2 rounded px-1 text-left hover:bg-accent/60"
                :title="`Show the changes of ${commit.sha}`"
                @click="emit('openCommit', commit.sha)"
              >
                <code class="shrink-0 text-[11px] text-primary">{{ commit.sha }}</code>
                <span class="min-w-0 truncate text-foreground">{{ commit.message }}</span>
                <span
                  v-if="commit.actor"
                  class="shrink-0"
                  :data-forge-user="hoverUsername(commit.actor)"
                >{{ commit.actor.name }}</span>
              </button>
            </li>
          </ul>
        </div>
        <ForgeThread
          v-else-if="entry.event.type === 'discussion'"
          :discussion="entry.event.discussion"
          :base-url="baseUrl"
          :media="media"
        />
        <article
          v-else-if="entry.event.type === 'review'"
          class="rounded-lg border"
        >
          <div class="flex items-center gap-2 border-b bg-muted/40 px-4 py-1.5 text-xs text-muted-foreground">
            <GitAuthorAvatar
              v-if="entry.event.actor"
              :name="entry.event.actor.name"
              :email="entry.event.actor.username"
              :url="entry.event.actor.avatarUrl"
              :size="16"
              :data-forge-user="hoverUsername(entry.event.actor)"
            />
            <span
              class="font-medium text-foreground"
              :data-forge-user="hoverUsername(entry.event.actor)"
            >{{ entry.event.actor?.name ?? "Someone" }}</span>
            <Badge
              variant="outline"
              :class="REVIEWS[entry.event.state].class"
            >
              {{ REVIEWS[entry.event.state].label }}
            </Badge>
            <span>{{ formatRelativeDate(entry.event.createdAt) }}</span>
          </div>
          <ForgeNoteView
            v-if="entry.event.note"
            :note="entry.event.note"
            :base-url="baseUrl"
            :media="media"
          />
          <div
            v-if="entry.event.discussions.length"
            class="space-y-2 border-t px-4 py-3"
          >
            <ForgeThread
              v-for="discussion in entry.event.discussions"
              :key="discussion.id"
              :discussion="discussion"
              :base-url="baseUrl"
              :media="media"
            />
          </div>
        </article>
        <div
          v-else
          class="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground"
        >
          <component
            :is="EVENT_ICONS[entry.event.kind]"
            class="mt-0.5 size-3.5 shrink-0"
          />
          <GitAuthorAvatar
            v-if="entry.event.actor"
            class="mt-0.5"
            :name="entry.event.actor.name"
            :email="entry.event.actor.username"
            :url="entry.event.actor.avatarUrl"
            :size="16"
            :data-forge-user="hoverUsername(entry.event.actor)"
          />
          <div class="min-w-0 flex-1">
            <span
              class="font-medium text-foreground"
              :data-forge-user="hoverUsername(entry.event.actor)"
            >{{ entry.event.actor?.name ?? "Someone" }}</span>
            {{ " " }}
            <!-- eslint-disable vue/no-v-html -- sanitized by DOMPurify -->
            <span
              class="forge-event"
              v-html="forgeHtml(entry.event.html, baseUrl, media)"
            />
            <!-- eslint-enable vue/no-v-html -->
            <ForgeLabelBadge
              v-if="entry.event.label"
              class="ml-1.5"
              :label="entry.event.label"
            />
          </div>
          <span
            class="shrink-0"
            :title="new Date(entry.event.createdAt).toLocaleString()"
          >{{ formatRelativeDate(entry.event.createdAt) }}</span>
        </div>
      </li>
    </ol>
    <LoadMore
      v-if="remaining > 0"
      class="w-full"
      :class="!newestFirst && '-order-1'"
      :loading="loading"
      :available="remaining > 0"
      :count="events.length"
      :root="null"
      margin="300px"
      @more="emit('loadPrevious')"
    />
  </div>
</template>

<style scoped>
.forge-event :deep(p) {
  display: inline;
  margin: 0;
}
.forge-event :deep(ul) {
  margin: 0.125rem 0 0;
  padding: 0;
  list-style: none;
}
.forge-event :deep(li) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.forge-event :deep(a) {
  color: var(--color-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.forge-event :deep(a:hover) {
  text-decoration-thickness: 2px;
}
.forge-event :deep(code) {
  font-size: 11px;
}
</style>

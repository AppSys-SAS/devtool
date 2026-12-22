<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, Copy, ListChecks, Lock, MessageSquare } from '@lucide/vue'
import type { ForgeEntry } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import ForgeFilterMenu from '@/components/forge/ForgeFilterMenu.vue'
import { Badge } from '@/components/ui/badge'
import { forgeItemReference, PULL_REQUEST_CHECKS, PULL_REQUEST_REVIEWS } from '@/lib/forge'
import { hoverUsername } from '@/lib/forge-hover'
import { formatRelativeDate } from '@/lib/format'

const props = defineProps<{
  entry: ForgeEntry
  /** The name of the forge, which writes its references its own way. */
  provider?: string | null
  /** Whether its conversation is locked to the members of the project. */
  locked?: boolean
  /** How many commits a pull request holds, null when unknown. */
  commits?: number | null
  /** The integration whose branches the branch a pull request merges into is chosen among, none when it cannot change. */
  baseChoices?: string | null
}>()

const emit = defineEmits<{
  /** Asks for the pull request to merge into another branch. */
  base: [branch: string]
}>()

const WAITING_CLASS = 'border-transparent bg-sky-500/15 text-sky-700 dark:text-sky-400'

/** A task of a list of tasks of Markdown: whether it is done, or does not apply as GitLab marks it with `~`. */
const TASK = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[([ xX~])\]/gm

const pullRequest = computed(() => (props.entry.kind === 'pullRequests' ? props.entry.item : null))
const issue = computed(() => (props.entry.kind === 'issues' ? props.entry.item : null))
const checks = computed(() => (pullRequest.value?.checks ? PULL_REQUEST_CHECKS[pullRequest.value.checks] : null))
const review = computed(() => (pullRequest.value?.review ? PULL_REQUEST_REVIEWS[pullRequest.value.review] : null))

/** The branch the pull request merges into, as the list of branches reads it; choosing another asks for it. */
const chosenBase = computed({
  get: () => (pullRequest.value ? [pullRequest.value.base] : []),
  set: (values: string[]) => {
    if (values[0] && values[0] !== pullRequest.value?.base) {
      emit('base', values[0])
    }
  }
})

/** The words and colors of the state of the item, as the forges write it. */
const state = computed((): { label: string, class: string } => {
  const item = props.entry.item
  if (pullRequest.value?.draft && item.state === 'open') {
    return { label: 'Draft', class: 'bg-muted text-muted-foreground' }
  }
  if (item.state === 'merged') {
    return { label: 'Merged', class: 'bg-violet-500/15 text-violet-700 dark:text-violet-400' }
  }
  if (item.state === 'closed') {
    return issue.value
      ? { label: 'Closed', class: 'bg-violet-500/15 text-violet-700 dark:text-violet-400' }
      : { label: 'Closed', class: 'bg-red-500/15 text-red-700 dark:text-red-400' }
  }
  return { label: 'Open', class: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' }
})

/** What the author did or wants, such as `wants to merge 4 commits`. */
const action = computed(() => {
  if (!pullRequest.value) {
    return 'opened'
  }
  const verb = props.entry.item.state === 'merged' ? 'merged' : 'wants to merge'
  return props.commits === null || props.commits === undefined ? verb : `${verb} ${props.commits} commit${props.commits === 1 ? '' : 's'}`
})

/** How many tasks of the description are done, out of how many apply, null when it lists none. */
const tasks = computed(() => {
  const found = [...props.entry.item.body.matchAll(TASK)].map(match => match[1]).filter(mark => mark !== '~')
  return found.length ? { done: found.filter(mark => mark !== ' ').length, total: found.length } : null
})

/** Whether the name of the source branch was just copied. */
const copied = ref(false)

/**
 * Copies the name of the source branch, telling it was copied for a moment.
 */
async function copyBranch (): Promise<void> {
  if (!pullRequest.value) {
    return
  }
  await navigator.clipboard.writeText(pullRequest.value.branch)
  copied.value = true
  setTimeout(() => {
    copied.value = false
  }, 1500)
}
</script>

<template>
  <p class="text-xs leading-6 text-muted-foreground [&>.badge]:mr-1.5 [&>.badge]:align-middle">
    <Badge
      variant="outline"
      class="badge border-transparent"
      :class="state.class"
    >
      {{ state.label }}
    </Badge>
    <Badge
      v-if="locked"
      variant="outline"
      class="badge gap-1 border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-400"
    >
      <Lock class="size-3" />
      Locked
    </Badge>
    <Badge
      v-if="pullRequest?.reviewRequested"
      class="badge"
      :class="WAITING_CLASS"
    >
      Your review requested
    </Badge>
    <Badge
      v-if="issue?.assigned"
      class="badge"
      :class="WAITING_CLASS"
    >
      Assigned to you
    </Badge>
    <Badge
      v-if="review"
      variant="outline"
      class="badge"
      :class="review.class"
    >
      {{ review.label }}
    </Badge>
    {{ forgeItemReference(provider, entry.kind, entry.item.number) }}
    <template v-if="entry.item.author">
      ·&#32;<span
        class="text-foreground"
        :data-forge-user="hoverUsername(entry.item.author)"
      >{{ entry.item.author.name }}</span>&#32;{{ action }}
    </template>
    <template v-if="pullRequest">
      into&#32;<ForgeFilterMenu
        v-if="baseChoices"
        v-model="chosenBase"
        :integration="baseChoices"
        field="branches"
        name="Target branch"
        :label="pullRequest.base"
      >
        <template #trigger>
          <button
            type="button"
            class="inline-flex items-center gap-0.5 rounded-sm bg-muted px-1 font-mono text-foreground hover:bg-accent"
            aria-label="Change the target branch"
          >
            {{ pullRequest.base }}
            <ChevronDown class="size-3 opacity-60" />
          </button>
        </template>
      </ForgeFilterMenu><code
        v-else
        class="rounded-sm bg-muted px-1 text-foreground"
      >{{ pullRequest.base }}</code>&#32;from&#32;<span class="inline-flex max-w-full items-center gap-1 align-bottom">
        <code
          class="truncate rounded-sm bg-muted px-1 text-foreground"
          :title="pullRequest.branch"
        >{{ pullRequest.branch }}</code>
        <Hint :label="copied ? 'Copied' : 'Copy the name of the branch'">
          <button
            type="button"
            class="inline-flex shrink-0 rounded-sm p-0.5 hover:bg-accent hover:text-foreground"
            aria-label="Copy the name of the branch"
            @click="copyBranch"
          >
            <component
              :is="copied ? Check : Copy"
              class="size-3"
            />
          </button>
        </Hint>
        <Hint
          v-if="checks"
          :label="checks.title"
        >
          <component
            :is="checks.icon"
            class="size-3.5 shrink-0"
            :class="checks.class"
          />
        </Hint>
      </span>
    </template>
    <template v-if="issue?.assignees.length">
      → {{ issue.assignees.map(assignee => assignee.name).join(", ") }}
    </template>
    <span
      v-if="issue?.comments"
      class="whitespace-nowrap"
    >
      ·&#32;<MessageSquare class="inline size-3 align-[-2px]" />&#32;{{ issue.comments }}
    </span>
    <span
      v-if="tasks"
      class="whitespace-nowrap"
    >
      ·&#32;<ListChecks class="inline size-3.5 align-[-3px]" />&#32;{{ tasks.done }}/{{ tasks.total }} tasks
    </span>
    <span class="whitespace-nowrap">· updated {{ formatRelativeDate(entry.item.updatedAt) }}</span>
  </p>
</template>

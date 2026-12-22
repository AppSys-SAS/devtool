<script setup lang="ts">
import { computed, inject, ref, useTemplateRef, watch } from 'vue'
import { Check, CircleCheck, CircleDashed, CircleDot, MessageSquareWarning, RotateCw, Settings2, X } from '@lucide/vue'
import type { ForgeAction, ForgeEntry, ForgeItemDetail, ForgeLinkedItem, ForgeOptionField, ForgeReviewerState, ForgeUser } from '@appsys-sas/devtool-shared'
import ForgeFilterMenu from '@/components/forge/ForgeFilterMenu.vue'
import ForgeLabelBadge from '@/components/forge/ForgeLabelBadge.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Select } from '@/components/ui/select'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'
import { hoverUsername } from '@/lib/forge-hover'
import { formatDuration } from '@/lib/format'
import forgeItemsStore from '@/stores/forge-items'

const props = defineProps<{
  entry: ForgeEntry
  /** The integration, `<section>[/<project>]/<slug>`. */
  forgeKey: string
  /** What the page of the item shows, null before it is read. */
  detail: ForgeItemDetail | null
}>()

const estimate = ref('')
const spend = ref('')
const timing = ref(false)

/**
 * Writes the time estimated for the item, emptied to remove it, and adds the time spent on it, in the words of the
 * forge such as `1h 30m`.
 */
async function saveTime (): Promise<void> {
  if (!context) {
    return
  }
  timing.value = true
  error.value = await context.act({ type: 'time', estimate: estimate.value === '' ? null : estimate.value, spend: spend.value || null })
  timing.value = false
  if (error.value === null) {
    estimate.value = ''
    spend.value = ''
  }
}

/**
 * Turns the notifications of the activity of the item on or off.
 * @param subscribed Whether they are on.
 */
async function subscribe (subscribed: boolean): Promise<void> {
  if (context) {
    error.value = await context.act({ type: 'subscribe', subscribed })
  }
}

/** The icon, color and words of the state of each reviewer. */
const REVIEWER_STATES: Record<ForgeReviewerState, { icon: typeof Check, class: string, label: string }> = {
  approved: { icon: Check, class: 'text-emerald-600 dark:text-emerald-500', label: 'Approved' },
  changesRequested: { icon: MessageSquareWarning, class: 'text-amber-600 dark:text-amber-500', label: 'Requested changes' },
  commented: { icon: MessageSquareWarning, class: 'text-muted-foreground', label: 'Commented' },
  pending: { icon: CircleDashed, class: 'text-muted-foreground', label: 'Review pending' }
}

const context = inject(FORGE_ITEM_CONTEXT, null)
/** Whether the person may track the time of the item. */
const timeEditable = computed(() => context?.permissions?.triage === true)
const pullRequest = computed(() => (props.entry.kind === 'pullRequests' ? props.entry.item : null))
const error = ref<string | null>(null)

/** A part of the sidebar: what it shows, what the forge suggests for it and how a change is sent. */
interface Field {
  name: string
  field: Exclude<ForgeOptionField, 'references'>
  multiple: boolean
  /** The values it holds now. */
  current: string[]
  /** Whether the person may change it. */
  editable: boolean
  /**
   * Writes the change sent to the forge.
   * @param values The values chosen.
   * @param current The values the item held.
   * @returns The action.
   */
  action: (values: string[], current: string[]) => ForgeAction
}

const fields = computed((): Field[] => {
  const item = props.entry.item
  const allowed = context?.permissions
  return [
    ...(pullRequest.value
      ? [{
          name: 'Reviewers',
          field: 'users' as const,
          multiple: true,
          current: pullRequest.value.reviewers.map(user => user.username),
          editable: allowed?.triage === true,
          action: (values: string[], current: string[]): ForgeAction => ({ type: 'reviewers', add: values.filter(value => !current.includes(value)), remove: current.filter(value => !values.includes(value)) })
        }]
      : []),
    { name: 'Assignees', field: 'users', multiple: true, current: item.assignees.map(user => user.username), editable: allowed?.assign === true, action: values => ({ type: 'assignees', usernames: values }) },
    { name: 'Labels', field: 'labels', multiple: true, current: item.labels.map(label => label.name), editable: allowed?.labels === true, action: values => ({ type: 'labels', labels: values }) },
    { name: 'Milestone', field: 'milestones', multiple: false, current: item.milestone ? [item.milestone] : [], editable: allowed?.triage === true, action: values => ({ type: 'milestone', title: values[0] ?? null }) }
  ]
})

/** The values chosen in each menu, by the name of its part, reset to what the item holds whenever it changes. */
const chosen = ref<Record<string, string[]>>({})
watch(fields, value => {
  chosen.value = Object.fromEntries(value.map(field => [field.name, [...field.current]]))
}, { immediate: true })

/**
 * Sends the values chosen in a menu once it closes, when they differ from what the item holds.
 * @param field The part of the sidebar.
 * @param values The values chosen.
 */
async function save (field: Field, values: string[]): Promise<void> {
  const same = values.length === field.current.length && values.every(value => field.current.includes(value))
  if (!context || same) {
    return
  }
  error.value = await context.act(field.action(values, field.current))
  if (error.value) {
    chosen.value = { ...chosen.value, [field.name]: [...field.current] }
  }
}

const root = useTemplateRef<HTMLElement>('root')

/**
 * Opens the menu choosing the values of a part of the sidebar.
 * @param name The name of the part.
 */
function edit (name: string): void {
  const trigger = root.value?.querySelector<HTMLButtonElement>(`[data-field="${name}"]`)
  trigger?.scrollIntoView({ block: 'nearest' })
  trigger?.click()
}

defineExpose({ edit })

/**
 * Asks a reviewer who reviewed already for a review again.
 * @param username The username of the reviewer.
 */
async function rerequest (username: string): Promise<void> {
  if (context) {
    error.value = await context.act({ type: 'rerequestReview', username })
  }
}

/** The username of the person signed in to the forge, null when unknown. */
const viewer = computed(() => forgeItemsStore.get(props.forgeKey)?.viewer ?? null)

/**
 * Makes the person signed in the only assignee or a reviewer of the item, as the part of the sidebar asks.
 * @param field The part of the sidebar.
 */
async function assignYourself (field: Field): Promise<void> {
  if (context && viewer.value) {
    error.value = await context.act(field.action([viewer.value], field.current))
  }
}

/**
 * Removes a label from the item.
 * @param name The name of the label.
 */
async function removeLabel (name: string): Promise<void> {
  if (context) {
    error.value = await context.act({ type: 'labels', labels: props.entry.item.labels.map(label => label.name).filter(label => label !== name) })
  }
}

/** The groups of the items linked to a pull request, in the order of the forge. */
const LINK_GROUPS: { link: ForgeLinkedItem['link'], label: string }[] = [
  { link: 'closes', label: 'Closing' },
  { link: 'related', label: 'Related' },
  { link: 'mentioned', label: 'Mentioned' }
]

/** The kinds of link an item may be added with. */
const LINK_TYPES = [{ label: 'Closes', value: 'closes' }, { label: 'Relates to', value: 'related' }]

/** The items linked to the pull request, null when the forge does not tell. */
const linkedItems = computed(() => props.detail?.pullRequest?.linkedItems ?? null)
/** Whether the person may link items to the pull request and remove links from the devtool, as GitLab lets them. */
const linksEditable = computed(() => context?.provider === 'gitlab' && context.permissions?.update === true)
/** The numbers of the items to link, as typed, such as `#12 #14`. */
const linking = ref('')
/** How the items typed are linked. */
const linkType = ref<'closes' | 'related'>('closes')
/** Whether a link is being changed. */
const linkBusy = ref(false)

/**
 * Links the items typed to the pull request.
 */
async function linkItems (): Promise<void> {
  const numbers = [...linking.value.matchAll(/\d+/g)].map(found => Number(found[0]))
  if (!context || linkBusy.value || !numbers.length) {
    return
  }
  linkBusy.value = true
  error.value = await context.act({ type: 'linkItems', numbers, link: linkType.value })
  linkBusy.value = false
  if (error.value === null) {
    linking.value = ''
  }
}

/**
 * Removes the link of an item to the pull request.
 * @param id The link.
 */
async function unlinkItem (id: string): Promise<void> {
  if (!context || linkBusy.value) {
    return
  }
  linkBusy.value = true
  error.value = await context.act({ type: 'unlinkItem', id })
  linkBusy.value = false
}

/**
 * Gives the people a part of the sidebar shows.
 * @param name The name of the part.
 * @returns The people, with the state of their review for reviewers.
 */
function people (name: string): (ForgeUser & { state?: ForgeReviewerState })[] {
  return name === 'Reviewers' ? pullRequest.value?.reviewers ?? [] : props.entry.item.assignees
}
</script>

<template>
  <aside
    ref="root"
    class="space-y-4 text-sm"
  >
    <p
      v-if="error"
      class="rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-xs text-destructive"
    >
      {{ error }}
    </p>
    <section
      v-for="field in fields"
      :key="field.name"
      class="space-y-1.5 border-b pb-3 last:border-b-0"
    >
      <div class="flex items-center justify-between text-xs font-semibold text-muted-foreground">
        {{ field.name }}
        <ForgeFilterMenu
          v-if="field.editable"
          v-model="chosen[field.name]"
          :integration="forgeKey"
          :field="field.field"
          :name="field.name"
          :label="field.name"
          :multiple="field.multiple"
          align="end"
          :known="field.field === 'labels' ? entry.item.labels : people(field.name)"
          @closed="values => save(field, values)"
        >
          <template #trigger>
            <button
              type="button"
              class="rounded-sm p-0.5 hover:bg-accent hover:text-foreground"
              :title="`Edit the ${field.name.toLowerCase()}`"
              :aria-label="`Edit the ${field.name.toLowerCase()}`"
              :data-field="field.name"
            >
              <Settings2 class="size-3.5" />
            </button>
          </template>
        </ForgeFilterMenu>
      </div>
      <p
        v-if="!field.current.length"
        class="text-xs text-muted-foreground"
      >
        None<template v-if="field.field === 'users' && field.editable && viewer && !(field.name === 'Reviewers' && viewer === entry.item.author?.username)">
          -
          <button
            type="button"
            class="hover:text-foreground hover:underline"
            @click="assignYourself(field)"
          >
            assign yourself
          </button>
        </template>
      </p>
      <template v-else-if="field.field === 'users'">
        <div
          v-for="person in people(field.name)"
          :key="person.username"
          class="flex items-center gap-2"
        >
          <span class="flex min-w-0 flex-1">
            <span
              class="flex min-w-0 items-center gap-2"
              :title="`@${person.username}`"
              :data-forge-user="hoverUsername(person)"
            >
              <GitAuthorAvatar
                :name="person.name"
                :email="person.username"
                :url="person.avatarUrl"
                :size="20"
              />
              <span class="min-w-0 truncate">{{ person.name }}</span>
            </span>
          </span>
          <button
            v-if="field.editable && person.state && person.state !== 'pending'"
            type="button"
            class="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            :title="`Ask ${person.name} for a review again`"
            :aria-label="`Ask ${person.name} for a review again`"
            @click="rerequest(person.username)"
          >
            <RotateCw class="size-3.5" />
          </button>
          <component
            :is="REVIEWER_STATES[person.state].icon"
            v-if="person.state"
            class="size-3.5 shrink-0"
            :class="REVIEWER_STATES[person.state].class"
            :title="REVIEWER_STATES[person.state].label"
          />
        </div>
      </template>
      <div
        v-else-if="field.field === 'labels'"
        class="flex flex-wrap gap-1"
      >
        <span
          v-for="label in entry.item.labels"
          :key="label.name"
          class="group/label inline-flex min-w-0 items-center gap-0.5"
        >
          <ForgeLabelBadge :label="label" />
          <button
            v-if="field.editable"
            type="button"
            class="rounded-full p-0.5 text-muted-foreground opacity-0 group-hover/label:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
            :aria-label="`Remove the label ${label.name}`"
            @click="removeLabel(label.name)"
          >
            <X class="size-3" />
          </button>
        </span>
      </div>
      <p v-else>
        {{ entry.item.milestone }}
      </p>
    </section>
    <section
      v-if="linkedItems"
      class="space-y-1.5 border-b pb-3"
    >
      <p class="text-xs font-semibold text-muted-foreground">
        {{ context?.provider === "gitlab" ? "Work items" : "Development" }}
      </p>
      <p
        v-if="!linkedItems.length"
        class="text-xs text-muted-foreground"
      >
        None
      </p>
      <p
        v-else-if="context?.provider !== 'gitlab'"
        class="text-xs text-muted-foreground"
      >
        Successfully merging this pull request may close these issues.
      </p>
      <template
        v-for="group in LINK_GROUPS"
        :key="group.link"
      >
        <div
          v-if="linkedItems.some(item => item.link === group.link)"
          class="space-y-1"
        >
          <p
            v-if="context?.provider === 'gitlab'"
            class="text-[11px] text-muted-foreground"
          >
            {{ group.label }}
          </p>
          <div
            v-for="item in linkedItems.filter(linked => linked.link === group.link)"
            :key="`${item.link}:${item.number}`"
            class="flex items-center gap-1.5 text-xs"
          >
            <component
              :is="item.state === 'closed' ? CircleCheck : CircleDot"
              class="size-3.5 shrink-0"
              :class="item.state === 'closed' ? 'text-violet-600 dark:text-violet-400' : 'text-emerald-600 dark:text-emerald-500'"
            />
            <button
              type="button"
              class="min-w-0 flex-1 truncate text-left hover:underline"
              :title="`${item.type ?? 'Issue'} #${item.number}: ${item.title}`"
              :data-forge-link="item.url"
              @click="item.url && context?.openLink(item.url)"
            >
              <span class="text-muted-foreground">#{{ item.number }}</span> {{ item.title }}
            </button>
            <button
              v-if="linksEditable && item.id"
              type="button"
              class="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              :aria-label="`Remove the link to #${item.number}`"
              :disabled="linkBusy"
              @click="unlinkItem(item.id)"
            >
              <X class="size-3" />
            </button>
          </div>
        </div>
      </template>
      <div
        v-if="linksEditable"
        class="flex items-center gap-1 pt-1"
      >
        <Select
          v-model="linkType"
          :options="LINK_TYPES"
          class="h-7 w-28 shrink-0 text-xs"
          aria-label="Kind of link"
        />
        <input
          v-model="linking"
          class="h-7 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-xs"
          placeholder="#12"
          aria-label="Numbers of the items to link"
        >
        <Button
          type="button"
          size="sm"
          variant="outline"
          class="h-7 px-2 text-xs"
          :disabled="linkBusy || !/\d/.test(linking)"
          @click="linkItems"
        >
          Add
        </Button>
      </div>
    </section>
    <section
      v-if="detail?.pullRequest?.projects?.length"
      class="space-y-1.5 border-b pb-3"
    >
      <p class="text-xs font-semibold text-muted-foreground">
        Projects
      </p>
      <div
        v-for="project in detail.pullRequest.projects"
        :key="project.title"
        class="flex items-center gap-1.5 text-xs"
      >
        <a
          v-if="project.url"
          :href="project.url"
          target="_blank"
          rel="noopener noreferrer"
          class="min-w-0 flex-1 truncate hover:underline"
        >{{ project.title }}</a>
        <span
          v-else
          class="min-w-0 flex-1 truncate"
        >{{ project.title }}</span>
        <span
          v-if="project.status"
          class="shrink-0 rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground"
        >{{ project.status }}</span>
      </div>
    </section>
    <section
      v-if="detail?.time"
      class="space-y-1.5 border-b pb-3"
    >
      <p class="text-xs font-semibold text-muted-foreground">
        Time tracking
      </p>
      <p class="text-xs">
        <span v-if="detail.time.spent">Spent <strong>{{ formatDuration(detail.time.spent) }}</strong></span>
        <span v-if="detail.time.spent && detail.time.estimate"> of </span>
        <span v-if="detail.time.estimate">an estimate of <strong>{{ formatDuration(detail.time.estimate) }}</strong></span>
        <span
          v-if="!detail.time.spent && !detail.time.estimate"
          class="text-muted-foreground"
        >No estimate or time spent</span>
      </p>
      <div
        v-if="detail.time.estimate"
        class="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          class="h-full rounded-full"
          :class="detail.time.spent > detail.time.estimate ? 'bg-destructive' : 'bg-primary'"
          :style="{ width: `${Math.min(100, (detail.time.spent / detail.time.estimate) * 100)}%` }"
        />
      </div>
      <form
        v-if="timeEditable"
        class="flex flex-wrap items-center gap-1.5"
        @submit.prevent="saveTime"
      >
        <input
          v-model="estimate"
          class="h-7 w-20 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-xs outline-none focus-visible:border-ring"
          placeholder="Estimate"
          aria-label="Time estimate, such as 1d 4h"
          title="Time estimate, such as 1d 4h; empty to leave it, a space to remove it"
        >
        <input
          v-model="spend"
          class="h-7 w-20 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-xs outline-none focus-visible:border-ring"
          placeholder="Spent"
          aria-label="Time spent to add, such as 30m"
        >
        <Button
          type="submit"
          size="sm"
          variant="outline"
          class="h-7"
          :disabled="timing || (!estimate && !spend)"
        >
          Add
        </Button>
      </form>
    </section>
    <section
      v-if="detail?.participants.length"
      class="space-y-1.5 border-b pb-3"
    >
      <p class="text-xs font-semibold text-muted-foreground">
        {{ detail.participants.length }} participant{{ detail.participants.length === 1 ? "" : "s" }}
      </p>
      <div class="flex flex-wrap gap-1">
        <a
          v-for="person in detail.participants"
          :key="person.username"
          :href="person.url ?? undefined"
          target="_blank"
          rel="noopener noreferrer"
          :title="`${person.name} (@${person.username})`"
          :data-forge-user="hoverUsername(person)"
        >
          <GitAuthorAvatar
            :name="person.name"
            :email="person.username"
            :url="person.avatarUrl"
            :size="24"
          />
        </a>
      </div>
    </section>
    <section
      v-if="context && detail && detail.subscribed !== null"
      class="flex items-center justify-between gap-2 text-xs"
    >
      <span class="font-semibold text-muted-foreground">Notifications</span>
      <Checkbox
        :model-value="detail.subscribed"
        aria-label="Notifications"
        @update:model-value="value => subscribe(value === true)"
      />
    </section>
  </aside>
</template>

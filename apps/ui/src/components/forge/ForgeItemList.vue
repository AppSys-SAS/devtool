<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { type LocationQuery, type RouteLocationRaw, useRoute, useRouter } from 'vue-router'
import { useDebounceFn, useIntersectionObserver, useLocalStorage } from '@vueuse/core'
import { LoaderCircle, Plus, Search, X } from '@lucide/vue'
import type { ForgeItemsPayload, ForgeListQuery, IntegrationDefinition } from '@appsys-sas/devtool-shared'
import { DEFAULT_FORGE_LIST_QUERY, forgeCriteriaKeep, forgeCriteriaQuery, forgeEntries } from '@appsys-sas/devtool-shared'
import ForgeFilterMenu from '@/components/forge/ForgeFilterMenu.vue'
import ForgeItemRow from '@/components/forge/ForgeItemRow.vue'
import ForgeNewIssueDialog from '@/components/forge/ForgeNewIssueDialog.vue'
import ForgeNewPullRequestDialog from '@/components/forge/ForgeNewPullRequestDialog.vue'
import Hint from '@/components/Hint.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import type { AgentPlace } from '@/lib/agents'
import { FORGE_LIST_ROUTE_KEYS, forgeListQueryOfRoute, forgeListRouteQuery, forgeTabQuery, startForgeAction, withListQuery } from '@/lib/forge'
import configStore from '@/stores/config'
import forgeListsStore, { type ForgeListView } from '@/stores/forge-lists'
import wsStore from '@/stores/ws'

const props = defineProps<{
  integration: IntegrationDefinition
  /** The section or project declaring the integration, where the agents work. */
  place: AgentPlace
  /** The items read in the background, which count the tabs. */
  state: ForgeItemsPayload
  /** Gives the page of an item from its number. */
  itemRoute: (number: number) => RouteLocationRaw
}>()

const SORTS = [
  { value: 'createdDesc', label: 'Newest' },
  { value: 'createdAsc', label: 'Oldest' },
  { value: 'updatedDesc', label: 'Recently updated' },
  { value: 'updatedAsc', label: 'Least recently updated' }
]

const DRAFTS = [
  { value: 'any', label: 'Drafts and ready' },
  { value: 'true', label: 'Drafts' },
  { value: 'false', label: 'Ready' }
]

const route = useRoute()
const router = useRouter()
const key = computed(() => props.state.key)
const kind = computed(() => props.state.kind)
const pullRequests = computed(() => kind.value === 'pullRequests')
/** Whether the window opening an item of the list shows. */
const creating = ref(false)
/** The words of the button opening an item of the list. */
const newLabel = computed(() => (!pullRequests.value ? 'New issue' : props.integration.provider?.name === 'gitlab' ? 'New merge request' : 'New pull request'))
watch([key, pullRequests, wsStore.ready], ([integration, requests, ready]) => {
  const known = forgeListsStore.issueForms.value[integration]
  if (!requests && ready && (!known || known.error)) {
    forgeListsStore.readIssueForm(integration)
  }
}, { immediate: true })
/** Whether the person may open issues, as the last form read told, kept while the form is read again. */
const creatable = ref(false)
watch(() => [key.value, forgeListsStore.issueForms.value[key.value]] as const, ([integration, read], previous) => {
  if (read) {
    creatable.value = read.canCreate
  } else if (previous?.[0] !== integration) {
    creatable.value = false
  }
}, { immediate: true })
const viewer = computed(() => props.state.viewer)

/** The tabs: the filters of the integration, each a query of the list, counted by the forge or among the items read. */
const tabs = computed(() => {
  const entries = forgeEntries(props.state)
  return props.integration.filters.map(filter => ({
    slug: filter.slug,
    name: filter.name,
    count: props.state.counts[filter.slug] ?? entries.filter(entry => forgeCriteriaKeep(filter.criteria, entry)).length,
    target: forgeCriteriaQuery(filter.criteria, viewer.value, kind.value)
  }))
})

/** The tab and the filters added each list showed last, by integration, as the query of its address. */
const remembered = useLocalStorage<Record<string, LocationQuery>>('devtool-forge-lists', {})
/** The keys of the address telling the tab and the filters added. */
const routeListQuery = computed((): LocationQuery => Object.fromEntries(Object.entries(route.query).filter(([name]) => (FORGE_LIST_ROUTE_KEYS as readonly string[]).includes(name))))
/** The tab and the filters added the address tells, those the list showed last when it tells none. */
const listQuery = computed(() => (Object.keys(routeListQuery.value).length ? routeListQuery.value : (remembered.value[key.value] ?? {})))
watch(routeListQuery, value => {
  if (Object.keys(value).length && JSON.stringify(value) !== JSON.stringify(remembered.value[key.value])) {
    remembered.value = { ...remembered.value, [key.value]: value }
  }
}, { immediate: true })

/** The tab shown: the one the address names, else the first. */
const tab = computed(() => tabs.value.find(entry => entry.slug === listQuery.value.tab) ?? tabs.value[0] ?? null)
/** The filters added to the tab, as the address keeps them. */
const added = computed(() => forgeListQueryOfRoute(listQuery.value, kind.value))
const query = computed(() => forgeTabQuery(tab.value?.target ?? DEFAULT_FORGE_LIST_QUERY, added.value))
const view = computed(() => forgeListsStore.view(key.value, query.value))
/** The list shown: the one asked for once read, the one shown before it of the same integration meanwhile. */
const shown = shallowRef<ForgeListView | null>(null)
watch([key, view], ([current, value], previous) => {
  if (value?.read) {
    shown.value = value
  } else if (current !== previous?.[0]) {
    shown.value = null
  }
}, { immediate: true })

/**
 * Shows a tab with filters added, the address keeping both.
 * @param slug The tab.
 * @param filters The filters added, those not set at their default.
 */
function show (slug: string | null, filters: ForgeListQuery): void {
  const others = Object.fromEntries(Object.entries(route.query).filter(([name]) => !(FORGE_LIST_ROUTE_KEYS as readonly string[]).includes(name)))
  void router.replace({ query: { ...others, ...(slug ? { tab: slug } : {}), ...forgeListRouteQuery(filters) } })
}

/**
 * Changes some of the filters added to the tab shown, the others kept.
 * @param change What changes.
 */
function change (change: Partial<ForgeListQuery>): void {
  show(tab.value?.slug ?? null, { ...added.value, ...change })
}

/** The words searched as typed, sent once typing pauses. */
const search = ref(added.value.search)
const sendSearch = useDebounceFn(() => change({ search: search.value.trim() }), 300)
watch(search, () => void sendSearch())
watch(() => added.value.search, value => {
  if (value !== search.value.trim()) {
    search.value = value
  }
})

const filtered = computed(() => JSON.stringify({ ...added.value, sort: DEFAULT_FORGE_LIST_QUERY.sort }) !== JSON.stringify(DEFAULT_FORGE_LIST_QUERY))

/**
 * Writes the words of the button of a filter on a person.
 * @param name What the person is to the items.
 * @param filter The person, null for anyone.
 * @returns The words.
 */
function personLabel (name: string, filter: ForgeListQuery['author']): string {
  if (!filter) {
    return name
  }
  return `${name}: ${filter.exclude ? 'not ' : ''}${filter.username === viewer.value ? 'me' : `@${filter.username}`}`
}

/**
 * Gives the model of the menu of a filter on a person.
 * @param field The filter.
 * @returns The model: the username chosen, none for anyone.
 */
function personModel (field: 'author' | 'assignee' | 'reviewer') {
  return computed({
    get: () => (query.value[field] ? [query.value[field].username] : []),
    set: (value: string[]) => change({ [field]: value.length ? { username: value[0], exclude: false } : null })
  })
}

const author = personModel('author')
const assignee = personModel('assignee')
const reviewer = personModel('reviewer')
const labels = computed({ get: () => query.value.labels, set: (value: string[]) => change({ labels: value.filter(label => !tab.value?.target?.labels.includes(label)) }) })
const milestone = computed({ get: () => (query.value.milestone === null ? [] : [query.value.milestone]), set: (value: string[]) => change({ milestone: value[0] ?? null }) })
const draft = computed({ get: () => (query.value.draft === null ? 'any' : String(query.value.draft)), set: (value: string) => change({ draft: value === 'any' ? null : value === 'true' }) })
const sort = computed({ get: () => query.value.sort, set: (value: string) => change({ sort: value as ForgeListQuery['sort'] }) })

/**
 * Reads the first page of the list shown, the items read before for it shown meanwhile.
 */
function read (): void {
  if (wsStore.ready.value) {
    forgeListsStore.read(key.value, query.value)
  }
}

watch([key, () => JSON.stringify(query.value), wsStore.ready], read, { immediate: true })

const container = useTemplateRef<HTMLDivElement>('container')
const end = useTemplateRef<HTMLDivElement>('end')
const nearEnd = ref(false)
useIntersectionObserver(end, ([entry]) => {
  nearEnd.value = entry?.isIntersecting ?? false
}, { root: container, rootMargin: '400px' })

watch([nearEnd, () => view.value?.loading, () => view.value?.loadingMore, () => view.value?.entries.length], () => {
  if (nearEnd.value && view.value?.next && !view.value.loading && !view.value.loadingMore) {
    forgeListsStore.readMore(key.value, query.value)
  }
})

watch(() => props.state.updatedAt, () => {
  if ((container.value?.scrollTop ?? 0) < 80) {
    read()
  }
})

</script>

<template>
  <div
    ref="container"
    class="min-h-0 flex-1 overflow-auto"
  >
    <div class="@container/bar sticky top-0 z-10 space-y-2 border-b bg-background px-4 pt-2 pb-2">
      <div class="flex items-center gap-3">
        <nav
          class="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          :aria-label="integration.name"
        >
          <button
            v-for="entry in tabs"
            :key="entry.slug"
            type="button"
            class="flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-sm whitespace-nowrap transition-colors hover:text-foreground disabled:opacity-50"
            :class="entry.slug === tab?.slug ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'"
            :aria-current="entry.slug === tab?.slug ? 'page' : undefined"
            :disabled="entry.target === null"
            :title="entry.target === null ? 'Needs the person the token belongs to' : undefined"
            @click="show(entry.slug, added)"
          >
            {{ entry.name }}
            <span class="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">{{ entry.count }}</span>
          </button>
        </nav>
        <LoaderCircle
          v-if="view?.loading"
          class="size-3.5 shrink-0 animate-spin text-muted-foreground"
          role="status"
          aria-label="Reading"
        />
        <Hint
          v-if="pullRequests || creatable"
          :label="newLabel"
        >
          <Button
            size="sm"
            class="h-7 shrink-0 gap-1.5 px-2 @2xl/bar:px-3"
            :aria-label="newLabel"
            @click="creating = true"
          >
            <Plus class="size-3.5" />
            <span class="hidden @2xl/bar:inline">{{ newLabel }}</span>
          </Button>
        </Hint>
        <ForgeNewPullRequestDialog
          v-if="pullRequests"
          v-model:open="creating"
          :pulls-key="key"
          :provider="integration.provider?.name ?? null"
          :base-url="integration.url"
          @open="pullRequest => router.push(itemRoute(pullRequest.number))"
        />
        <ForgeNewIssueDialog
          v-else
          v-model:open="creating"
          :issues-key="key"
          :provider="integration.provider?.name ?? null"
          :base-url="integration.url"
          @open="issue => router.push(itemRoute(issue.number))"
        />
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label class="relative flex h-8 min-w-48 flex-[2_1_14rem] items-center">
          <Search class="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
          <input
            v-model="search"
            type="search"
            class="h-8 w-full rounded-md border border-input bg-card pr-2 pl-8 text-xs shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
            :placeholder="pullRequests ? 'Search pull requests' : 'Search issues'"
            :aria-label="pullRequests ? 'Search pull requests' : 'Search issues'"
          >
        </label>
        <ForgeFilterMenu
          v-model="author"
          :integration="key"
          field="users"
          name="Author"
          :label="personLabel('Author', query.author)"
          :me="viewer"
        />
        <ForgeFilterMenu
          v-model="assignee"
          :integration="key"
          field="users"
          name="Assignee"
          :label="personLabel('Assignee', query.assignee)"
          :me="viewer"
        />
        <ForgeFilterMenu
          v-if="pullRequests"
          v-model="reviewer"
          :integration="key"
          field="users"
          name="Reviewer"
          :label="personLabel('Reviewer', query.reviewer)"
          :me="viewer"
        />
        <ForgeFilterMenu
          v-model="labels"
          :integration="key"
          field="labels"
          name="Label"
          :label="query.labels.length ? (query.labels.length > 1 ? `${query.labels.length} labels` : `Label: ${query.labels[0]}`) : 'Label'"
          multiple
        />
        <ForgeFilterMenu
          v-model="milestone"
          :integration="key"
          field="milestones"
          name="Milestone"
          :label="query.milestone === null ? 'Milestone' : `Milestone: ${query.milestone}`"
        />
        <Select
          v-if="pullRequests"
          v-model="draft"
          :options="DRAFTS"
          class="w-auto max-w-40 min-w-0 shrink"
          aria-label="Drafts"
        />
        <Select
          v-model="sort"
          :options="SORTS"
          class="w-auto max-w-44 min-w-0 shrink"
          aria-label="Order"
        />
        <Button
          v-if="filtered"
          variant="ghost"
          size="sm"
          class="h-8 px-2 text-xs"
          @click="search = ''; show(tab?.slug ?? null, { ...DEFAULT_FORGE_LIST_QUERY, sort: added.sort })"
        >
          <X class="size-3.5" />
          Clear
        </Button>
      </div>
    </div>
    <p
      v-if="view?.error"
      class="mx-4 mt-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
    >
      {{ view.error }}
    </p>
    <p
      v-else-if="state.error"
      class="mx-4 mt-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
    >
      {{ state.error }}
    </p>
    <p
      v-if="integration.agentActions.length && !configStore.agents.value.length"
      class="mx-4 mt-3 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground"
    >
      Declare agents in <code>adt.agents</code> to start one from here.
    </p>
    <LoadingRows
      v-if="!shown"
      class="px-4 py-3"
      :label="pullRequests ? 'Reading the pull requests' : 'Reading the issues'"
    />
    <div
      v-else
      class="transition-opacity"
      :class="!view?.read && 'opacity-60'"
    >
      <ForgeItemRow
        v-for="entry in shown.entries"
        :key="entry.item.number"
        :entry="entry"
        :integration="integration"
        :to="withListQuery(itemRoute(entry.item.number), listQuery)"
        @start="(action, agent) => startForgeAction(place, entry, action, agent)"
      />
      <p
        v-if="view?.read && !view.entries.length && !view.loading"
        class="border-t px-4 py-6 text-center text-sm text-muted-foreground"
      >
        Nothing here.
      </p>
    </div>
    <div
      ref="end"
      class="flex h-10 items-center justify-center"
    >
      <LoaderCircle
        v-if="view?.loadingMore"
        class="size-4 animate-spin text-muted-foreground"
        role="status"
        aria-label="Reading more"
      />
    </div>
  </div>
</template>

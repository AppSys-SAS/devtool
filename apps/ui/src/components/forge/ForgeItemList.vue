<script setup lang="ts">
import { computed, onMounted, useTemplateRef, watch } from 'vue'
import { type RouteLocationRaw, RouterLink, useRoute, useRouter } from 'vue-router'
import { LoaderCircle } from '@lucide/vue'
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import type { ForgeItemsPayload, IntegrationDefinition } from '@appsys-sas/devtool-shared'
import { forgeCriteriaKeep, forgeEntries } from '@appsys-sas/devtool-shared'
import ForgeItemActions from '@/components/forge/ForgeItemActions.vue'
import ForgeItemSummary from '@/components/forge/ForgeItemSummary.vue'
import type { AgentPlace } from '@/lib/agents'
import { forgeItemIcon, startForgeAction } from '@/lib/forge'
import { formatRelativeDate } from '@/lib/format'
import configStore from '@/stores/config'

const props = defineProps<{
  integration: IntegrationDefinition
  /** The section or project declaring the integration, where the agents work. */
  place: AgentPlace
  /** The items, as last read. */
  state: ForgeItemsPayload
  /** Gives the page of an item from its number. */
  itemRoute: (number: number) => RouteLocationRaw
}>()

const route = useRoute()
const router = useRouter()
const filters = computed(() => props.integration.filters)
const tab = computed({
  get: () => (filters.value.find(filter => filter.slug === route.query.tab) ?? filters.value[0])?.slug ?? '',
  set: (value: string) => void router.replace({ query: { ...route.query, tab: value } })
})

const entries = computed(() => forgeEntries(props.state))
const tabs = computed(() => filters.value.map(filter => ({ ...filter, count: entries.value.filter(entry => forgeCriteriaKeep(filter.criteria, entry)).length })))
const rows = computed(() => {
  const filter = filters.value.find(candidate => candidate.slug === tab.value)
  return (filter ? entries.value.filter(entry => forgeCriteriaKeep(filter.criteria, entry)) : entries.value).map(entry => ({ entry, icon: forgeItemIcon(entry) }))
})

const container = useTemplateRef<HTMLDivElement>('container')

/**
 * Scrolls the row of tabs so that the selected tab is in view.
 */
function revealSelectedTab (): void {
  container.value?.querySelector('[role="tablist"] [data-state="active"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

onMounted(revealSelectedTab)
watch([tab, () => tabs.value.length], revealSelectedTab, { flush: 'post' })
</script>

<template>
  <div
    ref="container"
    class="min-h-0 flex-1 overflow-auto"
  >
    <TabsRoot
      v-model="tab"
      class="flex items-center gap-3 px-4 pt-2"
    >
      <TabsList class="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <TabsTrigger
          v-for="item in tabs"
          :key="item.slug"
          :value="item.slug"
          class="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground data-[state=active]:bg-accent data-[state=active]:text-accent-foreground"
        >
          {{ item.name }}
          <span class="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{{ item.count }}</span>
        </TabsTrigger>
      </TabsList>
      <span class="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
        <span
          v-if="state.loading"
          class="flex items-center gap-1.5"
          role="status"
        ><LoaderCircle class="size-3.5 animate-spin" />Reading</span>
        <template v-else-if="state.updatedAt">Read {{ formatRelativeDate(state.updatedAt) }}</template>
      </span>
    </TabsRoot>
    <p
      v-if="state.error"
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
    <div class="mt-2">
      <div
        v-for="{ entry, icon } in rows"
        :key="entry.item.number"
        class="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-3 border-t px-4 py-2.5 transition-colors hover:bg-accent/30"
      >
        <component
          :is="icon.icon"
          class="mt-0.5 size-4"
          :class="icon.class"
        />
        <div class="min-w-0 space-y-0.5">
          <RouterLink
            :to="itemRoute(entry.item.number)"
            class="text-sm font-medium hover:underline"
          >
            <span
              v-if="entry.kind === 'pullRequests' && entry.item.draft"
              class="text-muted-foreground"
            >Draft: </span>{{ entry.item.title }}
          </RouterLink>
          <ForgeItemSummary :entry="entry" />
        </div>
        <ForgeItemActions
          :entry="entry"
          :forge="integration.provider?.label ?? 'the forge'"
          :actions="integration.agentActions"
          compact
          @start="(action, agent) => startForgeAction(place, entry, action, agent)"
        />
      </div>
      <p
        v-if="!rows.length && state.updatedAt"
        class="border-t px-4 py-6 text-center text-sm text-muted-foreground"
      >
        Nothing here.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { type RouteLocationRaw, RouterLink } from 'vue-router'
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { ArrowLeft } from '@lucide/vue'
import LoadingRows from '@/components/LoadingRows.vue'
import type { ForgeItemsPayload, IntegrationDefinition } from '@appsys-sas/devtool-shared'
import { forgeEntries } from '@appsys-sas/devtool-shared'
import MarkdownPreview from '@/components/files/MarkdownPreview.vue'
import ForgeChangesView from '@/components/forge/ForgeChangesView.vue'
import ForgeItemActions from '@/components/forge/ForgeItemActions.vue'
import ForgeItemSummary from '@/components/forge/ForgeItemSummary.vue'
import ForgeTimeline from '@/components/forge/ForgeTimeline.vue'
import { Button } from '@/components/ui/button'
import type { AgentPlace } from '@/lib/agents'
import { forgeItemIcon, startForgeAction } from '@/lib/forge'
import forgeItemsStore from '@/stores/forge-items'
import gitStore, { forgeChangesKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  integration: IntegrationDefinition
  /** The section or project declaring the integration, where the agents work. */
  place: AgentPlace
  /** The items, as last read. */
  state: ForgeItemsPayload
  /** The key of the items of the integration. */
  forgeKey: string
  /** The page of the list of the items. */
  listRoute: RouteLocationRaw
  /** The number of the item shown. */
  number: number
}>()

const entry = computed(() => forgeEntries(props.state).find(item => item.item.number === props.number) ?? null)
const icon = computed(() => (entry.value ? forgeItemIcon(entry.value) : null))
const timeline = computed(() => forgeItemsStore.timelineOf(props.forgeKey, props.number))
const loadingPrevious = ref(false)
const pullRequest = computed(() => entry.value?.kind === 'pullRequests')
const tab = ref<'conversation' | 'files'>('conversation')
const fileCount = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, null)]?.files.length ?? null)

watch(
  [() => props.forgeKey, () => props.number],
  ([integration, number]) => {
    tab.value = 'conversation'
    wsStore.forgeTimelineRead(integration, number)
  },
  { immediate: true }
)
watch(
  [() => props.forgeKey, () => props.number, pullRequest],
  ([integration, number, isPullRequest]) => {
    if (isPullRequest) {
      wsStore.forgeChangesRead(integration, number, null)
    }
  },
  { immediate: true }
)
watch(timeline, () => {
  loadingPrevious.value = false
})

/**
 * Asks for the events of the timeline before those shown.
 */
function loadPrevious (): void {
  if (timeline.value?.before) {
    loadingPrevious.value = true
    wsStore.forgeTimelineRead(props.forgeKey, props.number, timeline.value.before)
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="w-full shrink-0 space-y-4 px-4 pt-4">
      <Button
        as-child
        size="sm"
        variant="ghost"
        class="gap-1.5"
      >
        <RouterLink :to="listRoute">
          <ArrowLeft class="size-3.5" />
          {{ integration.name }}
        </RouterLink>
      </Button>
      <p
        v-if="!entry"
        class="rounded-md border border-dashed p-4 text-sm text-muted-foreground"
      >
        #{{ number }} is not among the items read last.
      </p>
      <header
        v-else
        class="flex items-start gap-3"
      >
        <component
          :is="icon.icon"
          v-if="icon"
          class="mt-1 size-5 shrink-0"
          :class="icon.class"
        />
        <div class="min-w-0 flex-1 space-y-1.5">
          <h1 class="text-lg font-semibold leading-snug">
            <span
              v-if="entry.kind === 'pullRequests' && entry.item.draft"
              class="text-muted-foreground"
            >Draft: </span>{{ entry.item.title }}
          </h1>
          <ForgeItemSummary :entry="entry" />
        </div>
        <ForgeItemActions
          :entry="entry"
          :forge="integration.provider?.label ?? 'the forge'"
          :actions="integration.agentActions"
          :compact="false"
          @start="(action, agent) => entry && startForgeAction(place, entry, action, agent)"
        />
      </header>
      <TabsRoot
        v-if="entry && pullRequest"
        v-model="tab"
      >
        <TabsList class="flex gap-1 border-b">
          <TabsTrigger
            value="conversation"
            class="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground data-[state=active]:border-foreground data-[state=active]:text-foreground"
          >
            Conversation
          </TabsTrigger>
          <TabsTrigger
            value="files"
            class="-mb-px flex items-center gap-1.5 border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground data-[state=active]:border-foreground data-[state=active]:text-foreground"
          >
            Files
            <span
              v-if="fileCount !== null"
              class="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground"
            >{{ fileCount }}</span>
          </TabsTrigger>
        </TabsList>
      </TabsRoot>
    </div>
    <div
      v-if="entry && pullRequest && tab === 'files'"
      class="flex min-h-0 flex-1 flex-col p-4"
    >
      <ForgeChangesView
        :forge-key="forgeKey"
        :number="number"
      />
    </div>
    <div
      v-else-if="entry"
      class="min-h-0 flex-1 overflow-auto"
    >
      <div class="space-y-4 p-4">
        <section class="rounded-lg border">
          <MarkdownPreview
            v-if="entry.item.body.trim()"
            :source="entry.item.body"
          />
          <p
            v-else
            class="px-6 py-4 text-sm text-muted-foreground"
          >
            No description.
          </p>
        </section>
        <section class="space-y-3">
          <h2 class="text-sm font-semibold">
            Timeline
          </h2>
          <LoadingRows
            v-if="!timeline"
            label="Reading what happened"
            :rows="5"
            icon
            two-lines
          />
          <p
            v-else-if="timeline.error"
            class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          >
            {{ timeline.error }}
          </p>
          <p
            v-else-if="!timeline.events.length && !timeline.before"
            class="text-sm text-muted-foreground"
          >
            Nothing happened yet.
          </p>
          <ForgeTimeline
            v-else
            :events="timeline.events"
            :remaining="timeline.before ? timeline.remaining : 0"
            :loading="loadingPrevious"
            @load-previous="loadPrevious"
          />
        </section>
      </div>
    </div>
  </div>
</template>

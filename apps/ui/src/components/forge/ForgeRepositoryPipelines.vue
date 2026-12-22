<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useIntervalFn } from '@vueuse/core'
import { ChevronDown, GitBranch, LoaderCircle, Play, X } from '@lucide/vue'
import type { ForgeCheckState, ForgePipelineStart, ForgeRunAction, IntegrationDefinition } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import ForgeFilterMenu from '@/components/forge/ForgeFilterMenu.vue'
import ForgePipelines from '@/components/forge/ForgePipelines.vue'
import ForgeStartPipelineDialog from '@/components/forge/ForgeStartPipelineDialog.vue'
import { Button } from '@/components/ui/button'
import { isTextOrNull, useKeptState } from '@/composables/useKeptState'
import { useRouteQuery } from '@/composables/useRouteQuery'
import forgeListsStore from '@/stores/forge-lists'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The identifier of the repository on the Git page. */
  repository: string
  /** The integration listing the pull requests of the repository. */
  integration: IntegrationDefinition
  /** Its key, `<section>[/<project>]/<slug>`. */
  forgeKey: string
}>()

/** The time between two reads while a pipeline started is awaited, and the longest it is, in milliseconds. */
const AWAIT_EVERY = 4000
const AWAIT_FOR = 60_000

/** The states of a pipeline that is not over yet. */
const ACTIVE: ReadonlySet<ForgeCheckState> = new Set(['running', 'pending'])

const route = useRoute()
/** Whether the address is that of the tab, rather than of another page while this one is kept aside. */
const onTab = computed(() => route.name === 'git' && route.params.repository === props.repository && route.params.tab === 'pipelines')
const askedBranch = useRouteQuery('branch')
const pipelineId = useRouteQuery('pipeline')
const jobId = useRouteQuery('job')
const dialog = useRouteQuery('dialog')

/** The branch whose pipelines are shown, null for those of the whole repository. */
const branch = useKeptState(() => `git-pipelines:${props.repository}:branch`, (): string | null => null, isTextOrNull)
watch([onTab, askedBranch], ([shown, asked], [before]) => {
  if (!shown) {
    return
  }
  if (!before && asked === null && branch.value !== null) {
    askedBranch.value = branch.value
    return
  }
  branch.value = asked
}, { immediate: true })

/** The branch shown, as the list of branches reads and writes it. */
const chosenBranch = computed({
  get: () => (branch.value === null ? [] : [branch.value]),
  set: (values: string[]) => show(values[0] ?? null)
})

const forge = computed(() => props.integration.provider?.label ?? 'the forge')
const read = computed(() => forgeListsStore.pipelinesOf(props.forgeKey, branch.value))

/**
 * Shows the last pipelines of a branch, or of the whole repository.
 * @param value The branch, null for the whole repository.
 */
function show (value: string | null): void {
  askedBranch.value = value
  pipelineId.value = null
  jobId.value = null
}

const startOpen = computed({
  get: () => onTab.value && dialog.value === 'pipeline' && read.value?.startable === true,
  set: open => {
    startError.value = null
    dialog.value = open ? 'pipeline' : null
  }
})
const starting = ref(false)
const startError = ref<string | null>(null)

/** The pipeline started that the forge does not list yet: those listed before it, null when unknown, and when to stop. */
const awaited = shallowRef<{ known: ReadonlySet<string> | null, until: number } | null>(null)

/**
 * Does something to a pipeline shown or to one of its jobs.
 * @param action What is done.
 * @returns Why the forge refused it or could not be reached, null once done.
 */
function act (action: ForgeRunAction): Promise<string | null> {
  return forgeListsStore.actOnPipelines(props.forgeKey, branch.value, action)
}

/**
 * Starts a pipeline, then shows those of its branch, or of the whole repository when it was shown, until the forge
 * lists it.
 * @param action The pipeline.
 */
async function start (action: ForgePipelineStart): Promise<void> {
  if (starting.value) {
    return
  }
  const target = branch.value === null ? null : action.branch
  const listed = forgeListsStore.pipelinesOf(props.forgeKey, target)
  const known = listed && new Set(listed.pipelines.map(pipeline => pipeline.id))
  starting.value = true
  startError.value = await forgeListsStore.actOnPipelines(props.forgeKey, target, action)
  starting.value = false
  if (startError.value !== null) {
    return
  }
  awaited.value = { known, until: Date.now() + AWAIT_FOR }
  if (onTab.value) {
    startOpen.value = false
    show(target)
  }
}

watch([awaited, read], ([wait, payload]) => {
  if (wait && payload?.pipelines.some(pipeline => (wait.known ? !wait.known.has(pipeline.id) : ACTIVE.has(pipeline.state)))) {
    awaited.value = null
  }
})
watch([onTab, branch], () => {
  if (!onTab.value) {
    awaited.value = null
  }
})
useIntervalFn(() => {
  if (!awaited.value) {
    return
  }
  if (Date.now() > awaited.value.until) {
    awaited.value = null
  } else if (wsStore.ready.value) {
    forgeListsStore.readPipelines(props.forgeKey, branch.value)
  }
}, AWAIT_EVERY)
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-3 p-4">
    <div class="flex min-w-0 items-center gap-2">
      <ForgeFilterMenu
        v-model="chosenBranch"
        :integration="forgeKey"
        field="branches"
        name="Branches"
        :label="branch ?? 'Whole repository'"
      >
        <template #trigger>
          <button
            type="button"
            class="flex h-8 max-w-80 min-w-40 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
            aria-label="Branch shown"
          >
            <GitBranch class="size-3.5 shrink-0 text-muted-foreground" />
            <span
              class="min-w-0 truncate"
              :class="branch !== null && 'font-mono'"
            >{{ branch ?? "Whole repository" }}</span>
            <ChevronDown class="ml-auto size-3.5 shrink-0 opacity-50" />
          </button>
        </template>
      </ForgeFilterMenu>
      <Hint
        v-if="branch !== null"
        label="Show the whole repository"
      >
        <Button
          size="icon"
          variant="ghost"
          class="size-7 shrink-0"
          aria-label="Show the whole repository"
          @click="show(null)"
        >
          <X class="size-3.5" />
        </Button>
      </Hint>
      <span class="flex-1" />
      <span
        v-if="awaited"
        class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
      >
        <LoaderCircle class="size-3.5 shrink-0 animate-spin" />
        <span class="truncate">Waiting for {{ forge }} to list the pipeline</span>
      </span>
      <Button
        v-if="read?.startable"
        size="sm"
        variant="outline"
        class="h-8 shrink-0 gap-1.5"
        @click="startOpen = true"
      >
        <Play class="size-3.5" />
        Run a pipeline…
      </Button>
    </div>
    <ForgePipelines
      v-model:pipeline-id="pipelineId"
      v-model:job="jobId"
      :forge-key="forgeKey"
      :target="branch"
      :forge="forge"
      :provider="integration.provider?.name ?? null"
      :act="act"
      operable
    />
    <ForgeStartPipelineDialog
      v-model:open="startOpen"
      :integration="forgeKey"
      :branch="branch"
      :busy="starting"
      :error="startError"
      @start="start"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { useIntervalFn, useLocalStorage } from '@vueuse/core'
import { ArrowLeft, Ban, ExternalLink, Play, RefreshCw, RotateCw } from '@lucide/vue'
import type { ForgeCheckState, ForgeJob, ForgeJobOperation, ForgePipeline, ForgePipelineOperation } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import ForgeJobLog from '@/components/forge/ForgeJobLog.vue'
import ForgeJobSections from '@/components/forge/ForgeJobSections.vue'
import ForgePipelineGraph from '@/components/forge/ForgePipelineGraph.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'
import { FORGE_CHECK_STATES } from '@/lib/forge'
import { formatDuration, formatRelativeDate } from '@/lib/format'
import forgeListsStore from '@/stores/forge-lists'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The integration. */
  forgeKey: string
  /** The number of the pull request. */
  number: number
  /** The name of the forge, in the words of the links to its pages. */
  forge: string
}>()

/** The pipeline shown, by its identifier, null for the one holding the job shown, else the last one. */
const pipelineId = defineModel<string | null>('pipeline', { default: null })

/** The job whose log is shown, by its identifier, null to show the jobs of the pipeline. */
const jobId = defineModel<string | null>('job', { default: null })

/** The states of a pipeline or a job that are not over yet. */
const ACTIVE: ReadonlySet<ForgeCheckState> = new Set(['running', 'pending'])

/** The seconds between two reads of the pipelines, then of a log, while they run. */
const PIPELINES_EVERY = 10_000
const LOG_EVERY = 4000

/** The words and icon of each operation on a job or a pipeline. */
const OPERATIONS: Record<ForgeJobOperation, { label: string, icon: typeof Play }> = {
  retry: { label: 'Retry', icon: RotateCw },
  play: { label: 'Run', icon: Play },
  cancel: { label: 'Cancel', icon: Ban }
}

const context = inject(FORGE_ITEM_CONTEXT, null)
const busy = ref<string | null>(null)
const error = ref<string | null>(null)

const read = computed(() => forgeListsStore.pipelinesOf(props.forgeKey, props.number))
const pipelines = computed(() => read.value?.pipelines ?? [])
const pipeline = computed(() => pipelines.value.find(entry => entry.id === pipelineId.value)
  ?? (pipelineId.value === null && jobId.value !== null ? pipelines.value.find(entry => entry.jobs.some(found => found.id === jobId.value)) : undefined)
  ?? pipelines.value[0]
  ?? null)
const job = computed(() => pipeline.value?.jobs.find(entry => entry.id === jobId.value) ?? null)
const log = computed(() => (job.value ? forgeListsStore.jobLogOf(props.forgeKey, props.number, job.value.id) : null))

/** Whether the log of a job is shown step by step, each step folded apart, rather than in one terminal. */
const bySteps = useLocalStorage('devtool-forge-job-log-by-steps', false)

/** The terminal colors and mark of the title of a step or section of a log, by where it stands. */
const SECTION_MARKS: Partial<Record<ForgeCheckState, string>> = {
  success: '\u001B[32m✓',
  failure: '\u001B[31m✗',
  canceled: '\u001B[90m⊘',
  skipped: '\u001B[90m⊘',
  running: '\u001B[33m●'
}

/** The log of the job shown, each step or section under its title, its state and how long it took. */
const logText = computed(() => (log.value?.sections ?? []).map(section => {
  if (section.title === null) {
    return section.log
  }
  const mark = section.state ? `${SECTION_MARKS[section.state] ?? '\u001B[36m▸'} ` : '\u001B[36m▸ '
  const duration = section.duration === null ? '' : ` \u001B[0;90m${formatDuration(section.duration)}`
  const title = `${mark}\u001B[1;36m${section.title}${duration}\u001B[0m`
  return section.log ? `${title}\n${section.log}` : title
}).join('\n'))

/**
 * Reads the pipelines again.
 */
function refresh (): void {
  if (wsStore.ready.value) {
    forgeListsStore.readPipelines(props.forgeKey, props.number)
  }
}

/**
 * Reads the log of the job shown again.
 */
function refreshLog (): void {
  if (job.value && wsStore.ready.value) {
    forgeListsStore.readJobLog(props.forgeKey, props.number, job.value.id)
  }
}

/**
 * Names an operation on the job shown, or on the pipeline shown when no job is.
 * @param operation The operation.
 * @returns Its words, such as `Retry failed jobs`.
 */
function operationLabel (operation: ForgeJobOperation | ForgePipelineOperation): string {
  const suffix = job.value ? '' : operation === 'retry' ? ' failed jobs' : ' pipeline'
  return `${OPERATIONS[operation].label}${suffix}`
}

/**
 * Does something to a job or to the pipeline shown.
 * @param target What is acted on: a job, or the pipeline.
 * @param operation What is done.
 */
async function act (target: { job: ForgeJob } | { pipeline: ForgePipeline }, operation: ForgeJobOperation | ForgePipelineOperation): Promise<void> {
  if (!context || busy.value) {
    return
  }
  const id = 'job' in target ? target.job.id : target.pipeline.id
  busy.value = `${id}:${operation}`
  error.value = await context.act('job' in target
    ? { type: 'job', jobId: id, operation }
    : { type: 'pipeline', pipelineId: id, operation: operation === 'cancel' ? 'cancel' : 'retry' })
  busy.value = null
}

watch([() => props.forgeKey, () => props.number, wsStore.ready], refresh, { immediate: true })
watch(() => job.value?.id, refreshLog, { immediate: true })
useIntervalFn(() => {
  if (pipelines.value.some(entry => ACTIVE.has(entry.state))) {
    refresh()
  }
}, PIPELINES_EVERY)
useIntervalFn(() => {
  if (job.value && ACTIVE.has(job.value.state)) {
    refreshLog()
  }
}, LOG_EVERY)
</script>

<template>
  <div class="@container/pipelines flex min-h-0 flex-1 flex-col">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card @3xl/pipelines:flex-row">
      <aside class="flex max-h-56 w-full shrink-0 flex-col border-b @3xl/pipelines:max-h-none @3xl/pipelines:w-72 @3xl/pipelines:border-r @3xl/pipelines:border-b-0">
        <div class="flex items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
          <span class="flex-1 font-medium text-foreground">Pipelines</span>
          <Button
            size="icon"
            variant="ghost"
            class="size-6"
            title="Read again"
            aria-label="Read the pipelines again"
            @click="refresh"
          >
            <RefreshCw class="size-3.5" />
          </Button>
        </div>
        <div class="min-h-0 flex-1 overflow-auto">
          <LoadingRows
            v-if="!read"
            label="Reading the pipelines"
            :rows="4"
            icon
            two-lines
          />
          <p
            v-else-if="read.error"
            class="m-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            {{ read.error }}
          </p>
          <p
            v-else-if="!pipelines.length"
            class="p-3 text-sm text-muted-foreground"
          >
            No pipeline ran for it.
          </p>
          <button
            v-for="entry in pipelines"
            :key="entry.id"
            type="button"
            class="flex w-full items-start gap-2 border-b px-3 py-2 text-left hover:bg-accent/60"
            :class="entry.id === pipeline?.id && 'bg-accent'"
            @click="pipelineId = entry.id; jobId = null"
          >
            <component
              :is="FORGE_CHECK_STATES[entry.state].icon"
              class="mt-0.5 size-4 shrink-0"
              :class="FORGE_CHECK_STATES[entry.state].class"
            />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-1.5 text-sm">
                <span class="font-medium">{{ entry.label }}</span>
                <span class="truncate text-muted-foreground">{{ entry.name ?? entry.source ?? "" }}</span>
              </span>
              <span class="flex items-center gap-1.5 text-xs text-muted-foreground">
                <code v-if="entry.sha">{{ entry.sha.slice(0, 8) }}</code>
                <span :title="new Date(entry.createdAt).toLocaleString()">{{ formatRelativeDate(entry.createdAt) }}</span>
                <span v-if="entry.duration !== null">· {{ formatDuration(entry.duration) }}</span>
              </span>
            </span>
          </button>
        </div>
      </aside>
      <section
        v-if="pipeline"
        class="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <header class="flex min-w-0 items-center gap-2 border-b px-4 py-2.5 whitespace-nowrap *:shrink-0">
          <Button
            v-if="job"
            size="icon"
            variant="ghost"
            class="size-7"
            title="Back to the jobs"
            aria-label="Back to the jobs"
            @click="jobId = null"
          >
            <ArrowLeft class="size-4" />
          </Button>
          <component
            :is="FORGE_CHECK_STATES[(job ?? pipeline).state].icon"
            class="size-4 shrink-0"
            :class="FORGE_CHECK_STATES[(job ?? pipeline).state].class"
          />
          <span
            class="truncate text-sm font-semibold"
            :class="job && 'min-w-12 shrink!'"
            :title="job ? job.name : undefined"
          >{{ job ? job.name : `Pipeline ${pipeline.label}` }}</span>
          <Badge
            variant="outline"
            class="text-[11px]"
          >
            {{ FORGE_CHECK_STATES[(job ?? pipeline).state].label }}
          </Badge>
          <span
            v-if="!job"
            class="flex min-w-0 shrink! items-center gap-1.5 overflow-hidden text-xs text-muted-foreground"
          >
            <GitAuthorAvatar
              v-if="pipeline.author"
              :name="pipeline.author.name"
              :email="pipeline.author.username"
              :url="pipeline.author.avatarUrl"
              :size="16"
            />
            <span
              v-if="pipeline.author"
              class="text-foreground"
            >{{ pipeline.author.name }}</span>
            <span
              v-if="pipeline.ref"
              class="min-w-0 truncate"
              :title="pipeline.ref"
            >on <code>{{ pipeline.ref }}</code></span>
            <span
              v-if="pipeline.duration !== null"
              class="shrink-0"
            >· {{ formatDuration(pipeline.duration) }}</span>
          </span>
          <span
            v-else
            class="min-w-0 shrink! truncate text-xs text-muted-foreground"
          >
            <span v-if="job.stage">{{ job.stage }}</span>
            <span v-if="job.duration !== null"> · {{ formatDuration(job.duration) }}</span>
            <span v-if="job.allowFailure"> · allowed to fail</span>
          </span>
          <span class="flex-1" />
          <div
            v-if="job && log?.sections?.some(section => section.title !== null)"
            class="flex rounded-md border p-0.5"
            role="group"
            aria-label="How the log is shown"
          >
            <button
              v-for="choice in [false, true]"
              :key="String(choice)"
              type="button"
              class="rounded-sm px-2 py-0.5 text-xs"
              :class="bySteps === choice ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'"
              :aria-pressed="bySteps === choice"
              @click="bySteps = choice"
            >
              {{ choice ? "Steps" : "Terminal" }}
            </button>
          </div>
          <template v-if="context?.permissions?.pipelines">
            <Hint
              v-for="operation in (job ? job.operations : pipeline.operations)"
              :key="operation"
              :label="operationLabel(operation)"
            >
              <Button
                size="sm"
                variant="outline"
                class="h-7 gap-1.5"
                :aria-label="operationLabel(operation)"
                :disabled="busy !== null"
                @click="act(job ? { job } : { pipeline }, operation)"
              >
                <component
                  :is="OPERATIONS[operation].icon"
                  class="size-3.5"
                />
                <span class="hidden @4xl/pipelines:inline">{{ operationLabel(operation) }}</span>
              </Button>
            </Hint>
          </template>
          <Hint
            v-if="(job ?? pipeline).url"
            :label="`Open on ${forge}`"
          >
            <Button
              as-child
              size="icon"
              variant="ghost"
              class="size-7"
            >
              <a
                :href="(job ?? pipeline).url ?? undefined"
                target="_blank"
                rel="noopener noreferrer"
                :aria-label="`Open on ${forge}`"
              >
                <ExternalLink class="size-3.5" />
              </a>
            </Button>
          </Hint>
        </header>
        <p
          v-if="error"
          class="border-b bg-destructive/5 px-4 py-1.5 text-xs text-destructive"
        >
          {{ error }}
        </p>
        <template v-if="job">
          <p
            v-if="log?.truncated"
            class="border-b px-4 py-1.5 text-xs text-muted-foreground"
          >
            The log is long: only its end is shown.
          </p>
          <p
            v-if="log?.error"
            class="m-4 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            {{ log.error }}
          </p>
          <LoadingRows
            v-else-if="!log"
            class="p-4"
            label="Reading the log"
            :rows="6"
          />
          <p
            v-else-if="!log.sections?.length"
            class="p-4 text-sm text-muted-foreground"
          >
            The job wrote nothing yet.
          </p>
          <ForgeJobSections
            v-else-if="bySteps"
            :key="job.id"
            :sections="log.sections"
          />
          <ForgeJobLog
            v-else
            :log="logText"
          />
        </template>
        <div
          v-else
          class="min-h-0 flex-1 overflow-auto p-4"
        >
          <ForgePipelineGraph
            :jobs="pipeline.jobs"
            :operable="context?.permissions?.pipelines === true"
            :busy="busy !== null"
            @open="id => jobId = id"
            @act="(entry, operation) => act({ job: entry }, operation)"
          />
        </div>
      </section>
    </div>
  </div>
</template>

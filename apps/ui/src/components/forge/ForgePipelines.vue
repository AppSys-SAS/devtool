<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, useTemplateRef, watch } from 'vue'
import { useIntervalFn, useLocalStorage } from '@vueuse/core'
import { ArrowLeft, Download, ExternalLink, LoaderCircle, Play, RefreshCw } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import type { ForgeArtifact, ForgeArtifactsPayload, ForgeCheckState, ForgeJob, ForgeJobOperation, ForgePipeline, ForgePipelineOperation, ForgePipelineTarget, ForgeRunAction } from '@appsys-sas/devtool-shared'
import { forgePipelinesName } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import ForgeJobLog from '@/components/forge/ForgeJobLog.vue'
import ForgeJobSections from '@/components/forge/ForgeJobSections.vue'
import ForgeLoadMore from '@/components/forge/ForgeLoadMore.vue'
import ForgePipelineGraph from '@/components/forge/ForgePipelineGraph.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FORGE_CHECK_STATES, forgeOperation } from '@/lib/forge'
import { hoverUsername } from '@/lib/forge-hover'
import { formatBytes, formatDuration, formatRelativeDate } from '@/lib/format'
import forgeListsStore from '@/stores/forge-lists'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The integration. */
  forgeKey: string
  /** Whose pipelines are shown: the number of a pull request, a branch, or null for the whole repository. */
  target: ForgePipelineTarget
  /** The name of the forge, in the words of the links to its pages. */
  forge: string
  /** The name of the forge, telling what it allows, null when unknown. */
  provider: string | null
  /** Whether the person may act on the pipelines and their jobs. */
  operable: boolean
  /** Does something to a pipeline or a job, and gives why the forge refused it, null once done. */
  act: (action: ForgeRunAction) => Promise<string | null>
  /** Runs a new pipeline, and gives why the forge refused it, null once done; absent when none is run from here. */
  run?: () => Promise<string | null>
}>()

/** The pipeline shown, by its identifier, null for the one holding the job shown, else the last one. */
const pipelineId = defineModel<string | null>('pipelineId', { default: null })

/** The job whose log is shown, by its identifier, null to show the jobs of the pipeline. */
const jobId = defineModel<string | null>('job', { default: null })

/** The states of a pipeline or a job that are not over yet. */
const ACTIVE: ReadonlySet<ForgeCheckState> = new Set(['running', 'pending'])

/** The seconds between two reads of the pipelines, then of a log, while they run. */
const PIPELINES_EVERY = 10_000
const LOG_EVERY = 4000

const busy = ref<string | null>(null)
const error = ref<string | null>(null)

const read = computed(() => forgeListsStore.pipelinesOf(props.forgeKey, props.target))
const pipelines = computed(() => read.value?.pipelines ?? [])

/** The pipeline the address names, or the one holding the job it names, undefined when it names none read yet. */
const named = computed(() => (pipelineId.value !== null
  ? pipelines.value.find(entry => entry.id === pipelineId.value)
  : jobId.value === null ? undefined : pipelines.value.find(entry => entry.jobs.some(found => found.id === jobId.value))))

/** Whether the address names a pipeline or a job not among those read yet, while older pipelines follow. */
const seeking = computed(() => (pipelineId.value !== null || jobId.value !== null) && !named.value && read.value?.more === true && !read.value.error)

const pipeline = computed(() => named.value ?? (seeking.value ? null : pipelines.value[0] ?? null))
const job = computed(() => pipeline.value?.jobs.find(entry => entry.id === jobId.value) ?? null)
const log = computed(() => (job.value ? forgeListsStore.jobLogOf(props.forgeKey, props.target, job.value.id) : null))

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
    forgeListsStore.readPipelines(props.forgeKey, props.target)
  }
}

/** Whether the pipelines asked for last are awaited. */
const reading = computed(() => forgeListsStore.readingPipelines(props.forgeKey, props.target))

/**
 * Reads one more page of older pipelines, or, after a read that failed, the same pipelines again.
 */
function readOlder (): void {
  if (wsStore.ready.value) {
    forgeListsStore.readPipelines(props.forgeKey, props.target, !read.value?.error)
  }
}

/**
 * Reads the log of the job shown again.
 */
function refreshLog (): void {
  if (job.value && wsStore.ready.value) {
    forgeListsStore.readJobLog(props.forgeKey, props.target, job.value.id)
  }
}

/**
 * Does something to a job or to the pipeline shown, the operation being one the forge offers it.
 * @param on What is acted on: a job, or the pipeline.
 * @param operation What is done.
 */
async function operate (on: { job: ForgeJob } | { pipeline: ForgePipeline }, operation: ForgeJobOperation | ForgePipelineOperation): Promise<void> {
  if (!props.operable || busy.value) {
    return
  }
  const action: ForgeRunAction | null = 'job' in on
    ? (on.job.operations.find(entry => entry === operation) ? { type: 'job', jobId: on.job.id, operation: operation as ForgeJobOperation } : null)
    : (on.pipeline.operations.find(entry => entry === operation) ? { type: 'pipeline', pipelineId: on.pipeline.id, operation: operation as ForgePipelineOperation } : null)
  if (!action) {
    return
  }
  busy.value = `${'job' in on ? on.job.id : on.pipeline.id}:${operation}`
  error.value = await props.act(action)
  busy.value = null
}

/**
 * Runs a new pipeline, then reads the pipelines again.
 */
async function runPipeline (): Promise<void> {
  if (!props.run || busy.value) {
    return
  }
  busy.value = 'run'
  error.value = await props.run()
  busy.value = null
  refresh()
}

/** The files the pipeline shown kept, null until they are read when the menu opens. */
const artifacts = ref<ForgeArtifactsPayload | null>(null)

/** The files offered: those of the pipeline, or the archive of the job shown, which GitLab lists under the job. */
const offered = computed(() => (artifacts.value?.artifacts ?? []).filter(artifact => !job.value || artifact.id === job.value.id))

/** Whether files are offered where the pipeline or job shown stands: GitHub keeps them by run only. */
const artifactsShown = computed(() => !job.value || props.provider === 'gitlab')

const artifactsTrigger = useTemplateRef<{ $el: HTMLElement }>('artifactsTrigger')
/** The button the menu of the files opens from, which the hint around it hides from the menu. */
const artifactsAnchor = computed(() => artifactsTrigger.value?.$el)

/**
 * Reads the files the pipeline shown kept, each time their menu opens.
 * @param open Whether the menu opens.
 */
async function readArtifacts (open: boolean): Promise<void> {
  const shown = pipeline.value
  if (!open || !shown) {
    return
  }
  artifacts.value = null
  const read = await forgeListsStore.readArtifacts(props.forgeKey, props.target, shown.id)
  if (pipeline.value?.id === shown.id) {
    artifacts.value = read
  }
}

/**
 * Downloads a file the pipeline shown kept, through the devtool, which reads it from the forge as it is downloaded.
 * @param artifact The file.
 */
async function download (artifact: ForgeArtifact): Promise<void> {
  const shown = pipeline.value
  if (!shown || busy.value) {
    return
  }
  busy.value = `artifact:${artifact.id}`
  const answer = await forgeListsStore.artifactAddress(props.forgeKey, shown.id, artifact.id)
  busy.value = null
  error.value = answer.error
  if (answer.address) {
    const link = document.createElement('a')
    link.href = answer.address
    link.download = `${artifact.job ? `${artifact.job}-` : ''}${artifact.name}${artifact.name.toLowerCase().endsWith('.zip') ? '' : '.zip'}`
    document.body.append(link)
    link.click()
    link.remove()
  }
}

/** Whether the page holding the pipelines is shown, rather than kept aside: nothing is read again meanwhile. */
const active = ref(true)
onActivated(() => {
  if (!active.value) {
    active.value = true
    refresh()
    refreshLog()
  }
})
onDeactivated(() => {
  active.value = false
})

watch([() => props.forgeKey, () => props.target], () => {
  error.value = null
})
watch([() => props.forgeKey, () => props.target, wsStore.ready], refresh, { immediate: true })
watch([seeking, reading], ([sought, waiting]) => {
  if (sought && !waiting) {
    readOlder()
  }
}, { immediate: true })
watch(() => job.value?.id, refreshLog, { immediate: true })
watch(() => [job.value?.id, job.value?.state] as const, ([id, state], [beforeId, beforeState]) => {
  if (id === beforeId && beforeState && ACTIVE.has(beforeState) && state && !ACTIVE.has(state)) {
    refreshLog()
  }
})
useIntervalFn(() => {
  if (active.value && pipelines.value.some(entry => ACTIVE.has(entry.state))) {
    refresh()
  }
}, PIPELINES_EVERY)
useIntervalFn(() => {
  if (active.value && job.value && (ACTIVE.has(job.value.state) || log.value?.later)) {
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
          <Hint
            v-if="run"
            label="Run pipeline"
          >
            <Button
              size="icon"
              variant="ghost"
              class="size-6"
              aria-label="Run pipeline"
              :disabled="busy !== null"
              @click="runPipeline"
            >
              <LoaderCircle
                v-if="busy === 'run'"
                class="size-3.5 animate-spin"
              />
              <Play
                v-else
                class="size-3.5"
              />
            </Button>
          </Hint>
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
            v-else-if="read.error && !pipelines.length"
            class="m-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            {{ read.error }}
          </p>
          <p
            v-else-if="!pipelines.length"
            class="p-3 text-sm text-muted-foreground"
          >
            No pipeline ran yet.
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
              <code
                v-if="typeof target !== 'number' && entry.ref && entry.ref !== target"
                class="block truncate text-xs text-muted-foreground"
              >{{ entry.ref }}</code>
              <span class="flex items-center gap-1.5 text-xs text-muted-foreground">
                <code v-if="entry.sha">{{ entry.sha.slice(0, 8) }}</code>
                <span :title="new Date(entry.createdAt).toLocaleString()">{{ formatRelativeDate(entry.createdAt) }}</span>
                <span v-if="entry.duration !== null">· {{ formatDuration(entry.duration) }}</span>
              </span>
            </span>
          </button>
          <ForgeLoadMore
            v-if="pipelines.length"
            :read="pipelines.length"
            :total="null"
            noun="pipelines"
            :loading="reading"
            :more="read?.more === true"
            :error="read?.error ?? null"
            @next="readOlder"
          />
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
            <span
              v-if="pipeline.author"
              class="flex items-center gap-1.5 text-foreground"
              :data-forge-key="forgeKey"
              :data-forge-user="hoverUsername(pipeline.author)"
            >
              <GitAuthorAvatar
                :name="pipeline.author.name"
                :email="pipeline.author.username"
                :url="pipeline.author.avatarUrl"
                :size="16"
              />
              {{ pipeline.author.name }}
            </span>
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
          <DropdownMenuRoot
            v-if="artifactsShown"
            @update:open="readArtifacts"
          >
            <Hint label="Download artifacts">
              <DropdownMenuTrigger as-child>
                <Button
                  ref="artifactsTrigger"
                  size="sm"
                  variant="outline"
                  class="h-7 gap-1.5"
                  aria-label="Download artifacts"
                >
                  <LoaderCircle
                    v-if="busy?.startsWith('artifact:')"
                    class="size-3.5 animate-spin"
                  />
                  <Download
                    v-else
                    class="size-3.5"
                  />
                  <span class="hidden @4xl/pipelines:inline">Artifacts</span>
                </Button>
              </DropdownMenuTrigger>
            </Hint>
            <DropdownMenuPortal>
              <DropdownMenuContent
                :reference="artifactsAnchor"
                align="end"
                :side-offset="4"
                :collision-padding="8"
                class="z-50 max-h-80 w-72 overflow-y-auto rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
              >
                <p class="px-2 pt-1 pb-1.5 text-xs font-semibold">
                  Download artifacts
                </p>
                <p
                  v-if="!artifacts"
                  class="flex items-center gap-2 px-2 py-1.5 text-muted-foreground"
                >
                  <LoaderCircle class="size-3.5 animate-spin" />
                  Reading the artifacts
                </p>
                <p
                  v-else-if="artifacts.error"
                  class="px-2 py-1.5 text-destructive"
                >
                  {{ artifacts.error }}
                </p>
                <p
                  v-else-if="!offered.length"
                  class="px-2 py-1.5 text-muted-foreground"
                >
                  No artifacts found
                </p>
                <DropdownMenuItem
                  v-for="artifact in offered"
                  :key="artifact.id"
                  class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-disabled:opacity-50 data-highlighted:bg-accent"
                  :disabled="artifact.expired || busy !== null"
                  @select="download(artifact)"
                >
                  <Download class="size-3.5 shrink-0 text-muted-foreground" />
                  <span class="min-w-0 flex-1 truncate">{{ artifact.job ?? artifact.name }}</span>
                  <span class="shrink-0 text-xs text-muted-foreground">{{ artifact.expired ? "expired" : artifact.size === null ? "" : formatBytes(artifact.size) }}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenuRoot>
          <template v-if="operable">
            <Hint
              v-for="operation in (job ? job.operations : pipeline.operations)"
              :key="operation"
              :label="forgeOperation(operation, job).label"
            >
              <Button
                size="sm"
                variant="outline"
                class="h-7 gap-1.5"
                :aria-label="forgeOperation(operation, job).label"
                :disabled="busy !== null"
                @click="operate(job ? { job } : { pipeline }, operation)"
              >
                <component
                  :is="forgeOperation(operation, job).icon"
                  class="size-3.5"
                />
                <span class="hidden @4xl/pipelines:inline">{{ forgeOperation(operation, job).label }}</span>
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
            v-if="log?.later"
            class="flex min-w-0 items-center gap-2 border-b px-4 py-1.5 text-xs text-muted-foreground"
          >
            <span class="min-w-0 flex-1 truncate">{{ forge }} gives the log of each step once it ends.</span>
            <a
              v-if="job.url"
              :href="job.url"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex shrink-0 items-center gap-1 text-primary hover:underline"
            >
              Follow live on {{ forge }}
              <ExternalLink class="size-3" />
            </a>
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
            :later="log.later"
            :state-key="`${forgePipelinesName(forgeKey, target)}:${job.id}`"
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
            :operable="operable"
            :busy="busy !== null"
            @open="id => jobId = id"
            @act="(entry, operation) => operate({ job: entry }, operation)"
          />
        </div>
      </section>
    </div>
  </div>
</template>

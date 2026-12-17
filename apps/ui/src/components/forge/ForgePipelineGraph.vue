<script setup lang="ts">
import { type Component, computed, ref, useTemplateRef, watch } from 'vue'
import { useLocalStorage, useResizeObserver } from '@vueuse/core'
import { Ban, CircleAlert, Play, RotateCw } from '@lucide/vue'
import type { ForgeCheckState, ForgeJob, ForgeJobOperation } from '@appsys-sas/devtool-shared'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FORGE_CHECK_STATES } from '@/lib/forge'
import { formatDuration } from '@/lib/format'

const props = defineProps<{
  /** The jobs of the pipeline. */
  jobs: ForgeJob[]
  /** Whether the person may act on the jobs here. */
  operable: boolean
  /** Whether an operation is running, the buttons then disabled. */
  busy: boolean
}>()

const emit = defineEmits<{
  /** Asks to show the log of a job. */
  open: [job: string]
  /** Asks to do something to a job. */
  act: [job: ForgeJob, operation: ForgeJobOperation]
}>()

/** The words and icon of each operation on a job. */
const OPERATIONS: Record<ForgeJobOperation, { label: string, icon: typeof Play }> = {
  retry: { label: 'Retry', icon: RotateCw },
  play: { label: 'Run', icon: Play },
  cancel: { label: 'Cancel', icon: Ban }
}

/** How the jobs are grouped when the forge gives stages: by stage, or by the jobs they wait for. */
const grouping = useLocalStorage<'stage' | 'needs'>('devtool-forge-pipeline-grouping', 'stage')
/** Whether the lines from each job to the jobs waiting for it are drawn. */
const showLinks = useLocalStorage('devtool-forge-pipeline-links', true)
/** The job under the pointer, whose links stand out. */
const hovered = ref<string | null>(null)

/** Whether the forge gives the stages of the jobs, offering to group them by stage. */
const staged = computed(() => props.jobs.some(job => job.stage !== null))
/** Whether the jobs are laid out by the jobs they wait for. */
const byNeeds = computed(() => !staged.value || grouping.value === 'needs')

/** The columns of the graph: the stages in the order they run, or the jobs placed after those they wait for. */
const columns = computed((): { name: string | null, jobs: ForgeJob[], state: ForgeCheckState }[] => {
  const found = new Map<string, ForgeJob[]>()
  const levels = byNeeds.value ? jobLevels(props.jobs) : null
  for (const job of props.jobs) {
    const column = levels ? String(levels.get(job.id) ?? 0) : job.stage ?? ''
    found.set(column, [...(found.get(column) ?? []), job])
  }
  const ordered = levels ? [...found].sort(([first], [second]) => Number(first) - Number(second)) : [...found]
  return ordered.map(([name, jobs]) => ({ name: levels ? null : name, jobs, state: stageState(jobs) }))
})

/**
 * Tells where a stage stands from its jobs, as the forges show it.
 * @param jobs The jobs of the stage.
 * @returns The state of the stage.
 */
function stageState (jobs: ForgeJob[]): ForgeCheckState {
  const states = jobs.map(job => (job.allowFailure && job.state === 'failure' ? 'success' : job.state))
  const order: ForgeCheckState[] = ['failure', 'running', 'pending', 'manual', 'canceled', 'success', 'skipped', 'neutral']
  return order.find(state => states.includes(state)) ?? 'neutral'
}

/**
 * Places each job in the column after the last of the jobs it waits for, as the forges draw their graphs.
 * @param jobs The jobs of a pipeline.
 * @returns The column of each job, from 0, by its identifier.
 */
function jobLevels (jobs: ForgeJob[]): Map<string, number> {
  const byId = new Map(jobs.map(job => [job.id, job]))
  const levels = new Map<string, number>()
  const levelOf = (job: ForgeJob, seen: Set<string>): number => {
    const known = levels.get(job.id)
    if (known !== undefined) {
      return known
    }
    const waited = job.needs.flatMap(id => {
      const need = byId.get(id)
      return need && !seen.has(id) ? [levelOf(need, new Set([...seen, id])) + 1] : []
    })
    const level = Math.max(0, ...waited)
    levels.set(job.id, level)
    return level
  }
  for (const job of jobs) {
    levelOf(job, new Set([job.id]))
  }
  return levels
}

/**
 * Tells how a job is drawn: a failure allowed to fail as a warning, as the forges show it.
 * @param job The job.
 * @returns Its icon, the class coloring it and its words.
 */
function jobLook (job: ForgeJob): { icon: Component, class: string, label: string } {
  return job.allowFailure && job.state === 'failure'
    ? { icon: CircleAlert, class: 'text-orange-500', label: 'Failed, allowed to fail' }
    : FORGE_CHECK_STATES[job.state]
}

/** The jobs the job under the pointer waits for, with itself, standing out while it is hovered. */
const highlighted = computed(() => {
  const job = props.jobs.find(entry => entry.id === hovered.value)
  return job ? new Set([job.id, ...job.needs]) : null
})

const graph = useTemplateRef<HTMLElement>('graph')
/** The lines from each job to the jobs waiting for it, as SVG paths in the room of the graph. */
const links = ref<{ path: string, from: string, to: string }[]>([])

/**
 * Draws the lines from each job to the jobs waiting for it, from the right edge of one to the left edge of the other.
 */
function drawLinks (): void {
  const room = graph.value
  if (!room || !byNeeds.value || !showLinks.value) {
    links.value = []
    return
  }
  const origin = room.getBoundingClientRect()
  const boxes = new Map([...room.querySelectorAll<HTMLElement>('[data-job]')].map(element => [element.dataset.job ?? '', element.getBoundingClientRect()]))
  const drawn: { path: string, from: string, to: string }[] = []
  for (const job of props.jobs) {
    const to = boxes.get(job.id)
    for (const need of job.needs) {
      const from = boxes.get(need)
      if (!to || !from) {
        continue
      }
      const start = { x: from.right - origin.left, y: from.top + from.height / 2 - origin.top }
      const end = { x: to.left - origin.left, y: to.top + to.height / 2 - origin.top }
      const middle = (start.x + end.x) / 2
      drawn.push({ path: `M ${start.x} ${start.y} C ${middle} ${start.y}, ${middle} ${end.y}, ${end.x} ${end.y}`, from: need, to: job.id })
    }
  }
  links.value = drawn
}

watch([columns, graph, showLinks], drawLinks, { flush: 'post' })
useResizeObserver(graph, drawLinks)
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
      <div
        v-if="staged"
        class="flex items-center gap-2"
      >
        <span class="font-medium">Group jobs by</span>
        <div
          class="flex rounded-md border p-0.5"
          role="group"
          aria-label="Group jobs by"
        >
          <button
            v-for="choice in (['stage', 'needs'] as const)"
            :key="choice"
            type="button"
            class="rounded-sm px-2 py-0.5"
            :class="grouping === choice ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'"
            :aria-pressed="grouping === choice"
            @click="grouping = choice"
          >
            {{ choice === "stage" ? "Stage" : "Job dependencies" }}
          </button>
        </div>
      </div>
      <label
        v-if="byNeeds && jobs.some(job => job.needs.length)"
        class="flex items-center gap-2 font-medium"
      >
        <Checkbox v-model="showLinks" />
        Show dependencies
      </label>
    </div>
    <div
      ref="graph"
      class="relative flex w-max gap-12"
    >
      <svg
        v-if="links.length"
        class="pointer-events-none absolute inset-0 size-full overflow-visible"
        aria-hidden="true"
      >
        <path
          v-for="(link, index) in links"
          :key="index"
          :d="link.path"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="transition-colors"
          :class="!highlighted ? 'text-muted-foreground/40' : highlighted.has(link.from) && link.to === hovered ? 'text-primary' : 'text-muted-foreground/15'"
        />
      </svg>
      <div
        v-for="(column, index) in columns"
        :key="column.name ?? index"
        class="relative w-64 shrink-0 self-start rounded-xl border bg-muted/30 p-1.5"
      >
        <span
          v-if="column.name !== null && index > 0"
          class="absolute top-5 -left-12 h-0.5 w-12 bg-border"
          aria-hidden="true"
        />
        <h3
          v-if="column.name !== null"
          class="flex items-center gap-1.5 px-2.5 pt-1 pb-2 text-sm font-semibold"
        >
          <component
            :is="FORGE_CHECK_STATES[column.state].icon"
            class="size-4"
            :class="FORGE_CHECK_STATES[column.state].class"
          />
          {{ column.name }}
        </h3>
        <div class="rounded-lg bg-background p-1">
          <div
            v-for="job in column.jobs"
            :key="job.id"
            :data-job="job.id"
            class="flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-opacity hover:bg-accent/60"
            :class="highlighted && !highlighted.has(job.id) && 'opacity-50'"
            @mouseenter="hovered = job.id"
            @mouseleave="hovered = null"
          >
            <component
              :is="jobLook(job).icon"
              class="size-5 shrink-0"
              :class="jobLook(job).class"
            />
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              :title="`${job.name} · ${jobLook(job).label}${job.allowFailure ? ' · allowed to fail' : ''}`"
              @click="emit('open', job.id)"
            >
              <span class="block text-sm break-words">{{ job.name }}</span>
              <span
                v-if="byNeeds && job.stage"
                class="block text-xs text-muted-foreground"
              >{{ job.stage }}</span>
            </button>
            <span
              v-if="job.duration !== null"
              class="shrink-0 text-[11px] text-muted-foreground tabular-nums"
            >{{ formatDuration(job.duration) }}</span>
            <template v-if="operable">
              <Button
                v-for="operation in job.operations"
                :key="operation"
                size="icon"
                variant="secondary"
                class="size-7 shrink-0 rounded-full"
                :title="`${OPERATIONS[operation].label} ${job.name}`"
                :aria-label="`${OPERATIONS[operation].label} ${job.name}`"
                :disabled="busy"
                @click="emit('act', job, operation)"
              >
                <component
                  :is="OPERATIONS[operation].icon"
                  class="size-3.5"
                />
              </Button>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

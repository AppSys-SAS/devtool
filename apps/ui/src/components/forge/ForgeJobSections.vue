<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { ChevronRight } from '@lucide/vue'
import type { ForgeJobLogSection } from '@appsys-sas/devtool-shared'
import ForgeJobLog from '@/components/forge/ForgeJobLog.vue'
import { Button } from '@/components/ui/button'
import { useKeptState } from '@/composables/useKeptState'
import { FORGE_CHECK_STATES } from '@/lib/forge'
import { formatDuration } from '@/lib/format'

const props = defineProps<{
  /** The steps or sections of the log, in their order. */
  sections: ForgeJobLogSection[]
  /** Whether the forge gives the log of a step only once it ends. */
  later?: boolean
  /** Names the job shown, the steps opened kept for the session under it; kept for the time it is shown when absent. */
  stateKey?: string
}>()

/**
 * Tells whether a value read back is a list of places in the log.
 * @param value The value.
 * @returns Whether it is one.
 */
function isIndexList (value: unknown): value is number[] {
  return Array.isArray(value) && value.every(entry => Number.isInteger(entry) && entry >= 0)
}

/**
 * Tells why a step or section shows no text.
 * @param section The step or section.
 * @returns The sentence shown in place of its text.
 */
function emptyText (section: ForgeJobLogSection): string {
  if (section.state === 'skipped') {
    return 'Skipped.'
  }
  if (props.later && section.state === 'running') {
    return 'Shown once the step ends.'
  }
  return props.later && section.state === 'pending' ? 'Not started yet.' : 'Nothing written.'
}

/** The places in the log of the steps opened, kept under {@link props.stateKey} when given. */
const openedPlaces = props.stateKey === undefined
  ? ref<number[]>([])
  : useKeptState(() => `forge-job-steps:${props.stateKey ?? ''}`, () => [], isIndexList)
/** The steps opened, by their place in the log, those the log no longer holds left out. */
const opened = computed(() => new Set(openedPlaces.value.filter(index => index < props.sections.length)))

/** Whether every step is opened, and whether every step is closed. */
const allOpened = computed(() => props.sections.every((_section, index) => opened.value.has(index)))
const allClosed = computed(() => opened.value.size === 0)

/**
 * Opens every step, or closes them all.
 * @param open Whether they are opened.
 */
function setAll (open: boolean): void {
  openedPlaces.value = open ? props.sections.map((_section, index) => index) : []
}

watch(() => props.sections.length, (count, before) => {
  if (before !== undefined && count < before) {
    setAll(false)
  }
})

/**
 * Opens a step, or closes it.
 * @param index Its place in the log.
 */
function toggle (index: number): void {
  openedPlaces.value = opened.value.has(index) ? [...opened.value].filter(entry => entry !== index) : [...opened.value, index]
}

const scroller = useTemplateRef<HTMLElement>('scroller')
const content = useTemplateRef<HTMLElement>('content')
/** Whether a step is running, the log growing. */
const running = computed(() => props.sections.some(section => section.state === 'running'))
/** Whether the steps follow the end of the log while it grows, as they do while scrolled to their bottom. */
let following = true
watch(() => props.stateKey, () => {
  following = true
})
useEventListener(scroller, 'scroll', () => {
  const element = scroller.value
  if (element) {
    following = Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop) <= 1
  }
}, { passive: true })
useResizeObserver(content, () => {
  if (running.value && following && scroller.value) {
    scroller.value.scrollTop = scroller.value.scrollHeight
  }
})
</script>

<template>
  <div
    ref="scroller"
    class="min-h-0 flex-1 overflow-auto"
  >
    <div ref="content">
      <div class="flex items-center justify-end gap-1 border-b px-4 py-1">
        <Button
          size="sm"
          variant="ghost"
          class="h-6 text-xs"
          :disabled="allOpened"
          @click="setAll(true)"
        >
          Expand all
        </Button>
        <Button
          size="sm"
          variant="ghost"
          class="h-6 text-xs"
          :disabled="allClosed"
          @click="setAll(false)"
        >
          Collapse all
        </Button>
      </div>
      <template
        v-for="(section, index) in sections"
        :key="index"
      >
        <ForgeJobLog
          v-if="section.title === null"
          :log="section.log"
          whole
        />
        <section
          v-else
          class="border-b"
        >
          <button
            type="button"
            class="flex w-full min-w-0 items-center gap-2 px-4 py-1.5 text-left text-sm hover:bg-accent/60"
            :aria-expanded="opened.has(index)"
            @click="toggle(index)"
          >
            <ChevronRight
              class="size-3.5 shrink-0 text-muted-foreground transition-transform"
              :class="opened.has(index) && 'rotate-90'"
            />
            <component
              :is="FORGE_CHECK_STATES[section.state].icon"
              v-if="section.state"
              class="size-4 shrink-0"
              :class="FORGE_CHECK_STATES[section.state].class"
            />
            <span
              class="min-w-0 flex-1 truncate"
              :title="section.title"
            >{{ section.title }}</span>
            <span
              v-if="section.duration !== null"
              class="shrink-0 text-xs text-muted-foreground tabular-nums"
            >{{ formatDuration(section.duration) }}</span>
          </button>
          <template v-if="opened.has(index)">
            <ForgeJobLog
              v-if="section.log.trim()"
              :log="section.log"
              whole
            />
            <p
              v-else
              class="px-10 pb-2 text-xs text-muted-foreground"
            >
              {{ emptyText(section) }}
            </p>
          </template>
        </section>
      </template>
    </div>
  </div>
</template>

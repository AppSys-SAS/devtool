<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** The date the history starts at, as git reads it: an instant in UTC or a time before now; null from the first commit. */
const since = defineModel<string | null>('since', { required: true })
/** The date the history ends at, an instant in UTC; null up to now. */
const until = defineModel<string | null>('until', { required: true })

/** The periods offered at once, each by the time it starts at. */
const PRESETS = [
  { label: 'Any time', since: null },
  { label: 'Last 24 hours', since: '1.day.ago' },
  { label: 'Last 7 days', since: '1.week.ago' },
  { label: 'Last 30 days', since: '1.month.ago' },
  { label: 'Last year', since: '1.year.ago' }
] as const

/** The units a period before now is counted in. */
const UNITS = ['hour', 'day', 'week', 'month', 'year'] as const

const open = ref(false)
const count = ref(2)
const unit = ref<typeof UNITS[number]>('week')
const from = ref('')
const to = ref('')

/** The preset chosen, null for another period. */
const preset = computed(() => (until.value === null ? PRESETS.find(entry => entry.since === since.value) ?? null : null))

/**
 * Writes an instant as a date input shows it, in the time zone of the browser.
 * @param instant The instant, in UTC.
 * @returns The text of the input.
 */
function localInput (instant: string): string {
  const date = new Date(instant)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

/**
 * Writes a date of the history in a few words.
 * @param date The date.
 * @returns The words.
 */
function describe (date: string): string {
  const relative = /^(\d+)\.(\w+?)s?\.ago$/.exec(date)
  if (relative) {
    return `${relative[1]} ${relative[2]}${relative[1] === '1' ? '' : 's'} ago`
  }
  return new Date(date).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}

/** The period chosen, in a few words. */
const label = computed(() => {
  if (preset.value) {
    return preset.value.label
  }
  const relative = since.value !== null && until.value === null ? /^(\d+)\.(\w+?)s?\.ago$/.exec(since.value) : null
  if (relative) {
    return `Last ${relative[1]} ${relative[2]}${relative[1] === '1' ? '' : 's'}`
  }
  if (since.value && until.value) {
    return `${describe(since.value)} – ${describe(until.value)}`
  }
  return since.value ? `Since ${describe(since.value)}` : `Until ${describe(until.value ?? '')}`
})

/** Whether the interval typed can be applied: one end at least, the start before the end. */
const canApply = computed(() => (from.value !== '' || to.value !== '') && (!from.value || !to.value || new Date(from.value) <= new Date(to.value)))

/**
 * Fills the fields with the period chosen each time the menu opens.
 * @param value Whether the menu is open.
 */
function opened (value: boolean): void {
  open.value = value
  if (value) {
    from.value = since.value && !since.value.endsWith('.ago') ? localInput(since.value) : ''
    to.value = until.value ? localInput(until.value) : ''
  }
}

/**
 * Shows the history of a period and closes the menu.
 * @param start The date it starts at, null from the first commit.
 * @param end The date it ends at, null up to now.
 */
function choose (start: string | null, end: string | null): void {
  since.value = start
  until.value = end
  open.value = false
}

const ITEM_CLASS = 'relative flex w-full items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-left text-sm hover:bg-accent'
const FIELD_CLASS = 'h-7 min-w-0 rounded-sm border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:border-ring'
</script>

<template>
  <PopoverRoot
    :open="open"
    @update:open="opened"
  >
    <PopoverTrigger as-child>
      <button
        type="button"
        :class="cn('flex h-8 max-w-56 min-w-24 flex-1 basis-24 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-xs shadow-xs outline-none dark:bg-input/30 dark:hover:bg-input/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50', (since || until) && 'border-primary/50')"
        aria-label="Period"
        :title="label"
      >
        <span class="min-w-0 truncate">{{ label }}</span>
        <ChevronDown class="size-4 shrink-0 opacity-50" />
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 flex w-80 max-w-(--reka-popover-content-available-width) flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <button
          v-for="entry in PRESETS"
          :key="entry.label"
          type="button"
          :class="ITEM_CLASS"
          @click="choose(entry.since, null)"
        >
          <Check
            v-if="preset === entry"
            class="absolute left-2 size-3.5"
          />
          {{ entry.label }}
        </button>
        <div class="my-1 h-px bg-border" />
        <form
          class="flex items-center gap-1.5 px-2 py-1"
          aria-label="Last period"
          @submit.prevent="choose(`${count}.${unit}s.ago`, null)"
        >
          <span class="text-sm">Last</span>
          <input
            v-model.number="count"
            type="number"
            min="1"
            max="9999"
            required
            :class="cn(FIELD_CLASS, 'w-16')"
            aria-label="How many"
          >
          <select
            v-model="unit"
            :class="cn(FIELD_CLASS, 'flex-1 bg-popover')"
            aria-label="Unit"
          >
            <option
              v-for="entry in UNITS"
              :key="entry"
              :value="entry"
            >
              {{ entry }}{{ count === 1 ? '' : 's' }}
            </option>
          </select>
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            class="h-7 px-2 text-xs"
          >
            Apply
          </Button>
        </form>
        <div class="my-1 h-px bg-border" />
        <form
          class="flex flex-col gap-1.5 px-2 py-1"
          aria-label="Interval"
          @submit.prevent="choose(from ? new Date(from).toISOString() : null, to ? new Date(new Date(to).getTime() + 59_999).toISOString() : null)"
        >
          <label class="flex items-center gap-2 text-sm">
            <span class="w-10 shrink-0">From</span>
            <input
              v-model="from"
              type="datetime-local"
              :class="cn(FIELD_CLASS, 'flex-1')"
              aria-label="From"
            >
          </label>
          <label class="flex items-center gap-2 text-sm">
            <span class="w-10 shrink-0">To</span>
            <input
              v-model="to"
              type="datetime-local"
              :class="cn(FIELD_CLASS, 'flex-1')"
              aria-label="To"
            >
          </label>
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            class="h-7 self-end px-2 text-xs"
            :disabled="!canApply"
            :title="canApply ? undefined : 'Give a start or an end, the start before the end'"
          >
            Apply
          </Button>
        </form>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

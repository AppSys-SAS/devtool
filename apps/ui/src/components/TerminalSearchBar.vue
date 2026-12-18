<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, useTemplateRef, watch } from 'vue'
import { CaseSensitive, Regex, WholeWord } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { TerminalSearchFlags } from '@/lib/terminal-search'
import { cn } from '@/lib/utils'

const props = defineProps<{
  /** The position of the current match, -1 when none is current, and the number of matches, as the terminal told them. */
  results: { index: number, count: number }
}>()

const emit = defineEmits<{
  /** Asks to find the text in the terminal, above the current match or below it, keeping it while it still matches. */
  find: [query: string, flags: TerminalSearchFlags, backwards: boolean, incremental: boolean]
  /** Asks to clear the matches. */
  clear: []
  /** The search closed, the terminal taking the keyboard again. */
  close: []
}>()

/** Whether the search shows. */
const open = defineModel<boolean>('open', { required: true })

/** The options of the search. */
const OPTIONS = [
  { key: 'caseSensitive', label: 'Match case', icon: CaseSensitive },
  { key: 'wholeWord', label: 'Match whole word', icon: WholeWord },
  { key: 'regex', label: 'Use regular expression', icon: Regex }
] as const
/** The fewest characters searched. */
const MIN_LENGTH = 3
/** How long after the last key the text typed is searched, in milliseconds. */
const TYPING_MS = 250

const field = useTemplateRef<InstanceType<typeof Input>>('field')
/** The text searched, kept here unless the parent keeps it. */
const query = defineModel<string>('query', { default: '' })
/** The options of the search, kept here unless the parent keeps them. */
const flags = defineModel<TerminalSearchFlags>('flags', { default: () => ({ caseSensitive: false, wholeWord: false, regex: false }) })
let typed: ReturnType<typeof setTimeout> | null = null

const invalid = computed(() => flags.value.regex && !isPattern(query.value))
/** What the search found, in words, empty while the text is too short. */
const count = computed(() => {
  const { index, count: total } = props.results
  if (query.value.length < MIN_LENGTH) {
    return ''
  }
  if (invalid.value) {
    return 'Invalid regex'
  }
  if (!total) {
    return 'No results'
  }
  return index < 0 ? `${total}` : `${index + 1}/${total}`
})

/**
 * Tells whether a text is a valid regular expression.
 * @param text The text.
 * @returns Whether it is valid.
 */
function isPattern (text: string): boolean {
  try {
    RegExp(text)
    return true
  } catch {
    return false
  }
}

/**
 * Drops the search planned while the text or the options are changed.
 */
function cancelTyped (): void {
  if (typed !== null) {
    clearTimeout(typed)
    typed = null
  }
}

/**
 * Finds the text searched with the options chosen at once, the search planned while typing dropped, its matches
 * cleared while the text is too short, or not a valid regular expression when looked for as one.
 * @param backwards Whether the text is looked for above the current match.
 * @param incremental Whether the current match stays while it still matches the text, as when the text is typed.
 */
function search (backwards: boolean, incremental = false): void {
  cancelTyped()
  if (query.value.length < MIN_LENGTH || invalid.value) {
    emit('clear')
    return
  }
  emit('find', query.value, flags.value, backwards, incremental)
}

/**
 * Opens the search, its text searched again, or goes back to it when open, its text selected.
 */
function show (): void {
  if (!open.value) {
    open.value = true
    search(true, true)
  }
  void nextTick(() => {
    const input = field.value?.$el as HTMLInputElement | undefined
    input?.focus()
    input?.select()
  })
}

/**
 * Closes the search, its matches cleared.
 */
function close (): void {
  open.value = false
  cancelTyped()
  emit('clear')
  emit('close')
}

/**
 * Turns an option of the search on or off.
 * @param key The option.
 */
function toggle (key: keyof TerminalSearchFlags): void {
  flags.value = { ...flags.value, [key]: !flags.value[key] }
}

watch([query, flags], () => {
  cancelTyped()
  if (open.value) {
    typed = setTimeout(() => search(true, true), TYPING_MS)
  }
})
onBeforeUnmount(cancelTyped)

defineExpose({
  show,
  hide: close,
  /** Finds the text searched again, as in another terminal shown in its place. */
  searchAgain: () => {
    if (open.value) {
      search(true, true)
    }
  }
})
</script>

<template>
  <div
    v-show="open"
    role="search"
    class="flex items-center gap-2 rounded-md border bg-background p-2 shadow-sm"
  >
    <div class="relative min-w-0 flex-1">
      <Input
        ref="field"
        v-model="query"
        placeholder="Search..."
        class="pr-[5.25rem]"
        :aria-invalid="invalid || undefined"
        @keydown.enter.exact.prevent="search(true)"
        @keydown.shift.enter.prevent="search(false)"
        @keydown.esc.prevent.stop="close"
      />
      <div
        role="group"
        aria-label="Search options"
        class="absolute inset-y-0 right-1.5 flex items-center gap-0.5"
      >
        <button
          v-for="option in OPTIONS"
          :key="option.key"
          type="button"
          :title="option.label"
          :aria-label="option.label"
          :aria-pressed="flags[option.key]"
          :class="cn(
            'flex size-6 items-center justify-center rounded transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
            flags[option.key] ? 'bg-primary/15 text-foreground ring-1 ring-primary/40' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
          )"
          @mousedown.prevent
          @click="toggle(option.key)"
        >
          <component
            :is="option.icon"
            class="size-3.5"
          />
        </button>
      </div>
    </div>
    <span
      v-if="count"
      role="status"
      class="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
    >{{ count }}</span>
    <Button
      size="sm"
      variant="secondary"
      @click="search(true)"
    >
      Prev
    </Button>
    <Button
      size="sm"
      variant="secondary"
      @click="search(false)"
    >
      Next
    </Button>
    <Button
      size="sm"
      variant="ghost"
      @click="close"
    >
      Close
    </Button>
  </div>
</template>

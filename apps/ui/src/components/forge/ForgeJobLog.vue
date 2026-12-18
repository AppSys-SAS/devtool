<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { Search } from '@lucide/vue'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import Hint from '@/components/Hint.vue'
import TerminalSearchBar from '@/components/TerminalSearchBar.vue'
import { TerminalSearch, type TerminalSearchFlags } from '@/lib/terminal-search'
import appearanceStore from '@/stores/appearance'

const props = defineProps<{
  /** The text of the log, with its terminal colors. */
  log: string
  /** Whether the terminal grows to show every line of the log, rather than filling the room it is given; it then offers no search. */
  whole?: boolean
}>()

/** The escape sequence hiding the cursor of a terminal. */
const HIDE_CURSOR = '\u001b[?25l'

const root = useTemplateRef<HTMLDivElement>('root')
const host = useTemplateRef<HTMLDivElement>('host')
const searchBar = useTemplateRef<InstanceType<typeof TerminalSearchBar>>('searchBar')
const searchOpen = ref(false)
const searchResults = ref({ index: -1, count: 0 })
const fit = new FitAddon()
const terminal = new Terminal({
  convertEol: true,
  disableStdin: true,
  cursorStyle: 'bar',
  cursorInactiveStyle: 'none',
  fontSize: 12,
  lineHeight: 1.15,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, Courier New, monospace',
  scrollback: 100_000,
  allowProposedApi: true,
  theme: appearanceStore.terminalTheme.value
})
terminal.loadAddon(fit)
const search = new TerminalSearch(terminal, (index, count) => {
  searchResults.value = { index, count }
})

/**
 * Finds a text in the log.
 * @param query The text.
 * @param flags How the text is matched.
 * @param backwards Whether the text is looked for above the current match.
 * @param incremental Whether the current match stays while it still matches the text.
 */
function find (query: string, flags: TerminalSearchFlags, backwards: boolean, incremental: boolean): void {
  search.find(query, flags, backwards, incremental)
}

/**
 * Opens the search of the log on the search shortcut of the system, Cmd+F or Ctrl+F, when the keyboard is in the log.
 * @param event The key pressed.
 */
function onSearchShortcut (event: KeyboardEvent): void {
  if (!props.whole && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    event.stopPropagation()
    searchBar.value?.show()
  }
}

/** The width the terminal was laid out for last, in pixels. */
let laidOutWidth = 0

/**
 * Sizes the terminal: to the room it is given, or, when it shows the whole log, to the width it is given and as many
 * rows as the log takes once its long lines wrap.
 */
function layout (): void {
  if (!props.whole) {
    fit.fit()
    return
  }
  const columns = fit.proposeDimensions()?.cols
  if (!columns) {
    return
  }
  terminal.resize(columns, terminal.rows)
  const buffer = terminal.buffer.active
  let used = buffer.length
  while (used > 1 && !buffer.getLine(used - 1)?.translateToString(true)) {
    used -= 1
  }
  terminal.resize(columns, used)
}

/**
 * Writes the log again, the terminal following its end when it showed it.
 * @param log The text of the log.
 */
function show (log: string): void {
  const buffer = terminal.buffer.active
  const atEnd = buffer.viewportY >= buffer.baseY
  const line = buffer.viewportY
  terminal.reset()
  terminal.write(`${log}${HIDE_CURSOR}`, () => {
    if (props.whole) {
      layout()
    } else if (atEnd) {
      terminal.scrollToBottom()
    } else {
      terminal.scrollToLine(line)
    }
    search.again()
  })
}

onMounted(() => {
  if (host.value) {
    terminal.open(host.value)
    laidOutWidth = host.value.clientWidth
    layout()
    show(props.log)
  }
})
watch(() => props.log, show)
watch(appearanceStore.terminalTheme, theme => {
  terminal.options.theme = theme
  search.refreshShade()
})
useResizeObserver(host, () => {
  const width = host.value?.clientWidth ?? 0
  if (host.value?.isConnected && width > 0 && (!props.whole || width !== laidOutWidth)) {
    laidOutWidth = width
    layout()
  }
})
onBeforeUnmount(() => {
  terminal.dispose()
})
</script>

<template>
  <div
    ref="root"
    class="relative overflow-hidden p-2"
    :class="!whole && 'min-h-0 flex-1'"
    :style="{ background: appearanceStore.terminalTheme.value.background }"
    @keydown.capture="onSearchShortcut"
  >
    <template v-if="!whole">
      <TerminalSearchBar
        ref="searchBar"
        v-model:open="searchOpen"
        class="absolute top-2 right-4 z-10 w-[calc(100%-2rem)] max-w-xl"
        :results="searchResults"
        @find="find"
        @clear="search.clear()"
        @close="terminal.focus()"
      />
      <Hint
        v-if="!searchOpen"
        label="Search the log"
        keys="⌘F"
      >
        <button
          type="button"
          class="absolute top-2 right-4 z-10 flex size-7 items-center justify-center rounded-md border bg-background/80 text-muted-foreground shadow-xs hover:text-foreground"
          aria-label="Search the log"
          @click="searchBar?.show()"
        >
          <Search class="size-3.5" />
        </button>
      </Hint>
    </template>
    <div
      ref="host"
      class="w-full"
      :class="!whole && 'h-full'"
    />
  </div>
</template>

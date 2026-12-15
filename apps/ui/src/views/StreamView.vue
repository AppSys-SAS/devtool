<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowDownToLine, CaseSensitive, Eraser, Info, Play, Regex, RotateCcw, Search, Square, Trash2, WholeWord } from '@lucide/vue'
import router from '@/router'
import PortConflictBanner from '@/components/PortConflictBanner.vue'
import SidebarToggle from '@/components/SidebarToggle.vue'
import WorktreeMark from '@/components/WorktreeMark.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { runDirectoryCommand } from '@/lib/directory-commands'
import { type StreamTerminal, streamTerminal, type TerminalSearchFlags } from '@/lib/stream-terminals'
import { cn } from '@/lib/utils'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'

const props = withDefaults(
  defineProps<{
    streamSlug: string
    projectSlug?: string | null
    directorySlug?: string | null
  }>(),
  {
    projectSlug: null,
    directorySlug: null
  }
)

const sectionElement = ref<HTMLElement | null>(null)
const terminalElement = ref<HTMLElement | null>(null)
const atBottom = ref(true)
const searchVisible = ref(false)
const searchQuery = ref('')
const searchResults = ref({ index: -1, count: 0 })
const searchFlags = ref<TerminalSearchFlags>({ caseSensitive: false, wholeWord: false, regex: false })
const SEARCH_OPTIONS = [
  { key: 'caseSensitive', label: 'Match case', icon: CaseSensitive },
  { key: 'wholeWord', label: 'Match whole word', icon: WholeWord },
  { key: 'regex', label: 'Use regular expression', icon: Regex }
] as const
const SEARCH_MIN_LENGTH = 3
const SEARCH_TYPING_MS = 250
const searchInvalid = computed(() => searchFlags.value.regex && !isPattern(searchQuery.value))
const searchCount = computed(() => {
  const { index, count } = searchResults.value
  if (searchQuery.value.length < SEARCH_MIN_LENGTH) {
    return ''
  }
  if (searchInvalid.value) {
    return 'Invalid regex'
  }
  if (!count) {
    return 'No results'
  }
  return index < 0 ? `${count}` : `${index + 1}/${count}`
})
const withInformation = ref(false)

const stream = computed(
  () =>
    configStore.commandStreams.value.find(item => {
      if (item.slug !== props.streamSlug) {
        return false
      }

      if (props.projectSlug && item.projectSlug !== props.projectSlug) {
        return false
      }

      if (props.directorySlug && item.directorySlug !== props.directorySlug) {
        return false
      }

      return true
    }) ?? null
)
const outputStoreRef = computed(() => (stream.value ? configStore.getCommandStreamsOutput(stream.value.slug) : null))
const cwd = computed(() => stream.value?.cwd ?? 'N/A')
const runningDate = computed(() => (stream.value?.runningDate ? formatDate(stream.value.runningDate) : null))
const stoppedDate = computed(() =>
  stream.value?.stoppedDate ? formatDate(stream.value.stoppedDate, stream.value.runningDate ?? undefined) : null
)

const args = computed(() => Object.values(stream.value?.args ?? {}).map(value => `${value}`))
const exitCode = computed(() => stream.value?.exitCode ?? null)
const env = computed(() => Object.entries(stream.value?.env ?? {}).map(([key, value]) => `${key}=${value}`))
const fullName = computed(() => stream.value?.name ?? 'N/A')
/** The actions of the toolbar, by state of the command, their label shown when the toolbar is wide enough. */
const toolbarActions = computed(() => {
  const stopped = Boolean(stream.value?.stoppedDate)
  return [
    ...(stopped
      ? [{ label: 'Start', icon: Play, run: actionStart }]
      : [{ label: 'Stop', icon: Square, run: actionStop }, { label: 'Restart', icon: RotateCcw, run: actionRestart }]),
    { label: 'Search', icon: Search, run: toggleSearch },
    { label: 'Clear', icon: Eraser, run: actionClear },
    ...(stopped ? [{ label: 'Close', icon: Trash2, run: actionClose }] : [])
  ]
})

let shown: StreamTerminal | null = null
let resizeObserver: ResizeObserver | null = null
let typedSearch: ReturnType<typeof setTimeout> | null = null

function formatDate (value: number, diffWith?: number): string {
  const date = new Date(value)
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  const seconds = String(date.getSeconds()).padStart(2, '0')
  const milliseconds = String(date.getMilliseconds()).padStart(3, '0')
  const str = `${hours}:${minutes}:${seconds}.${milliseconds}`

  if (typeof diffWith === 'number') {
    const diff = Math.round((value - diffWith) / 100) / 10
    if (diff < 5 * 60) {
      return `${str} (${diff}s)`
    }
    return `${str} (${Math.round((diff / 60) * 10) / 10} min)`
  }

  return str
}

/**
 * Shows the terminal of the stream, kept alive between the views showing it, in place of the one shown before, once
 * both the stream and the element of the view exist, the element followed for its size, the search open run in it,
 * the terminal taking the keyboard otherwise.
 */
function showTerminal (): void {
  shown?.hide(terminalElement.value)
  shown = null
  resizeObserver?.disconnect()
  const store = outputStoreRef.value
  if (!store || !terminalElement.value) {
    return
  }
  resizeObserver?.observe(terminalElement.value)
  shown = streamTerminal(props.streamSlug, store)
  shown.show(terminalElement.value, {
    clear: actionClear,
    endOfInput: () => {
      if (stream.value?.stoppedDate) {
        actionClose()
      }
    },
    scrolled: value => {
      atBottom.value = value
    },
    searched: (index, count) => {
      searchResults.value = { index, count }
    }
  })
  if (searchVisible.value) {
    search(true, true)
  } else {
    shown.focus()
  }
}

/**
 * Shows the last line of the terminal, which then follows the output.
 */
function scrollToBottom (): void {
  shown?.scrollToBottom()
}

/**
 * Fits the terminal shown to its view.
 */
function fitTerminal (): void {
  shown?.fit()
}

/**
 * Opens the search of the terminal, or closes it when open.
 */
function toggleSearch (): void {
  if (searchVisible.value) {
    closeSearch()
    return
  }
  openSearch()
}

/**
 * Opens the search of the terminal, its text searched again, or goes back to it when open, its text selected.
 */
function openSearch (): void {
  if (!searchVisible.value) {
    searchVisible.value = true
    search(true, true)
  }
  void nextTick(() => {
    const input = document.getElementById('stream-search-input')
    if (input instanceof HTMLInputElement) {
      input.focus()
      input.select()
    }
  })
}

/**
 * Closes the search of the terminal, the terminal taking the keyboard again.
 */
function closeSearch (): void {
  searchVisible.value = false
  cancelTypedSearch()
  shown?.clearSearch()
  shown?.focus()
}

/**
 * Opens the search of the terminal on the search shortcut of the system, Cmd+F or Ctrl+F, instead of the search of
 * the browser, unless the view shows no terminal or the keyboard is in a dialog or in a field outside the view.
 * @param event The key pressed.
 */
function onSearchShortcut (event: KeyboardEvent): void {
  const section = sectionElement.value
  if (!section) {
    return
  }
  const target = event.target instanceof HTMLElement ? event.target : null
  const elsewhere = target !== null && !section.contains(target)
    && (target.closest('[role="dialog"]') !== null || target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  if (!elsewhere && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    event.stopPropagation()
    openSearch()
  }
}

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
 * Finds the text searched in the terminal with the options chosen at once, the search planned while typing dropped,
 * its matches cleared while the text is too short, or not a valid regular expression when looked for as one.
 * @param backwards Whether the text is looked for above the current match.
 * @param incremental Whether the current match stays while it still matches the text, as when the text is typed.
 */
function search (backwards: boolean, incremental = false): void {
  cancelTypedSearch()
  if (searchQuery.value.length < SEARCH_MIN_LENGTH || searchInvalid.value) {
    shown?.clearSearch()
    return
  }
  shown?.find(searchQuery.value, searchFlags.value, backwards, incremental)
}

/**
 * Drops the search planned while the text or the options are changed.
 */
function cancelTypedSearch (): void {
  if (typedSearch !== null) {
    clearTimeout(typedSearch)
    typedSearch = null
  }
}

/**
 * Finds the next match of the text searched in the terminal.
 */
function searchNext (): void {
  search(false)
}

/**
 * Finds the previous match of the text searched in the terminal.
 */
function searchPrevious (): void {
  search(true)
}

/**
 * Turns an option of the search on or off.
 * @param key The option.
 */
function toggleSearchFlag (key: keyof TerminalSearchFlags): void {
  searchFlags.value = { ...searchFlags.value, [key]: !searchFlags.value[key] }
}

/**
 * Starts the command of the stream again, the terminal taking the keyboard.
 */
function actionStart (): void {
  wsStore.updateCommandStream(props.streamSlug, 'start')
  shown?.focus()
}

function actionStop (): void {
  wsStore.updateCommandStream(props.streamSlug, 'stop')
}

/**
 * Restarts the command of the stream, the terminal taking the keyboard.
 */
function actionRestart (): void {
  wsStore.updateCommandStream(props.streamSlug, 'restart')
  shown?.focus()
}

/**
 * Starts the command of the configuration the stream runs again, in a terminal of its own, its inputs asked again as
 * the configuration declares them now; the stream itself is left as it is.
 */
function startAgain (): void {
  const current = stream.value
  const command = current?.projectSlug && current.directorySlug && current.command
    ? configStore.getDirectory(current.projectSlug, current.directorySlug)?.directory.extras[current.command]
    : undefined
  if (command && current?.projectSlug && current.directorySlug) {
    runDirectoryCommand(current.projectSlug, current.directorySlug, command)
  }
}

/**
 * Clears the terminal here at once, and asks the server to forget its output so that no reload nor other
 * interface shows it again.
 */
function actionClear (): void {
  configStore.getCommandStreamsOutput(props.streamSlug)?.clear()
  wsStore.streamClear(props.streamSlug)
}

function actionClose (): void {
  wsStore.updateCommandStream(props.streamSlug, 'close')
}

onMounted(() => {
  resizeObserver = new ResizeObserver(() => fitTerminal())
  window.addEventListener('resize', fitTerminal)
  window.addEventListener('keydown', onSearchShortcut, true)
  showTerminal()
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('resize', fitTerminal)
  window.removeEventListener('keydown', onSearchShortcut, true)
  cancelTypedSearch()
  shown?.hide(terminalElement.value)
  shown = null
  resizeObserver = null
})

watch([searchQuery, searchFlags], () => {
  cancelTypedSearch()
  if (searchVisible.value) {
    typedSearch = setTimeout(() => search(true, true), SEARCH_TYPING_MS)
  }
})

watch(
  [outputStoreRef, terminalElement],
  () => {
    showTerminal()
  },
  { flush: 'post' }
)

watch(
  () => [wsStore.ready.value, stream.value] as const,
  ([ready, currentStream]) => {
    if (!ready || currentStream) {
      return
    }

    if (props.projectSlug && props.directorySlug) {
      void router.replace({ name: 'directory', params: { projectSlug: props.projectSlug, directorySlug: props.directorySlug } })
      return
    }

    if (props.projectSlug) {
      void router.replace({ name: 'project', params: { projectSlug: props.projectSlug } })
      return
    }

    void router.replace({ name: 'dashboard' })
  },
  { immediate: true }
)

watch(
  () => stream.value?.unread,
  unread => {
    if (unread && stream.value) {
      configStore.markAsRead(stream.value.slug)
    }
  },
  { immediate: true }
)
</script>

<template>
  <section
    v-if="stream"
    ref="sectionElement"
    class="relative flex h-full min-h-0 flex-col bg-(--terminal-background)"
  >
    <div
      v-if="searchVisible"
      role="search"
      class="absolute right-4 top-4 z-50 flex w-full max-w-xl items-center gap-2 rounded-md border bg-background p-2 shadow-sm"
    >
      <div class="relative min-w-0 flex-1">
        <Input
          id="stream-search-input"
          v-model="searchQuery"
          placeholder="Search..."
          class="pr-[5.25rem]"
          :aria-invalid="searchInvalid || undefined"
          @keydown.enter.exact.prevent="searchPrevious"
          @keydown.shift.enter.prevent="searchNext"
          @keydown.esc.prevent="closeSearch"
        />
        <div
          role="group"
          aria-label="Search options"
          class="absolute inset-y-0 right-1.5 flex items-center gap-0.5"
        >
          <button
            v-for="option in SEARCH_OPTIONS"
            :key="option.key"
            type="button"
            :title="option.label"
            :aria-label="option.label"
            :aria-pressed="searchFlags[option.key]"
            :class="cn(
              'flex size-6 items-center justify-center rounded transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              searchFlags[option.key] ? 'bg-primary/15 text-foreground ring-1 ring-primary/40' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
            )"
            @mousedown.prevent
            @click="toggleSearchFlag(option.key)"
          >
            <component
              :is="option.icon"
              class="size-3.5"
            />
          </button>
        </div>
      </div>
      <span
        v-if="searchCount"
        role="status"
        class="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
      >{{ searchCount }}</span>
      <Button
        size="sm"
        variant="secondary"
        @click="searchPrevious"
      >
        Prev
      </Button>
      <Button
        size="sm"
        variant="secondary"
        @click="searchNext"
      >
        Next
      </Button>
      <Button
        size="sm"
        variant="ghost"
        @click="closeSearch"
      >
        Close
      </Button>
    </div>

    <div class="relative min-h-0 flex-1 px-1">
      <div
        ref="terminalElement"
        class="h-full w-full overflow-hidden"
      />
      <Button
        v-if="!atBottom"
        size="icon"
        variant="secondary"
        class="absolute right-6 bottom-3 z-10 shadow-md"
        aria-label="Scroll to bottom"
        title="Scroll to bottom"
        @click="scrollToBottom"
      >
        <ArrowDownToLine class="size-4" />
      </Button>
    </div>

    <section
      v-if="withInformation"
      class="mx-3 rounded-t-md border border-b-0 bg-muted/70 p-3 text-sm"
    >
      <div class="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
        <p>
          <strong>CWD:</strong> {{ cwd }}
        </p>
        <p v-if="runningDate">
          <strong>Running:</strong> {{ runningDate }}
        </p>
        <p v-if="stoppedDate">
          <strong>Stopped:</strong> {{ stoppedDate }}
        </p>
        <p v-if="exitCode !== null">
          <strong>Exit Code:</strong> {{ exitCode }}
        </p>
        <p v-if="args !== null">
          <strong>Args:</strong> {{ args }}
        </p>
        <p v-if="env !== null">
          <strong>ENV Variables:</strong> {{ env }}
        </p>
      </div>
    </section>

    <div
      v-if="stream.outdated"
      data-testid="stream-outdated"
      class="mx-3 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-sky-500/40 bg-sky-500/10 p-2 text-sm"
    >
      <Info class="size-4 shrink-0 text-sky-600 dark:text-sky-400" />
      <p class="min-w-0 flex-1">
        {{ stream.outdated === 'inputs'
          ? 'The inputs of this command changed in the configuration: start it again to type them and take its new values.'
          : 'The configuration gives this command other values than those it was started with.' }}
      </p>
      <Button
        v-if="stream.outdated === 'inputs'"
        size="sm"
        class="shrink-0"
        @click="startAgain"
      >
        Start it again
      </Button>
      <Button
        v-else
        size="sm"
        class="shrink-0"
        @click="stream.stoppedDate ? actionStart() : actionRestart()"
      >
        {{ stream.stoppedDate ? 'Start with the new values' : 'Restart with the new values' }}
      </Button>
    </div>

    <PortConflictBanner
      v-if="stream.portConflict"
      :conflict="stream.portConflict"
      @resolve="wsStore.resolvePortConflict(stream.slug, $event)"
    />

    <footer class="@container mx-3 mb-3 mt-2 flex items-center gap-1 rounded-md border bg-card p-2">
      <SidebarToggle
        side="left"
        class="size-8 shrink-0"
      />
      <Button
        v-for="action in toolbarActions"
        :key="action.label"
        size="sm"
        variant="secondary"
        :title="action.label"
        :aria-label="action.label"
        @click="action.run"
      >
        <component
          :is="action.icon"
          class="size-3.5 @xl:mr-1"
        />
        <span class="hidden @xl:inline">{{ action.label }}</span>
      </Button>
      <Separator
        orientation="vertical"
        class="mx-1 h-6 shrink-0"
      />
      <p class="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {{ fullName }}
      </p>
      <WorktreeMark :project-slug="stream.projectSlug" />
      <Button
        size="sm"
        variant="ghost"
        @click="withInformation = !withInformation"
      >
        {{ withInformation ? "Hide Details" : "Details" }}
      </Button>
      <SidebarToggle
        side="right"
        class="size-8 shrink-0"
      />
    </footer>
  </section>
</template>

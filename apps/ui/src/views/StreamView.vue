<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { ArrowDownToLine, Eraser, Info, Play, RotateCcw, Search, Square, Trash2 } from '@lucide/vue'
import router from '@/router'
import PortConflictBanner from '@/components/PortConflictBanner.vue'
import SidebarToggle from '@/components/SidebarToggle.vue'
import TerminalSearchBar from '@/components/TerminalSearchBar.vue'
import WorktreeMark from '@/components/WorktreeMark.vue'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { isBoolean, isText, useKeptState } from '@/composables/useKeptState'
import { runDirectoryCommand } from '@/lib/directory-commands'
import { type StreamTerminal, streamTerminal } from '@/lib/stream-terminals'
import type { TerminalSearchFlags } from '@/lib/terminal-search'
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

/**
 * Tells whether a value read back is a set of options of a search.
 * @param value The value.
 * @returns Whether it is one.
 */
function isSearchFlags (value: unknown): value is TerminalSearchFlags {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const flags = value as Record<string, unknown>
  return isBoolean(flags.caseSensitive) && isBoolean(flags.wholeWord) && isBoolean(flags.regex)
}

/**
 * Names a state of the view kept for the terminal shown.
 * @param name The name of the state.
 * @returns The name it is kept under.
 */
function streamState (name: string): string {
  return `stream:${props.streamSlug}:${name}`
}

const searchVisible = useKeptState(() => streamState('search-open'), () => false, isBoolean)
const searchQuery = useKeptState(() => streamState('search-query'), () => '', isText)
const searchFlags = useKeptState(() => streamState('search-flags'), (): TerminalSearchFlags => ({ caseSensitive: false, wholeWord: false, regex: false }), isSearchFlags)
const searchResults = ref({ index: -1, count: 0 })
const searchBar = useTemplateRef<InstanceType<typeof TerminalSearchBar>>('searchBar')
const withInformation = useKeptState(() => streamState('details'), () => false, isBoolean)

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
    searchBar.value?.searchAgain()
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
    searchBar.value?.hide()
    return
  }
  searchBar.value?.show()
}

/**
 * Finds a text in the terminal shown.
 * @param query The text.
 * @param flags How the text is matched.
 * @param backwards Whether the text is looked for above the current match.
 * @param incremental Whether the current match stays while it still matches the text.
 */
function findInTerminal (query: string, flags: TerminalSearchFlags, backwards: boolean, incremental: boolean): void {
  shown?.find(query, flags, backwards, incremental)
}

/**
 * Removes the matches of the search from the terminal shown.
 */
function clearTerminalSearch (): void {
  shown?.clearSearch()
}

/**
 * Gives the keyboard back to the terminal shown.
 */
function focusTerminal (): void {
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
    searchBar.value?.show()
  }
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
  shown?.hide(terminalElement.value)
  shown = null
  resizeObserver = null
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
    <TerminalSearchBar
      ref="searchBar"
      v-model:open="searchVisible"
      v-model:query="searchQuery"
      v-model:flags="searchFlags"
      class="absolute right-4 top-4 z-50 w-full max-w-xl"
      :results="searchResults"
      @find="findInTerminal"
      @clear="clearTerminalSearch"
      @close="focusTerminal"
    />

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
      <WorktreeMark
        :project-slug="stream.projectSlug"
        :cwd="stream.cwd"
      />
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

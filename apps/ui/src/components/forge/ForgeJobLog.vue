<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import appearanceStore from '@/stores/appearance'

const props = defineProps<{
  /** The text of the log, with its terminal colors. */
  log: string
  /** Whether the terminal grows to show every line of the log, rather than filling the room it is given. */
  whole?: boolean
}>()

/** The escape sequence hiding the cursor of a terminal. */
const HIDE_CURSOR = '\u001b[?25l'

const host = useTemplateRef<HTMLDivElement>('host')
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
  theme: appearanceStore.terminalTheme.value
})
terminal.loadAddon(fit)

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
    class="overflow-hidden p-2"
    :class="!whole && 'min-h-0 flex-1'"
    :style="{ background: appearanceStore.terminalTheme.value.background }"
  >
    <div
      ref="host"
      class="w-full"
      :class="!whole && 'h-full'"
    />
  </div>
</template>

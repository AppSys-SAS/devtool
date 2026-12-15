<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import { Play, RotateCcw, Square, Trash2 } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { useHoverLinger } from '@/lib/hover-linger'
import type { SidebarShortcut } from '@/lib/shortcuts'
import { cn, hoverButtonsClass } from '@/lib/utils'
import wsStore from '@/stores/ws'

const props = defineProps<{
  shortcut: SidebarShortcut
  /** Shows only the icon, for a shortcut placed in another row. */
  compact?: boolean
  /** Shows the row a little lower, for a row held by a project. */
  nested?: boolean
}>()

const COUNT_CLASS = 'rounded-full bg-sky-500/20 px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-sky-700 dark:text-sky-300'

const route = useRoute()
const router = useRouter()
const stream = computed(() => props.shortcut.command?.stream() ?? null)
const running = computed(() => stream.value?.status === 'RUNNING')
const active = computed(() => {
  if (stream.value !== null && route.params.streamSlug === stream.value.slug) {
    return true
  }
  if (props.shortcut.route === null) {
    return false
  }
  const target = router.resolve(props.shortcut.route).path
  return route.path === target || route.path.startsWith(`${target}/`)
})

const linger = useHoverLinger()
</script>

<template>
  <button
    v-if="compact"
    type="button"
    class="group flex h-5 min-w-5 shrink-0 items-center justify-center gap-1 rounded"
    :title="shortcut.count ? `${shortcut.name}: ${shortcut.count}` : shortcut.name"
    @click.prevent.stop="shortcut.open()"
  >
    <Icon
      :icon="shortcut.icon"
      class="size-3.5 transition"
      :class="active ? '' : 'opacity-50 grayscale group-hover:opacity-100 group-hover:grayscale-0'"
    />
    <span
      v-if="shortcut.count"
      :class="COUNT_CLASS"
    >{{ shortcut.count }}</span>
  </button>
  <div
    v-else
    class="group relative flex w-full items-center rounded-md border transition-colors"
    :class="{
      'hover:bg-accent/60': !active,
      'bg-accent text-accent-foreground': active,
      'bg-accent/60': running && !active,
      'border-destructive/40': stream?.status === 'ERROR',
      'border-valid/40': stream?.status === 'STOPPED',
      'border-transparent': stream?.status !== 'ERROR' && stream?.status !== 'STOPPED'
    }"
    v-on="linger.on('row')"
  >
    <span
      v-if="stream?.unread"
      class="pointer-events-none absolute -top-0.5 -right-0.5 z-10"
    >
      <span class="relative flex size-3">
        <span class="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-75" />
        <span class="relative inline-flex size-3 rounded-full bg-sky-500" />
      </span>
    </span>
    <button
      type="button"
      class="flex min-w-0 flex-1 items-center gap-2 px-2 text-left text-sm"
      :class="nested ? 'py-1' : 'py-1.5'"
      @click="shortcut.open()"
    >
      <Icon
        :icon="shortcut.icon"
        class="size-3.5 shrink-0 text-muted-foreground"
      />
      <span class="min-w-0 flex-1 truncate">{{ shortcut.name }}</span>
      <span
        v-if="shortcut.count"
        :class="COUNT_CLASS"
      >{{ shortcut.count }}</span>
    </button>
    <div
      v-if="shortcut.command"
      :class="cn(hoverButtonsClass(linger.shown('row')), 'shrink-0 pr-1')"
    >
      <template v-if="stream && running">
        <Button
          size="icon"
          variant="ghost"
          class="size-6"
          title="Stop"
          @click="wsStore.updateCommandStream(stream.slug, 'stop')"
        >
          <Square class="size-3.5" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          class="size-6"
          title="Restart"
          @click="wsStore.updateCommandStream(stream.slug, 'restart')"
        >
          <RotateCcw class="size-3.5" />
        </Button>
      </template>
      <template v-else>
        <Button
          v-if="stream"
          size="icon"
          variant="ghost"
          class="size-6"
          title="Close"
          @click="wsStore.updateCommandStream(stream.slug, 'close')"
        >
          <Trash2 class="size-3.5" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          class="size-6"
          title="Start"
          @click="shortcut.command.start()"
        >
          <Play class="size-3.5" />
        </Button>
      </template>
    </div>
  </div>
</template>

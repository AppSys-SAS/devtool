<script setup lang="ts">
import { computed, ref } from 'vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { CircleAlert, CircleCheck, CircleStop, GitMerge, LoaderCircle, Square, X } from '@lucide/vue'
import type { GitActionState } from '@appsys-sas/devtool-shared'
import { Button } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { formatRelativeDate } from '@/lib/format'
import { cn } from '@/lib/utils'

const props = defineProps<{
  /** The command, running or ended. */
  action: GitActionState
}>()

const emit = defineEmits<{
  /** Asks to stop the command while it runs. */
  stop: []
  /** Asks to forget the command once it ended. */
  dismiss: []
  /** Asks to resolve the conflicts the command stopped on. */
  resolve: []
}>()

const outputOpen = ref(false)

const running = computed(() => props.action.status === 'running')
const summary = computed(() => {
  switch (props.action.status) {
    case 'running':
      return `${props.action.label} is running…`
    case 'succeeded':
      return `${props.action.label} done`
    case 'stopped':
      return `${props.action.label} stopped`
    case 'conflicts':
      return `${props.action.label} stopped on conflicts`
    case 'resolved':
      return `${props.action.label}: conflicts resolved`
    default:
      return `${props.action.label} failed`
  }
})
/** The last line git wrote, shown next to the outcome. */
const lastLine = computed(() => (props.action.status === 'resolved' ? '' : props.action.output.split('\n').filter(line => line.trim() !== '').at(-1) ?? ''))
const when = computed(() => (props.action.endedAt === null ? '' : formatRelativeDate(new Date(props.action.endedAt).toISOString())))
</script>

<template>
  <div
    :class="cn('mt-1.5 flex min-w-0 items-center gap-2 rounded-md border px-2 py-1 text-xs', action.status === 'failed' && 'border-destructive/40 bg-destructive/5 text-destructive', (action.status === 'stopped' || action.status === 'conflicts') && 'border-amber-500/40 bg-amber-500/5')"
    data-git-action
    :data-status="action.status"
  >
    <LoaderCircle
      v-if="running"
      class="size-3.5 shrink-0 animate-spin"
    />
    <CircleCheck
      v-else-if="action.status === 'succeeded' || action.status === 'resolved'"
      class="size-3.5 shrink-0 text-valid"
    />
    <CircleStop
      v-else-if="action.status === 'stopped'"
      class="size-3.5 shrink-0 text-amber-600"
    />
    <GitMerge
      v-else-if="action.status === 'conflicts'"
      class="size-3.5 shrink-0 text-amber-600"
    />
    <CircleAlert
      v-else
      class="size-3.5 shrink-0"
    />
    <span
      class="min-w-0 shrink truncate font-medium"
      :title="summary"
    >{{ summary }}</span>
    <span
      v-if="lastLine"
      class="min-w-0 flex-1 truncate font-mono text-muted-foreground"
      :title="lastLine"
    >{{ lastLine }}</span>
    <span
      v-else
      class="flex-1"
    />
    <span
      v-if="when"
      class="shrink-0 text-muted-foreground"
    >{{ when }}</span>
    <Button
      v-if="action.status === 'conflicts'"
      size="sm"
      variant="outline"
      class="h-6 shrink-0 gap-1 px-2 text-xs"
      @click="emit('resolve')"
    >
      <GitMerge class="size-3" />
      Resolve
    </Button>
    <Button
      size="sm"
      variant="ghost"
      class="h-6 shrink-0 px-2 text-xs"
      :disabled="!action.output"
      @click="outputOpen = true"
    >
      Output
    </Button>
    <Button
      v-if="running && action.action !== 'worktreeRemove'"
      size="sm"
      variant="outline"
      class="h-6 shrink-0 gap-1 px-2 text-xs"
      title="Stop the command and every process it started"
      @click="emit('stop')"
    >
      <Square class="size-3" />
      Stop
    </Button>
    <Button
      v-else-if="!running"
      size="icon"
      variant="ghost"
      class="size-6 shrink-0"
      title="Dismiss"
      @click="emit('dismiss')"
    >
      <X class="size-3.5" />
    </Button>
    <DialogRoot v-model:open="outputOpen">
      <DialogPortal>
        <DialogOverlay class="fixed inset-0 z-50 bg-black/50" />
        <DialogContent class="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-3rem)] w-[min(56rem,calc(100%-3rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border bg-background shadow-lg">
          <div class="flex shrink-0 items-start justify-between gap-2 border-b px-4 py-3">
            <div class="min-w-0">
              <DialogTitle class="truncate text-base font-semibold">
                {{ summary }}
              </DialogTitle>
              <DialogDescription class="text-xs text-muted-foreground">
                What git wrote{{ when ? `, ${when}` : '' }}.
              </DialogDescription>
            </div>
            <DialogClose as-child>
              <Button
                size="icon"
                variant="ghost"
                class="size-7"
                title="Close"
              >
                <X class="size-4" />
              </Button>
            </DialogClose>
          </div>
          <pre class="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs whitespace-pre-wrap break-words">{{ action.output }}</pre>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </div>
</template>

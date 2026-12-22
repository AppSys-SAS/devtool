<script setup lang="ts">
import { computed } from 'vue'
import { Play } from '@lucide/vue'
import type { BootstrapTaskPayload } from '@appsys-sas/devtool-shared'
import { Button } from '@/components/ui/button'
import { withInputs } from '@/lib/directory-commands'
import bootstrapStore from '@/stores/bootstrap'
import configStore from '@/stores/config'

const props = defineProps<{
  task: BootstrapTaskPayload
  /** Whether its button stands out less, its action not being needed. */
  secondary?: boolean
}>()

/** The section and the project of the command it runs, null for a command line of its own. */
const projectName = computed(() => {
  const { command } = props.task
  if (!command) {
    return null
  }
  const project = configStore.projects.value?.[command.projectSlug]
  return `${project?.name ?? command.projectSlug} / ${project?.directories[command.directorySlug]?.name ?? command.directorySlug}`
})

/**
 * Runs the action of the entry, the values of the inputs of its command asked first; the terminal of a command already
 * running is shown instead of asking for them.
 */
function run (): void {
  const { slug, command } = props.task
  const extra = command ? configStore.projects.value?.[command.projectSlug]?.directories[command.directorySlug]?.extras[command.slug] : null
  if (!command || !extra) {
    bootstrapStore.run(slug, [])
    return
  }
  const running = configStore.commandStreams.value.find(stream => stream.status === 'RUNNING' && stream.projectSlug === command.projectSlug && stream.directorySlug === command.directorySlug && stream.command === command.slug)
  if (running) {
    bootstrapStore.run(slug, [])
    configStore.streamRedirect({ streamSlug: running.slug })
    return
  }
  withInputs(extra, true, inputs => bootstrapStore.run(slug, inputs))
}
</script>

<template>
  <div class="flex items-center gap-3">
    <slot name="icon" />
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-medium">
        {{ task.name }}
      </p>
      <p
        v-if="projectName"
        class="truncate text-xs text-muted-foreground"
      >
        {{ projectName }}
      </p>
      <p class="mt-1 text-xs wrap-anywhere text-muted-foreground">
        <slot />
      </p>
    </div>
    <Button
      size="sm"
      :variant="secondary ? 'outline' : 'default'"
      :disabled="task.status === 'running'"
      :aria-label="`Run ${task.name}`"
      @click="run"
    >
      <Play class="size-3.5" />
      Run
    </Button>
  </div>
</template>

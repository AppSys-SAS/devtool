<script setup lang="ts">
import { computed } from 'vue'
import { Circle, CircleCheck, CircleQuestionMark, Loader2, RefreshCw, TriangleAlert } from '@lucide/vue'
import type { BootstrapTaskPayload } from '@appsys-sas/devtool-shared'
import BootstrapTaskRow from '@/components/BootstrapTaskRow.vue'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import bootstrapStore from '@/stores/bootstrap'

const { tasks } = bootstrapStore

const ICONS = {
  unchecked: { icon: Circle, class: 'text-muted-foreground' },
  done: { icon: CircleCheck, class: 'text-emerald-600 dark:text-emerald-400' },
  unknown: { icon: CircleQuestionMark, class: 'text-muted-foreground' },
  todo: { icon: TriangleAlert, class: 'text-amber-600 dark:text-amber-400' },
  running: { icon: Loader2, class: 'animate-spin text-muted-foreground' }
}

const checking = computed(() => tasks.value.some(task => task.checking))

/**
 * Tells where an entry stands.
 * @param task The entry.
 * @returns The text shown.
 */
function statusText (task: BootstrapTaskPayload): string {
  switch (task.status) {
    case 'unchecked': return task.checking ? 'Checking…' : 'Not checked yet'
    case 'done': return 'Nothing to do'
    case 'unknown': return `Could not be checked: ${task.failure}`
    case 'todo': return task.failure === null ? task.reason : `${task.reason} (could not be checked: ${task.failure})`
    case 'running': return 'Running…'
  }
}

/**
 * Gives when an entry was checked.
 * @param date When its check ended.
 * @returns The date and time, in the format of the browser.
 */
function dateText (date: number): string {
  return new Date(date).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}
</script>

<template>
  <Card
    v-if="tasks.length"
    class="max-w-3xl"
  >
    <CardHeader>
      <CardTitle>Setup</CardTitle>
      <CardDescription>What your machine needs, as the bootstrap of the configuration checks it.</CardDescription>
      <CardAction>
        <Button
          size="sm"
          variant="outline"
          class="gap-1.5"
          :disabled="checking"
          @click="bootstrapStore.check()"
        >
          <Loader2
            v-if="checking"
            class="size-3.5 animate-spin"
          />
          <RefreshCw
            v-else
            class="size-3.5"
          />
          Check again
        </Button>
      </CardAction>
    </CardHeader>
    <CardContent class="space-y-2">
      <BootstrapTaskRow
        v-for="task in tasks"
        :key="task.slug"
        :task="task"
        :secondary="task.status !== 'todo'"
        class="rounded-md border px-3 py-2"
      >
        <template #icon>
          <component
            :is="ICONS[task.status].icon"
            :class="['size-4 shrink-0', ICONS[task.status].class]"
          />
        </template>
        {{ statusText(task) }}
        <template v-if="task.checkedAt && task.status !== 'running'">
          · checked {{ dateText(task.checkedAt) }}
        </template>
      </BootstrapTaskRow>
    </CardContent>
  </Card>
</template>

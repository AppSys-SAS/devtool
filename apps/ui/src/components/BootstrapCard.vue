<script setup lang="ts">
import { computed } from 'vue'
import { Circle, CircleCheck, CircleQuestionMark, Loader2, RefreshCw, TriangleAlert } from '@lucide/vue'
import BootstrapTaskRow from '@/components/BootstrapTaskRow.vue'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { bootstrapText } from '@/lib/bootstrap'
import bootstrapStore from '@/stores/bootstrap'

const { hidden } = defineProps<{
  /** The entries left out, by slug, such as those shown elsewhere on the page. */
  hidden: ReadonlySet<string>
}>()

const ICONS = {
  unchecked: { icon: Circle, class: 'text-muted-foreground' },
  done: { icon: CircleCheck, class: 'text-emerald-600 dark:text-emerald-400' },
  unknown: { icon: CircleQuestionMark, class: 'text-muted-foreground' },
  todo: { icon: TriangleAlert, class: 'text-amber-600 dark:text-amber-400' },
  running: { icon: Loader2, class: 'animate-spin text-muted-foreground' }
}

const tasks = computed(() => bootstrapStore.tasks.value.filter(task => !hidden.has(task.slug)))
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
          :disabled="bootstrapStore.checking.value"
          @click="bootstrapStore.check()"
        >
          <Loader2
            v-if="bootstrapStore.checking.value"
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
        {{ bootstrapText(task) }}
      </BootstrapTaskRow>
    </CardContent>
  </Card>
</template>

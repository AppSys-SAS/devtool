<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Icon } from '@iconify/vue'
import type { CommandInputValue } from '@appsys-sas/devtool-shared'
import CommandInputsForm from '@/components/CommandInputsForm.vue'
import WorktreeMark from '@/components/WorktreeMark.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { commandLine, commandName, iconFromMeta, latestCommandStream, startDirectoryCommand } from '@/lib/directory-commands'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'
import StreamView from '@/views/StreamView.vue'

const props = defineProps<{
  projectSlug: string
  directorySlug: string
  commandSlug: string
}>()

const router = useRouter()

const directory = computed(() => configStore.getDirectory(props.projectSlug, props.directorySlug)?.directory ?? null)
const command = computed(() => directory.value?.extras[props.commandSlug] ?? null)
const description = computed(() => (command.value?.script ? command.value.script.summary : command.value ? commandLine(command.value.args) : null))
const stream = computed(() => latestCommandStream(props.projectSlug, props.directorySlug, props.commandSlug))

watch(
  [directory, command],
  ([loaded, found]) => {
    if (loaded && !found) {
      void router.replace({ name: 'directory', params: { projectSlug: props.projectSlug, directorySlug: props.directorySlug } })
    }
  },
  { immediate: true }
)

/**
 * Runs the command with the values typed, as the main command of its directory when it is one, its
 * terminal then taking the place of its form.
 * @param inputs The values of its inputs.
 */
function run (inputs: CommandInputValue[]): void {
  if (directory.value && command.value) {
    startDirectoryCommand(props.projectSlug, directory.value, command.value, inputs)
  }
}
</script>

<template>
  <StreamView
    v-if="stream"
    :key="stream.slug"
    :project-slug="projectSlug"
    :directory-slug="directorySlug"
    :stream-slug="stream.slug"
  />
  <div
    v-else-if="command && wsStore.ready.value"
    class="flex h-full items-center-safe justify-center overflow-y-auto p-6"
  >
    <Card class="w-full max-w-xl gap-4">
      <CardHeader>
        <CardTitle class="flex items-center gap-2">
          <Icon
            :icon="iconFromMeta(command.meta, command.script ? 'lucide:scroll-text' : undefined)"
            class="size-4 shrink-0 text-muted-foreground"
          />
          <span class="min-w-0 break-words">{{ commandName(command) }}</span>
          <WorktreeMark :project-slug="projectSlug" />
        </CardTitle>
        <CardDescription
          v-if="description"
          class="break-words"
        >
          {{ description }}
        </CardDescription>
      </CardHeader>
      <CardContent class="space-y-3">
        <pre
          v-if="command.script?.usage"
          class="rounded bg-muted p-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap"
        >{{ command.script.usage }}</pre>
        <CommandInputsForm
          :key="`${projectSlug}/${directorySlug}/${command.slug}`"
          :command="command"
          @run="run"
        />
      </CardContent>
    </Card>
  </div>
</template>

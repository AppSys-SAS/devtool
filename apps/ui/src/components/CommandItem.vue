<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { Icon } from '@iconify/vue'
import { Play } from '@lucide/vue'
import { commandInputs, type DirectoryDefinition, type DirectoryExtra } from '@appsys-sas/devtool-shared'
import CommandInputsForm from '@/components/CommandInputsForm.vue'
import WorktreeMark from '@/components/WorktreeMark.vue'
import { Button } from '@/components/ui/button'
import { commandLine, commandName, directoryCommandRoute, iconFromMeta, runDirectoryCommand } from '@/lib/directory-commands'
import { cn } from '@/lib/utils'

const props = defineProps<{
  projectSlug: string
  directory: DirectoryDefinition
  command: DirectoryExtra
}>()

const router = useRouter()

const inline = computed(() => props.command.form === 'inline' || props.command.form === 'inlineExpanded')
const opened = shallowRef(props.command.form === 'inlineExpanded')
const description = computed(() => (props.command.script ? props.command.script.summary : commandLine(props.command.args)))

/**
 * Shows or hides the inputs of a command asked in its row, else opens its page; never runs it.
 */
function activate (): void {
  if (inline.value) {
    opened.value = !opened.value
    return
  }
  void router.push(directoryCommandRoute(props.projectSlug, props.directory.slug, props.command.slug))
}

/**
 * Starts a new run of the command from its start button, its inputs asked in its row when they are asked
 * there, in a dialog otherwise.
 */
function start (): void {
  if (inline.value && commandInputs(props.command.args).length > 0) {
    opened.value = true
    return
  }
  runDirectoryCommand(props.projectSlug, props.directory.slug, props.command)
}
</script>

<template>
  <div :class="cn(opened && 'bg-accent/30')">
    <div class="flex items-start transition-colors hover:bg-accent/60">
      <button
        type="button"
        class="flex min-w-0 flex-1 items-start gap-2 py-2 pl-3 text-left text-sm"
        @click="activate"
      >
        <Icon
          :icon="iconFromMeta(command.meta, command.script ? 'lucide:scroll-text' : undefined)"
          class="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span class="min-w-0 flex-1">
          <strong class="block truncate">{{ commandName(command) }}</strong>
          <span
            v-if="description"
            :class="cn('block text-xs text-muted-foreground', command.script ? !opened && 'line-clamp-2' : 'truncate')"
          >{{ description }}</span>
        </span>
      </button>
      <WorktreeMark
        :project-slug="projectSlug"
        compact
        class="my-1.5 h-7 shrink-0"
      />
      <Button
        size="icon"
        variant="ghost"
        class="m-1.5 size-7 shrink-0"
        title="Start"
        @click="start"
      >
        <Play class="size-3.5" />
      </Button>
    </div>
    <div
      v-if="opened"
      class="space-y-2 px-3 pb-3"
    >
      <pre
        v-if="command.script?.usage"
        class="rounded bg-muted p-2 font-mono text-[11px] leading-4 break-words whitespace-pre-wrap"
      >{{ command.script.usage }}</pre>
      <CommandInputsForm
        :command="command"
        @run="(inputs) => runDirectoryCommand(projectSlug, directory.slug, command, { inputs })"
      />
    </div>
  </div>
</template>

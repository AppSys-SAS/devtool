<script setup lang="ts">
import { computed, watch } from 'vue'
import { DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { Wrench } from '@lucide/vue'
import BootstrapTaskRow from '@/components/BootstrapTaskRow.vue'
import { Button } from '@/components/ui/button'
import { DialogPortal, focusContent } from '@/components/ui/dialog'
import { isStringList, useKeptState } from '@/composables/useKeptState'
import bootstrapStore from '@/stores/bootstrap'
import commandInputsStore from '@/stores/command-inputs'
import commandRunsStore from '@/stores/command-runs'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'

const { proposed, attended, asked } = bootstrapStore

/** The tags of the actions put in the background, their dialog not opened again. */
const background = useKeptState<string[]>(() => 'bootstrap-background', () => [], isStringList)

const open = computed(() => proposed.value.length > 0 && (asked.value || !attended.value.length) && commandRunsStore.current.value === null && commandInputsStore.current.value === null)

/** The action being run whose questions are to be answered in a dialog. */
const asking = computed(() => attended.value.find(task => task.tag !== null && !background.value.includes(task.tag)) ?? null)

watch([attended, commandRunsStore.current], ([tasks, current], [previousTasks, previous]) => {
  if (!wsStore.connected.value) {
    return
  }
  const tags = tasks.map(task => task.tag)
  if (previous && !current && tags.includes(previous.tag)) {
    background.value = [...background.value.filter(tag => tags.includes(tag)), previous.tag]
  }
  if (!current) {
    if (asking.value?.tag) {
      commandRunsStore.follow(asking.value.tag, asking.value.name)
    }
  } else if (previousTasks?.some(task => task.tag === current.tag) && !tags.includes(current.tag) && !configStore.commandStreams.value.some(stream => stream.tag === current.tag)) {
    commandRunsStore.close()
  }
}, { immediate: true })

/**
 * Puts the entries off when the dialog is closed with Escape.
 * @param event The key event, prevented so that the dialog closes once the server took the answer.
 */
function escape (event: KeyboardEvent): void {
  event.preventDefault()
  bootstrapStore.postpone()
}
</script>

<template>
  <DialogRoot :open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border p-6 shadow-lg outline-none sm:max-w-xl"
        @open-auto-focus="focusContent"
        @interact-outside.prevent
        @escape-key-down="escape"
      >
        <DialogTitle class="flex items-center gap-2 text-lg font-semibold">
          <Wrench class="size-5 text-muted-foreground" />
          Setup to finish
        </DialogTitle>
        <DialogDescription class="-mt-2 text-sm text-muted-foreground">
          Your machine is missing something. Run what is needed, or come back to it later.
        </DialogDescription>
        <ul class="surface min-h-0 divide-y overflow-y-auto rounded-md border">
          <li
            v-for="task in proposed"
            :key="task.slug"
          >
            <BootstrapTaskRow
              :task="task"
              class="p-3"
            >
              {{ task.reason }}
            </BootstrapTaskRow>
          </li>
        </ul>
        <div class="flex justify-end">
          <Button
            variant="outline"
            @click="bootstrapStore.postpone()"
          >
            Later
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

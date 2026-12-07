<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { WorktreeFilesPayload } from '@appsys-sas/devtool-shared'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { Button, buttonVariants } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import worktreesStore from '@/stores/worktrees'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The copy of a section in the worktree. */
  section: string
  /** The name of the worktree. */
  worktree: string
}>()

const open = defineModel<boolean>('open', { required: true })

/** Whether the files were asked to be copied, the answer then telling what was copied. */
const copying = ref(false)

const files = computed(() => worktreesStore.files.value[props.section] as WorktreeFilesPayload | undefined ?? null)
const copied = computed(() => copying.value && files.value !== null && files.value.missing.length === 0)

watch([open, () => props.section], ([value]) => {
  if (value) {
    copying.value = false
    worktreesStore.forget(props.section)
    wsStore.worktreeFiles(props.section, null)
  }
}, { immediate: true })

/**
 * Copies the files the dialog shows as missing, between the folders it shows them for, the server copying no other file.
 */
function copy (): void {
  const shown = files.value
  if (!shown?.missing.length) {
    return
  }
  copying.value = true
  worktreesStore.forget(props.section)
  wsStore.worktreeFiles(props.section, { files: shown.missing, source: shown.source, worktree: shown.worktree })
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-4 rounded-lg border p-6 wrap-anywhere shadow-lg sm:max-w-lg"
      >
        <DialogTitle class="text-lg font-semibold">
          Local files of {{ worktree }}
        </DialogTitle>
        <DialogDescription
          as="div"
          class="min-h-0 space-y-3 overflow-y-auto text-sm text-muted-foreground"
        >
          <p v-if="!files">
            {{ copying ? 'Copying…' : 'Listing the files…' }}
          </p>
          <template v-else>
            <p
              v-if="files.error"
              class="text-destructive"
            >
              {{ files.error }}
            </p>
            <p v-else-if="!copied && !files.missing.length">
              The worktree holds every local file its section lists in worktrees.copy.
            </p>
            <dl
              v-if="files.missing.length"
              class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 font-mono text-xs"
            >
              <dt>From</dt>
              <dd class="text-foreground">
                {{ files.source }}
              </dd>
              <dt>To</dt>
              <dd class="text-foreground">
                {{ files.worktree }}
              </dd>
            </dl>
            <div v-if="files.missing.length">
              <p>Copied from the folder of the section, never written over:</p>
              <ul class="mt-1 list-inside list-disc font-mono text-xs text-foreground">
                <li
                  v-for="file in files.missing"
                  :key="file"
                >
                  {{ file }}
                </li>
              </ul>
            </div>
            <div v-if="files.copied.length">
              <p>Copied:</p>
              <ul class="mt-1 list-inside list-disc font-mono text-xs text-foreground">
                <li
                  v-for="file in files.copied"
                  :key="file"
                >
                  {{ file }}
                </li>
              </ul>
            </div>
            <div v-if="files.failed.length">
              <p class="text-destructive">
                Not copied:
              </p>
              <ul class="mt-1 list-inside list-disc font-mono text-xs text-destructive">
                <li
                  v-for="failure in files.failed"
                  :key="failure.path"
                >
                  {{ failure.path }}: {{ failure.error }}
                </li>
              </ul>
            </div>
            <p v-if="files.present.length">
              Already in the worktree: {{ files.present.length }}
            </p>
          </template>
        </DialogDescription>
        <div class="flex justify-end gap-2">
          <DialogClose :class="buttonVariants({ variant: 'outline' })">
            Close
          </DialogClose>
          <Button
            v-if="files?.missing.length"
            @click="copy"
          >
            Copy {{ files.missing.length }} {{ files.missing.length > 1 ? 'files' : 'file' }}
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

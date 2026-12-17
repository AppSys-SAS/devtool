<script setup lang="ts">
import { computed, watch } from 'vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { Copy, GitBranchPlus, History, X } from '@lucide/vue'
import LoadingRows from '@/components/LoadingRows.vue'
import type { GitReflogEntry } from '@appsys-sas/devtool-shared'
import ContextMenu, { type ContextMenuEntry } from '@/components/ContextMenu.vue'
import { Button } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { formatRelativeDate } from '@/lib/format'
import { shortHash } from '@/lib/git'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  repository: string
  /** The folder of the checkout whose HEAD is followed. */
  checkout: string
  /** The checkout, as the page names it. */
  name: string
  /** The branch the checkout is on, empty when HEAD is detached. */
  branch: string
  /** Whether a command runs in the checkout. */
  busy: boolean
}>()

const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{
  branch: [entry: GitReflogEntry]
  reset: [entry: GitReflogEntry]
}>()

const reflog = computed(() => gitStore.reflogs.value[props.checkout] ?? null)

watch(open, value => {
  if (value) {
    wsStore.gitReflogRead(props.repository, props.checkout)
  }
}, { immediate: true })

/**
 * Closes the dialog and asks for a change from a position.
 * @param kind The change.
 * @param entry The position.
 */
function choose (kind: 'branch' | 'reset', entry: GitReflogEntry): void {
  open.value = false
  if (kind === 'branch') {
    emit('branch', entry)
  } else {
    emit('reset', entry)
  }
}

/**
 * Gives the entries of the menu of a position.
 * @param entry The position.
 * @returns The entries.
 */
function menuOf (entry: GitReflogEntry): ContextMenuEntry[] {
  return [
    { label: 'Create a branch here…', icon: GitBranchPlus, run: () => choose('branch', entry) },
    { label: props.branch ? `Reset ${props.branch} to here…` : 'Reset HEAD to here…', icon: History, disabled: props.busy, run: () => choose('reset', entry) },
    'separator',
    { label: 'Copy the hash', icon: Copy, run: () => void navigator.clipboard.writeText(entry.hash) }
  ]
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/50" />
      <DialogContent class="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-3rem)] w-[min(48rem,calc(100%-3rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border bg-background shadow-lg">
        <div class="flex shrink-0 items-start justify-between gap-2 border-b px-4 py-3">
          <div class="min-w-0">
            <DialogTitle class="truncate text-base font-semibold">
              Reflog of {{ name }}
            </DialogTitle>
            <DialogDescription class="text-xs text-muted-foreground">
              Every place HEAD was, the latest first, kept by git for a while even once no branch holds it: a commit lost by a reset or a deleted branch is found here.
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
        <div class="flex min-h-0 flex-col p-3">
          <LoadingRows
            v-if="!reflog"
            label="Reading the reflog"
            :rows="8"
          />
          <p
            v-else-if="reflog.error"
            class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          >
            {{ reflog.error }}
          </p>
          <p
            v-else-if="!reflog.entries.length"
            class="p-2 text-sm text-muted-foreground"
          >
            The reflog is empty.
          </p>
          <div
            v-else
            class="min-h-0 overflow-y-auto rounded-md border p-1"
            role="list"
            aria-label="Positions of HEAD"
          >
            <ContextMenu
              v-for="entry in reflog.entries"
              :key="entry.selector"
              :entries="menuOf(entry)"
            >
              <div
                class="group flex h-8 items-center gap-2 rounded pr-1 pl-1.5 text-sm hover:bg-accent/50"
                role="listitem"
                :data-reflog="entry.selector"
              >
                <span class="w-20 shrink-0 font-mono text-xs text-muted-foreground">{{ entry.selector }}</span>
                <span class="shrink-0 font-mono text-xs">{{ shortHash(entry.hash) }}</span>
                <span
                  class="min-w-0 flex-1 truncate"
                  :title="entry.subject"
                >{{ entry.subject }}</span>
                <span class="w-24 shrink-0 truncate text-right text-xs text-muted-foreground">{{ formatRelativeDate(new Date(entry.date).toISOString()) }}</span>
                <div class="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                  <Button
                    size="icon"
                    variant="ghost"
                    class="size-6"
                    title="Create a branch here"
                    @click="choose('branch', entry)"
                  >
                    <GitBranchPlus class="size-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    class="size-6"
                    :title="branch ? `Reset ${branch} to here` : 'Reset HEAD to here'"
                    :disabled="busy"
                    @click="choose('reset', entry)"
                  >
                    <History class="size-3.5" />
                  </Button>
                </div>
              </div>
            </ContextMenu>
          </div>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

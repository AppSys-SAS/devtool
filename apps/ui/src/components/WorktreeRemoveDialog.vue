<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { WorktreeRemovalPayload } from '@appsys-sas/devtool-shared'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import LoadingRows from '@/components/LoadingRows.vue'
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

/** How many changes the list shows, the others counted. */
const SHOWN_CHANGES = 50

/** What the status letters of git tell about a change. */
const STATUSES: Record<string, string> = { 'M': 'modified', 'A': 'added', 'D': 'deleted', 'R': 'renamed', 'C': 'copied', 'U': 'conflicted', 'T': 'type changed', '?': 'not tracked' }

/** Whether the removal was asked, the answer then telling what was done. */
const removing = ref(false)

const removal = computed(() => worktreesStore.removals.value[props.section] as WorktreeRemovalPayload | undefined ?? null)

watch([open, () => props.section], ([value]) => {
  if (value) {
    removing.value = false
    worktreesStore.forget(props.section)
    wsStore.worktreeRemove(props.section)
  }
}, { immediate: true })

watch(removal, value => {
  if (value?.removed && !value.error) {
    open.value = false
  }
})

/**
 * Tells in words what the status letters of a change say.
 * @param status The two letters `git status --porcelain` writes.
 * @returns What happened to the file.
 */
function describe (status: string): string {
  const letter = status.trim().charAt(0)
  return STATUSES[letter] ?? status
}

/**
 * Removes the worktree as the dialog shows it, the server refusing once it holds something else.
 */
function remove (): void {
  if (!removal.value?.removable) {
    return
  }
  removing.value = true
  const { path, fingerprint, running } = removal.value
  worktreesStore.forget(props.section)
  wsStore.worktreeRemove(props.section, { path, fingerprint, running })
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
          Remove the worktree {{ worktree }}
        </DialogTitle>
        <DialogDescription
          as="div"
          class="min-h-0 space-y-3 overflow-y-auto text-sm text-muted-foreground"
        >
          <p v-if="!removal && removing">
            Removing…
          </p>
          <LoadingRows
            v-else-if="!removal"
            label="Reading the worktree"
            :rows="3"
            icon
          />
          <template v-else>
            <p
              v-if="removal.error"
              class="text-destructive"
            >
              {{ removal.error }}
            </p>
            <p class="font-mono text-xs">
              {{ removal.path }}
            </p>
            <p
              v-if="removal.changes.length"
              class="font-medium text-destructive"
            >
              Uncommitted: {{ removal.changes.length }} {{ removal.changes.length > 1 ? 'changes are' : 'change is' }} lost once it is removed.
            </p>
            <p
              v-else-if="removal.removable"
              class="font-medium text-foreground"
            >
              Nothing is uncommitted: no change is lost.
            </p>
            <ul
              v-if="removal.changes.length"
              class="list-inside list-disc font-mono text-xs text-foreground"
            >
              <li
                v-for="change in removal.changes.slice(0, SHOWN_CHANGES)"
                :key="`${change.status}${change.path}`"
              >
                {{ change.path }} <span class="text-muted-foreground">({{ describe(change.status) }})</span>
              </li>
              <li
                v-if="removal.changes.length > SHOWN_CHANGES"
                class="list-none text-muted-foreground"
              >
                and {{ removal.changes.length - SHOWN_CHANGES }} more
              </li>
            </ul>
            <p v-if="removal.ignored">
              {{ removal.ignored }} {{ removal.ignored > 1 ? 'files or folders' : 'file or folder' }} git ignores, such as local configuration files, {{ removal.ignored > 1 ? 'are' : 'is' }} removed too.
            </p>
            <p v-if="removal.running.length">
              Stopped first: {{ removal.running.join(', ') }}.
            </p>
            <p>
              Commands run detached are not stopped: stop those still running in the worktree yourself.
            </p>
            <p v-if="removal.branch">
              The branch {{ removal.branch }} is kept, with its commits.
            </p>
            <p v-else>
              The worktree has no branch checked out: commits made there that no branch holds are lost.
            </p>
          </template>
        </DialogDescription>
        <div class="flex justify-end gap-2">
          <DialogClose :class="buttonVariants({ variant: 'outline' })">
            Cancel
          </DialogClose>
          <Button
            v-if="removal?.removable"
            variant="destructive"
            @click="remove"
          >
            Remove the worktree
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

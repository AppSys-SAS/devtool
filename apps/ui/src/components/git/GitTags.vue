<script setup lang="ts">
import { computed, ref } from 'vue'
import { CloudOff, Copy, Tag, Trash2, Upload } from '@lucide/vue'
import type { GitRepositoryPayload, GitTagInfo } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ContextMenu, { type ContextMenuEntry } from '@/components/ContextMenu.vue'
import GitRefVisibilityToggle from '@/components/git/GitRefVisibilityToggle.vue'
import { Button } from '@/components/ui/button'
import { refVisibilityEntries, useGitRefVisibility } from '@/composables/useGitRefVisibility'
import { useVirtualRows } from '@/composables/useVirtualRows'
import { formatRelativeDate } from '@/lib/format'
import { shortHash } from '@/lib/git'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  repository: GitRepositoryPayload
  /** Text the names shown hold. */
  filter: string
}>()

/** The height of a row of the list, in pixels. */
const ROW_HEIGHT = 32

/** The tag a deletion asks to confirm, kept until its dialog closes, and whether it is deleted on the remote. */
const target = ref<GitTagInfo | null>(null)
const onRemote = ref(false)
const deleteOpen = ref(false)

const main = computed(() => props.repository.checkouts.find(checkout => checkout.main) ?? null)
const list = computed(() => gitStore.branchLists.value[props.repository.id] ?? null)
/** The references the history hides or shows alone. */
const refVisibility = useGitRefVisibility(() => props.repository.id)
const tags = computed(() => {
  const search = props.filter.trim().toLowerCase()
  return (list.value?.tags ?? []).filter(tag => !search || tag.name.toLowerCase().includes(search))
})
const { list: shown, containerProps, wrapperProps } = useVirtualRows(tags, { itemHeight: ROW_HEIGHT })
const busy = computed(() => props.repository.branchAction?.status === 'running')
/** The remote tags are pushed to, as the server picks it: `origin`, else the only remote. */
const remote = computed(() => {
  const names = new Set((list.value?.remote ?? []).map(branch => branch.remote).filter((name): name is string => name !== null))
  return names.has('origin') ? 'origin' : names.size === 1 ? [...names][0] : null
})

/**
 * Runs a change of a tag from the main working tree, its outcome shown above the list.
 * @param request The change, without the repository and the checkout.
 */
function run (request: { action: 'tagDelete' | 'tagPush' | 'tagDeleteRemote', tag: string }): void {
  if (main.value) {
    wsStore.gitRun({ repository: props.repository.id, checkout: main.value.path, ...request })
  }
}

/**
 * Asks to confirm deleting a tag, here or on the remote.
 * @param tag The tag.
 * @param remotely Whether it is deleted on the remote.
 */
function askDelete (tag: GitTagInfo, remotely: boolean): void {
  target.value = tag
  onRemote.value = remotely
  deleteOpen.value = true
}

/**
 * Gives the entries of the menu of a tag.
 * @param tag The tag.
 * @returns The entries.
 */
function menuOf (tag: GitTagInfo): ContextMenuEntry[] {
  return [
    { label: remote.value ? `Push to ${remote.value}` : 'Push (no single remote)', icon: Upload, disabled: busy.value || !remote.value, run: () => run({ action: 'tagPush', tag: tag.name }) },
    'separator',
    ...refVisibilityEntries(refVisibility, 'tag', tag.name),
    { label: 'Copy the name', icon: Copy, run: () => void navigator.clipboard.writeText(tag.name) },
    { label: 'Copy the commit hash', icon: Copy, run: () => void navigator.clipboard.writeText(tag.commit) },
    'separator',
    { label: 'Delete…', icon: Trash2, destructive: true, disabled: busy.value, run: () => askDelete(tag, false) },
    { label: remote.value ? `Delete on ${remote.value}…` : 'Delete on the remote…', icon: CloudOff, destructive: true, disabled: busy.value || !remote.value, run: () => askDelete(tag, true) }
  ]
}
</script>

<template>
  <p
    v-if="!tags.length"
    class="p-2 text-sm text-muted-foreground"
  >
    {{ filter.trim() ? 'No tag matches.' : 'No tag. Right-click a commit in Tree to create one.' }}
  </p>
  <div
    v-else
    v-bind="containerProps"
    class="surface min-h-0 flex-1 rounded-md border p-1"
    role="list"
    aria-label="Tags"
  >
    <div v-bind="wrapperProps">
      <ContextMenu
        v-for="{ data: tag } in shown"
        :key="tag.name"
        :entries="menuOf(tag)"
      >
        <div
          class="group flex h-8 items-center gap-2 rounded pr-1 pl-1.5 text-sm hover:bg-accent/50"
          role="listitem"
          :data-tag="tag.name"
        >
          <Tag class="size-3.5 shrink-0 text-muted-foreground" />
          <span
            class="min-w-0 shrink truncate font-mono"
            :title="tag.name"
          >{{ tag.name }}</span>
          <span
            class="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            :title="tag.message ?? 'A lightweight tag'"
          >{{ tag.message ?? 'lightweight' }}</span>
          <span class="shrink-0 font-mono text-xs text-muted-foreground">{{ shortHash(tag.commit) }}</span>
          <span class="w-24 shrink-0 truncate text-right text-xs text-muted-foreground">{{ formatRelativeDate(new Date(tag.date).toISOString()) }}</span>
          <GitRefVisibilityToggle
            :state="refVisibility"
            kind="tag"
            :name="tag.name"
          />
          <div class="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <Button
              size="icon"
              variant="ghost"
              class="size-6"
              :title="remote ? `Push ${tag.name} to ${remote}` : 'The repository has no single remote to push to'"
              :disabled="busy || !remote"
              @click="run({ action: 'tagPush', tag: tag.name })"
            >
              <Upload class="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              class="size-6 text-destructive"
              :title="`Delete ${tag.name}`"
              :disabled="busy"
              @click="askDelete(tag, false)"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </div>
        </div>
      </ContextMenu>
    </div>
  </div>
  <ConfirmDialog
    v-model:open="deleteOpen"
    :title="onRemote ? 'Delete a tag on its remote' : 'Delete a tag'"
    :confirm-label="onRemote ? `Delete on ${remote}` : 'Delete'"
    @confirm="target && run({ action: onRemote ? 'tagDeleteRemote' : 'tagDelete', tag: target.name })"
  >
    <p v-if="onRemote">
      <span class="font-mono">{{ target?.name }}</span> is deleted on <span class="font-mono">{{ remote }}</span>, for everyone working with it.
      The tag stays here.
    </p>
    <p v-else>
      <span class="font-mono">{{ target?.name }}</span> is deleted here. Its commit stays, and so does the tag on any remote it was pushed to.
    </p>
  </ConfirmDialog>
</template>

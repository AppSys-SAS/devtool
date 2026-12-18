<script setup lang="ts">
import { computed, inject, onActivated, onDeactivated, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArchiveRestore, FileDown, History, Plus, Trash2, Upload, X } from '@lucide/vue'
import LoadingRows from '@/components/LoadingRows.vue'
import { type GitFileChange, type GitRepositoryPayload, type GitStashEntry, isStaged } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import type { ContextMenuEntry } from '@/components/ContextMenu.vue'
import GitActionLine from '@/components/git/GitActionLine.vue'
import GitChangeColumns from '@/components/git/GitChangeColumns.vue'
import GitConflictDialog from '@/components/git/GitConflictDialog.vue'
import GitRefusal from '@/components/git/GitRefusal.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { useArrowKeys } from '@/composables/useArrowKeys'
import { useDiffPrefetch } from '@/composables/useDiffPrefetch'
import { useGitDrafts } from '@/composables/useGitDrafts'
import { isBoolean, isStringList, isText, useKeptState } from '@/composables/useKeptState'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { useRangePick } from '@/composables/useRangePick'
import { useRouteQuery } from '@/composables/useRouteQuery'
import { useVirtualRows } from '@/composables/useVirtualRows'
import { FILE_HISTORY } from '@/lib/file-history'
import { formatRelativeDate } from '@/lib/format'
import { shortHash } from '@/lib/git'
import { cn } from '@/lib/utils'
import gitStore, { checkoutKey, diffKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  repository: GitRepositoryPayload
}>()

/** The height of a row of the list of stashes, in pixels. */
const ROW_HEIGHT = 32

/** What a new stash takes: every change, every change and the untracked files, or only what is staged. */
type Taking = 'changes' | 'untracked' | 'staged'

/** The dialogs of the tab the address opens again: dropping stashes, bringing back files, and conflicts. */
type StashDialog = 'drop' | 'restore' | 'conflicts'

/** A dialog the address asked for and what it acts on: a stash, a file or a folder ending with `/`, or a checkout. */
interface AskedStashDialog {
  kind: StashDialog
  subject: string | null
}

/**
 * Tells whether a value read back is what a new stash takes.
 * @param value The value.
 * @returns Whether it is one.
 */
function isTaking (value: unknown): value is Taking {
  return value === 'changes' || value === 'untracked' || value === 'staged'
}

/**
 * Tells whether a value of the address names a dialog of the tab.
 * @param value The value.
 * @returns Whether it is one.
 */
function isStashDialog (value: unknown): value is StashDialog {
  return value === 'drop' || value === 'restore' || value === 'conflicts'
}

/**
 * Names a state of the screen of the tab, after the repository.
 * @param name The state.
 * @returns The name it is kept under.
 */
function stateName (name: string): string {
  return `git-stash:${props.repository.id}:${name}`
}

const main = computed(() => props.repository.checkouts.find(checkout => checkout.main) ?? null)
/** The checkout new stashes come from and stashes are applied in, by folder. */
const target = ref('')
const creating = useKeptState(() => stateName('creating'), () => false, isBoolean)
const message = useKeptState(() => stateName('message'), () => '', isText)
/** What a new stash takes. */
const taking = useKeptState(() => stateName('taking'), (): Taking => 'untracked', isTaking)
const keepIndex = useKeptState(() => stateName('keepIndex'), () => false, isBoolean)
const selected = ref<string | null>(null)
const file = ref<string | null>(null)
/** The stash an action asks to confirm, kept until its dialog closes. */
const confirming = ref<GitStashEntry | null>(null)
const dropOpen = ref(false)
/** The stashes asked to be dropped, kept until their confirmation closes. */
const dropping = ref<GitStashEntry[]>([])
/** The hashes of the stashes chosen for an action, as kept. */
const pickedHashes = useKeptState(() => stateName('picked'), (): string[] => [], isStringList)
/** The hashes of the stashes chosen for an action. */
const picked = computed({
  get: () => new Set(pickedHashes.value),
  set: (hashes: Set<string>) => {
    pickedHashes.value = [...hashes]
  }
})
const restoreOpen = ref(false)
/** The file, or the folder ending with `/`, whose files are asked to be brought back, kept until their confirmation closes. */
const restoreSubject = ref('')
/** The files asked to be brought back, kept until their confirmation closes. */
const restoring = ref<string[]>([])
/** The files the stash deletes among those asked, left as they are. */
const skipped = ref<string[]>([])

const { draftedFiles, saveDrafts } = useGitDrafts()
/** The files whose edits not written yet a stash asked for would leave out, kept until the confirmation closes. */
const unsavedForStash = ref<string[]>([])
const unsavedStashOpen = ref(false)
/** Whether the edits are being written before the stash asked for. */
const savingForStash = ref(false)

/** The checkout whose conflicts are shown, by folder, kept until its dialog closes. */
const resolving = ref<string | null>(null)
const resolvingOpen = ref(false)

/** The stash and its file the address asked for, kept until the stashes and the files of the stash are read. */
const asked = shallowRef<{ stash: string, file: string | null } | null>(null)
/** The dialog the address asked for, kept until what it acts on is read. */
const askedDialog = shallowRef<AskedStashDialog | null>(null)

const checkouts = computed(() => props.repository.checkouts.filter(checkout => !checkout.gone && !checkout.error))
const resolvingCheckout = computed(() => checkouts.value.find(checkout => checkout.path === resolving.value) ?? null)
const targetCheckout = computed(() => checkouts.value.find(checkout => checkout.path === target.value) ?? null)
const targets = computed(() => checkouts.value.map(checkout => ({ label: checkout.main ? 'Main folder' : checkout.path.split('/').pop() ?? checkout.path, value: checkout.path })))
const list = computed(() => gitStore.stashLists.value[props.repository.id] ?? null)
const stashes = computed(() => list.value?.stashes ?? [])
/** The stashes chosen for an action, among those read last. */
const pickedStashes = computed(() => stashes.value.filter(entry => picked.value.has(entry.hash)))
/** How the boxes of the stashes pick them, Shift picking those between two. */
const stashPick = useRangePick(() => stashes.value, entry => entry.hash, (entries, on) => {
  const next = new Set(picked.value)
  entries.forEach(entry => (on ? next.add(entry.hash) : next.delete(entry.hash)))
  picked.value = next
})
const { list: shownStashes, containerProps, wrapperProps } = useVirtualRows(stashes, { itemHeight: ROW_HEIGHT })
const moveWithArrows = useArrowKeys(stashes, {
  container: containerProps.ref,
  rowHeight: ROW_HEIGHT,
  chosen: entry => entry.hash === selected.value,
  choosable: () => true,
  choose: entry => {
    selected.value = entry.hash
  }
})
const stash = computed(() => list.value?.stashes.find(entry => entry.hash === selected.value) ?? null)
const files = computed(() => (selected.value ? gitStore.stashFiles.value[checkoutKey(props.repository.id, selected.value)] ?? null : null))
const diffTarget = computed(() => (selected.value && file.value ? { repository: props.repository.id, stash: selected.value, path: file.value } : null))
const diff = computed(() => (diffTarget.value ? gitStore.diffs.value[diffKey(diffTarget.value)] ?? null : null))
useDiffPrefetch(() => (selected.value ? (files.value?.files ?? []).map(entry => ({ repository: props.repository.id, stash: selected.value!, path: entry.path })) : []), () => diffTarget.value)
const busy = computed(() => props.repository.stashAction?.status === 'running')
/** The files asked to be brought back that have changes in the target checkout, which bringing them back loses. */
const overwritten = computed(() => restoring.value.filter(path => targetCheckout.value?.changes.some(change => change.path === path)))
const targetLabel = computed(() => targets.value.find(entry => entry.value === target.value)?.label ?? 'the checkout')
const stagedCount = computed(() => targetCheckout.value?.changes.filter(isStaged).length ?? 0)
const takingOptions = computed(() => [
  { label: 'Every change and untracked file', value: 'untracked' },
  { label: 'Every change but untracked files', value: 'changes' },
  ...(stagedCount.value ? [{ label: 'Only what is staged', value: 'staged' }] : [])
])
const takenCount = computed(() => {
  const changes = targetCheckout.value?.changes ?? []
  if (taking.value === 'staged') {
    return stagedCount.value
  }
  return taking.value === 'changes' ? changes.filter(change => change.status !== '??').length : changes.length
})

/** Whether the tab is shown: its stashes are read again only then, and each time it is shown again. */
const shown = ref(false)
watch([() => props.repository.stashAction?.status, () => props.repository.stashAction?.startedAt, () => props.repository.refs], ([status]) => status !== 'running' && shown.value && wsStore.gitStashListRead(props.repository.id))
watch(gitStore.reading, reading => !reading && shown.value && wsStore.gitStashListRead(props.repository.id))
onActivated(() => {
  shown.value = true
  wsStore.gitStashListRead(props.repository.id)
})
onDeactivated(() => {
  shown.value = false
})
/** The checkout new stashes come from unless another is chosen: the main folder, else the first checkout. */
const defaultTarget = computed(() => main.value?.path ?? checkouts.value[0]?.path ?? '')
watch(checkouts, value => {
  if (!value.some(checkout => checkout.path === target.value)) {
    target.value = defaultTarget.value
  }
}, { immediate: true })
watch(list, value => {
  if (selected.value && !value?.stashes.some(entry => entry.hash === selected.value)) {
    selected.value = null
  }
  if (value && !value.error && pickedHashes.value.some(hash => !value.stashes.some(entry => entry.hash === hash))) {
    pickedHashes.value = pickedHashes.value.filter(hash => value.stashes.some(entry => entry.hash === hash))
  }
})
watch(selected, hash => {
  file.value = null
  if (hash) {
    wsStore.gitStashFilesRead(props.repository.id, hash)
  }
}, { flush: 'sync' })
watch([asked, list], ([pending, value]) => {
  if (!pending || !value) {
    return
  }
  if (value.stashes.some(entry => entry.hash === pending.stash)) {
    selected.value = pending.stash
  } else {
    asked.value = null
  }
}, { immediate: true })
watch([files, asked, file], ([value, pending]) => {
  if (!value || (pending && pending.stash !== selected.value)) {
    return
  }
  if (pending) {
    asked.value = null
    if (pending.file !== null && value.files.some(entry => entry.path === pending.file)) {
      file.value = pending.file
      return
    }
  }
  if (file.value === null) {
    file.value = value.files[0]?.path ?? null
  }
})
watch(diffTarget, value => {
  if (value) {
    wsStore.gitDiffRead(value)
  }
})

const route = useRoute()
/** Whether the address is the one of this tab of the repository, which then keeps what the tab shows. */
const here = computed(() => route.params.repository === props.repository.id && route.params.tab === 'stash')
/** The parameters of the address keeping what the tab shows. */
const query = {
  stash: useRouteQuery('stash'),
  stashFile: useRouteQuery('stashFile'),
  stashCheckout: useRouteQuery('stashCheckout'),
  stashDialog: useRouteQuery('stashDialog'),
  stashSubject: useRouteQuery('stashSubject')
}
/** The dialog open and what it acts on. */
const shownDialog = computed<AskedStashDialog | null>(() => {
  if (dropOpen.value) {
    return { kind: 'drop', subject: dropping.value.length === 1 ? dropping.value[0].hash : null }
  }
  if (restoreOpen.value) {
    return { kind: 'restore', subject: restoreSubject.value }
  }
  return resolvingOpen.value ? { kind: 'conflicts', subject: resolving.value } : null
})
/** What the tab shows as the parameters of the address keep it, what they asked for and is not read yet included. */
const address = computed<Record<keyof typeof query, string | null>>(() => {
  const dialog = askedDialog.value ?? shownDialog.value
  return {
    stash: asked.value?.stash ?? selected.value,
    stashFile: asked.value ? asked.value.file : file.value,
    stashCheckout: target.value === defaultTarget.value ? null : target.value || null,
    stashDialog: dialog?.kind ?? null,
    stashSubject: dialog?.subject ?? null
  }
})

/**
 * Shows what the parameters of the address ask for: the checkout at once, the stash, its file and the dialog once what
 * they name is read.
 */
function readAddress (): void {
  const folder = query.stashCheckout.value
  target.value = folder !== null && checkouts.value.some(checkout => checkout.path === folder) ? folder : defaultTarget.value
  const hash = query.stash.value
  asked.value = hash === null ? null : { stash: hash, file: query.stashFile.value }
  if (hash === null) {
    selected.value = null
  }
  const kind = query.stashDialog.value
  askedDialog.value = isStashDialog(kind) ? { kind, subject: query.stashSubject.value } : null
}

watch([here, address, () => Object.values(query).map(entry => entry.value)], ([isHere], [wasHere]) => {
  if (!isHere) {
    return
  }
  if (!wasHere && Object.values(query).some(entry => entry.value !== null)) {
    readAddress()
  }
  const values = address.value
  for (const name of Object.keys(query) as (keyof typeof query)[]) {
    if (query[name].value !== values[name]) {
      query[name].value = values[name]
    }
  }
}, { immediate: true })
watch([askedDialog, list, files, asked], ([dialog, stashList, stashFiles, pending]) => {
  if (!dialog) {
    return
  }
  if (dialog.kind === 'conflicts') {
    if (dialog.subject !== null && checkouts.value.some(checkout => checkout.path === dialog.subject)) {
      resolve(dialog.subject)
    }
  } else if (!stashList || (dialog.kind === 'restore' && (pending !== null || (stash.value !== null && !stashFiles)))) {
    return
  } else if (dialog.kind === 'drop') {
    const entries = dialog.subject === null ? pickedStashes.value : stashes.value.filter(entry => entry.hash === dialog.subject)
    if (entries.length) {
      askDrop(entries)
    }
  } else if (stash.value && dialog.subject !== null) {
    askRestore(stash.value, dialog.subject)
  }
  askedDialog.value = null
}, { immediate: true })
watch(stagedCount, count => {
  if (!count && taking.value === 'staged') {
    taking.value = 'untracked'
  }
}, { immediate: true })
useKeptScroll(() => containerProps.ref.value, () => stateName('list-scroll'))

/**
 * Runs a change of the stashes in the target checkout, its outcome shown above the list.
 * @param request The change, without the repository and the checkout.
 */
function run (request: { action: 'stashPush', message: string, untracked: boolean, staged: boolean, keepIndex: boolean } | { action: 'stashApply', stash: string, index: number, pop: boolean } | { action: 'stashDrop', stashes: { stash: string, index: number }[] } | { action: 'stashRestoreFiles', stash: string, index: number, paths: string[], overwrite: boolean }): void {
  if (target.value) {
    wsStore.gitRun({ repository: props.repository.id, checkout: target.value, ...request })
  }
}

/**
 * Shows the conflicts a change of the stashes left in a checkout.
 * @param folder The folder of the checkout.
 */
function resolve (folder: string): void {
  resolving.value = folder
  resolvingOpen.value = true
}

/** Whether the stash asked for takes only the changes of the index. */
const stashingStaged = computed(() => taking.value === 'staged' && stagedCount.value > 0)

/**
 * Stashes the changes of the target checkout and closes the form.
 * @param include The files of the index whose content on disk goes in the index first, for a stash of the index.
 */
function push (include: string[] = []): void {
  const staged = stashingStaged.value
  run({ action: 'stashPush', message: message.value, untracked: !staged && taking.value === 'untracked', staged, keepIndex: !staged && keepIndex.value, ...(staged && include.length ? { include } : {}) })
  creating.value = false
}

/**
 * Stashes, as VS Code does, once asked whether to write first the edits not written yet the stash would leave out:
 * those of the files in the index of the target checkout, or of every file when its index holds nothing and the
 * stash takes the working tree.
 */
function askPush (): void {
  const checkout = targetCheckout.value
  if (!checkout) {
    return
  }
  const inIndex = new Set(checkout.changes.filter(isStaged).map(change => change.path))
  const files = draftedFiles(props.repository.id, checkout.path)
  const left = inIndex.size || stashingStaged.value ? files.filter(file => inIndex.has(file)) : files
  if (!left.length) {
    push()
    return
  }
  unsavedForStash.value = left
  unsavedStashOpen.value = true
}

/**
 * Writes the edits the stash would leave out, then stashes while the target checkout is still the one they were
 * written in, the files written put in the index again for a stash of the index; nothing is stashed when one of them is
 * not written.
 */
async function saveAndPush (): Promise<void> {
  const checkout = target.value
  if (!checkout) {
    return
  }
  const files = unsavedForStash.value
  savingForStash.value = true
  try {
    if (await saveDrafts(props.repository.id, checkout, files) && target.value === checkout) {
      const inIndex = new Set(targetCheckout.value?.changes.filter(isStaged).map(change => change.path))
      push(files.filter(file => inIndex.has(file)))
    }
  } finally {
    savingForStash.value = false
  }
}

/**
 * Asks to confirm dropping stashes.
 * @param entries The stashes.
 */
function askDrop (entries: GitStashEntry[]): void {
  dropping.value = entries
  dropOpen.value = true
}

/**
 * Drops the stashes confirmed, those gone leaving the stashes chosen once the list is read again.
 */
function drop (): void {
  run({ action: 'stashDrop', stashes: dropping.value.map(entry => ({ stash: entry.hash, index: entry.index })) })
}

/**
 * Asks to confirm bringing back files of the stash shown in the target checkout, those it deletes left out; nothing is
 * asked when none of its files is the one given or under the folder given.
 * @param entry The stash.
 * @param subject The path of the file, or of the folder ending with `/`.
 */
function askRestore (entry: GitStashEntry, subject: string): void {
  const changes = (files.value?.files ?? []).filter(change => (subject.endsWith('/') ? change.path.startsWith(subject) : change.path === subject))
  if (!changes.length) {
    return
  }
  confirming.value = entry
  restoreSubject.value = subject
  restoring.value = changes.filter(change => change.status !== 'D').map(change => change.path)
  skipped.value = changes.filter(change => change.status === 'D').map(change => change.path)
  restoreOpen.value = true
}

/** Opens the history of a file, null outside the Git page. */
const showFileHistory = inject(FILE_HISTORY, null)

/**
 * Gives the entries of the menu of a file of a stash: bringing it back in the checkout chosen, and its history from
 * the commit that checkout has checked out.
 * @param entry The stash.
 * @param change The file.
 * @returns The entries.
 */
function fileMenu (entry: GitStashEntry, change: GitFileChange): ContextMenuEntry[] {
  return [
    { label: `Restore in ${targetLabel.value}`, icon: FileDown, disabled: busy.value || !target.value || change.status === 'D', run: () => askRestore(entry, change.path) },
    ...(showFileHistory && target.value
      ? [{ label: 'Show the history of the file…', icon: History, run: () => showFileHistory({ repository: props.repository.id, path: change.path, start: { checkout: target.value }, checkout: target.value }) }]
      : [])
  ]
}

/**
 * Names a stash as git does.
 * @param entry The stash.
 * @returns Such as `stash@{0}`.
 */
function refOf (entry: GitStashEntry): string {
  return `stash@{${entry.index}}`
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-2 p-4">
    <GitActionLine
      v-if="repository.stashAction"
      :action="repository.stashAction"
      @stop="wsStore.gitAction(repository.id, 'stash', true)"
      @dismiss="wsStore.gitAction(repository.id, 'stash', false)"
      @resolve="resolve(repository.stashAction.folder)"
    />
    <GitRefusal
      v-if="target"
      :repository="repository.id"
      :checkout="target"
    />
    <GitConflictDialog
      v-if="resolvingCheckout"
      v-model:open="resolvingOpen"
      :repository="repository"
      :checkout="resolvingCheckout"
    />
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-sm text-muted-foreground">Checkout</span>
      <Select
        v-model="target"
        :options="targets"
        class="h-8 w-48"
      />
      <span class="flex-1" />
      <Button
        size="sm"
        variant="outline"
        class="h-8 gap-1"
        :disabled="busy || !targetCheckout?.changes.length"
        :title="targetCheckout?.changes.length ? 'Put the changes of the checkout aside' : 'The checkout has no change to stash'"
        @click="creating = !creating; message = ''"
      >
        <Plus class="size-3.5" />
        New stash
      </Button>
    </div>
    <form
      v-if="creating"
      class="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-3"
      @submit.prevent="askPush"
    >
      <Input
        v-model="message"
        class="h-8 min-w-48 flex-1 text-sm"
        placeholder="Message of the stash (optional)"
        aria-label="Message of the stash"
      />
      <Select
        v-model="taking"
        :options="takingOptions"
        class="h-8 w-60"
        aria-label="What the stash takes"
      />
      <label
        class="flex items-center gap-2 text-sm"
        :class="taking === 'staged' && 'opacity-50'"
        title="Leave what is staged in the index as well as in the stash"
      >
        <Checkbox
          :model-value="keepIndex && taking !== 'staged'"
          :disabled="taking === 'staged'"
          @update:model-value="value => keepIndex = value === true"
        />
        Keep the index
      </label>
      <Button
        type="button"
        size="sm"
        variant="outline"
        @click="creating = false"
      >
        Cancel
      </Button>
      <Button
        type="submit"
        size="sm"
        :disabled="busy || savingForStash || !takenCount"
      >
        Stash {{ takenCount }} {{ takenCount === 1 ? 'change' : 'changes' }}
      </Button>
    </form>
    <LoadingRows
      v-if="!list"
      label="Reading the stashes"
      :rows="4"
      icon
      two-lines
    />
    <p
      v-else-if="list.error"
      class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
    >
      {{ list.error }}
    </p>
    <p
      v-else-if="!list.stashes.length"
      class="p-2 text-sm text-muted-foreground"
    >
      No stash.
    </p>
    <template v-else>
      <div
        v-if="pickedStashes.length"
        class="flex shrink-0 items-center gap-2 rounded-md border bg-accent/40 px-2 py-1 text-xs"
      >
        <Checkbox
          :model-value="pickedStashes.length === stashes.length ? true : 'indeterminate'"
          aria-label="Select every stash"
          @update:model-value="on => picked = new Set(on === true ? stashes.map(entry => entry.hash) : [])"
        />
        <span class="min-w-0 flex-1 truncate">{{ pickedStashes.length }} {{ pickedStashes.length === 1 ? 'stash' : 'stashes' }} selected</span>
        <Button
          size="sm"
          variant="ghost"
          class="h-6 gap-1 px-2 text-xs text-destructive"
          :disabled="busy"
          @click="askDrop(pickedStashes)"
        >
          <Trash2 class="size-3.5" />
          Drop
        </Button>
        <Button
          size="icon"
          variant="ghost"
          class="size-6"
          title="Clear the selection"
          aria-label="Clear the selection"
          @click="picked = new Set()"
        >
          <X class="size-3.5" />
        </Button>
      </div>
      <div
        v-bind="containerProps"
        class="surface @container max-h-56 shrink-0 rounded-md border p-1 outline-none"
        role="list"
        aria-label="Stashes"
        tabindex="-1"
        @keydown="moveWithArrows"
      >
        <div v-bind="wrapperProps">
          <div
            v-for="{ data: entry } in shownStashes"
            :key="entry.hash"
            :class="cn('group relative flex h-8 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-accent/50', selected === entry.hash && 'bg-accent')"
            role="listitem"
            :data-stash="entry.index"
            @click="selected = entry.hash"
          >
            <Checkbox
              :model-value="picked.has(entry.hash)"
              :aria-label="`Select ${refOf(entry)}`"
              @click.stop
              @mousedown="stashPick.press"
              @update:model-value="on => stashPick.pick(entry, on === true)"
            />
            <span class="w-16 shrink-0 font-mono text-xs text-muted-foreground">{{ refOf(entry) }}</span>
            <span
              class="min-w-0 flex-1 truncate"
              :title="entry.subject"
            >{{ entry.subject }}</span>
            <span
              v-if="entry.untracked"
              class="shrink-0 rounded-full border px-1.5 text-[11px] text-muted-foreground"
            >untracked</span>
            <span class="hidden w-24 shrink-0 truncate text-right text-xs text-muted-foreground @xl:block">{{ formatRelativeDate(new Date(entry.date).toISOString()) }}</span>
            <span class="w-16 shrink-0 text-right font-mono text-xs text-primary">{{ shortHash(entry.hash) }}</span>
            <div class="pointer-events-none absolute inset-y-0 right-1 flex items-center gap-0.5 rounded bg-popover pl-1 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
              <Button
                size="sm"
                variant="ghost"
                class="h-6 gap-1 px-2 text-xs"
                :disabled="busy || !target"
                title="Apply its changes in the checkout, keeping the stash"
                @click.stop="run({ action: 'stashApply', stash: entry.hash, index: entry.index, pop: false })"
              >
                <ArchiveRestore class="size-3.5" />
                Apply
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="h-6 gap-1 px-2 text-xs"
                :disabled="busy || !target"
                title="Apply its changes in the checkout, then drop the stash unless they conflict"
                @click.stop="run({ action: 'stashApply', stash: entry.hash, index: entry.index, pop: true })"
              >
                <Upload class="size-3.5" />
                Pop
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-6 text-destructive"
                :disabled="busy"
                :title="`Drop ${refOf(entry)}`"
                @click.stop="askDrop([entry])"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>
      <template v-if="stash">
        <div class="flex shrink-0 flex-wrap items-center gap-2 text-sm">
          <span class="min-w-0 flex-1 truncate text-muted-foreground">
            <span class="font-mono">{{ refOf(stash) }}</span> · {{ stash.subject }}
          </span>
          <Button
            size="sm"
            variant="outline"
            class="h-7 max-w-72 gap-1 text-xs"
            :disabled="busy || !file || !target"
            :title="file ? `Bring back ${file} from the stash in ${targetLabel}` : 'Choose a file'"
            @click="file && askRestore(stash, file)"
          >
            <FileDown class="size-3.5 shrink-0" />
            <span class="truncate">Restore {{ file ? file.split('/').pop() : 'a file' }}</span>
          </Button>
          <div class="surface flex overflow-hidden rounded-md border">
            <Button
              size="sm"
              variant="ghost"
              class="h-7 gap-1 rounded-none border-r px-2 text-xs"
              :disabled="busy || !target"
              :title="`Apply every change of the stash in ${targetLabel}, keeping the stash`"
              @click="run({ action: 'stashApply', stash: stash.hash, index: stash.index, pop: false })"
            >
              <ArchiveRestore class="size-3.5" />
              Apply
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 gap-1 rounded-none border-r px-2 text-xs"
              :disabled="busy || !target"
              :title="`Apply every change of the stash in ${targetLabel}, then drop it unless they conflict`"
              @click="run({ action: 'stashApply', stash: stash.hash, index: stash.index, pop: true })"
            >
              <Upload class="size-3.5" />
              Pop
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 gap-1 rounded-none px-2 text-xs text-destructive"
              :disabled="busy"
              @click="askDrop([stash])"
            >
              <Trash2 class="size-3.5" />
              Drop
            </Button>
          </div>
        </div>
        <GitChangeColumns
          v-model:file="file"
          class="min-h-64 flex-1"
          auto-save-id="devtool-git-stash"
          :state-key="`git-stash:${repository.id}:${stash.hash}`"
          :commits="null"
          :files="files?.files ?? null"
          :files-error="files?.error"
          :content="diff?.content ?? null"
          :diff-error="diff?.error"
          :file-menu="change => fileMenu(stash!, change)"
          :folder-menu="folder => [{ label: `Restore the folder in ${targetLabel}`, icon: FileDown, disabled: busy || !target, run: () => askRestore(stash!, folder) }]"
        />
      </template>
      <p
        v-else
        class="text-sm text-muted-foreground"
      >
        Choose a stash to see its files.
      </p>
    </template>
    <ConfirmDialog
      v-model:open="dropOpen"
      :title="dropping.length === 1 ? 'Drop a stash' : `Drop ${dropping.length} stashes`"
      confirm-label="Drop"
      @confirm="drop"
    >
      <p>
        {{ dropping.length === 1 ? 'This stash is dropped' : 'These stashes are dropped' }}: their changes are lost unless they were applied somewhere.
      </p>
      <ul class="mt-2 space-y-0.5">
        <li
          v-for="entry in dropping"
          :key="entry.hash"
          class="truncate"
        >
          <span class="font-mono">{{ refOf(entry) }}</span> · {{ entry.subject }}
        </li>
      </ul>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="restoreOpen"
      :title="restoring.length === 1 ? 'Restore a file of the stash' : `Restore ${restoring.length} files of the stash`"
      :confirm-label="overwritten.length ? 'Restore, losing the changes' : 'Restore'"
      :disabled="!restoring.length"
      @confirm="confirming && run({ action: 'stashRestoreFiles', stash: confirming.hash, index: confirming.index, paths: restoring, overwrite: overwritten.length > 0 })"
    >
      <p>
        {{ restoring.length === 1 ? 'This file is' : 'These files are' }} brought back as the stash holds them in {{ targetLabel }}.
        <template v-if="overwritten.length">
          Those marked have changes there, which are lost.
        </template>
      </p>
      <ul class="mt-2 max-h-56 overflow-y-auto font-mono text-xs">
        <li
          v-for="path in restoring"
          :key="path"
          :class="cn('truncate', overwritten.includes(path) && 'text-destructive')"
          :title="path"
        >
          {{ overwritten.includes(path) ? '! ' : '' }}{{ path }}
        </li>
      </ul>
      <p
        v-if="skipped.length"
        class="mt-2"
      >
        {{ skipped.length }} {{ skipped.length === 1 ? 'file the stash deletes is' : 'files the stash deletes are' }} left as they are.
      </p>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="unsavedStashOpen"
      title="Edits not saved"
      confirm-label="Save all and stash"
      alternate-label="Stash anyway"
      safe
      @confirm="saveAndPush"
      @alternate="push"
    >
      <p>
        {{ unsavedForStash.length === 1 ? 'This file has edits not saved, which the stash leaves out:' : `These ${unsavedForStash.length} files have edits not saved, which the stash leaves out:` }}
      </p>
      <ul class="mt-2 max-h-48 overflow-y-auto font-mono text-xs">
        <li
          v-for="unsaved in unsavedForStash"
          :key="unsaved"
          class="truncate"
          :title="unsaved"
        >
          {{ unsaved }}
        </li>
      </ul>
    </ConfirmDialog>
  </div>
</template>

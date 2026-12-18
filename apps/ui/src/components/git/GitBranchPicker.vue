<script setup lang="ts">
import { computed, onBeforeUnmount, type Ref, shallowRef, watch } from 'vue'
import { Check, ChevronDown, ChevronRight, Folder, GitBranch } from '@lucide/vue'
import { CheckMark } from '@/components/ui/checkbox'
import LoadingRows from '@/components/LoadingRows.vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger, TreeItem, TreeRoot, TreeVirtualizer } from 'reka-ui'
import GitFoldButtons from '@/components/git/GitFoldButtons.vue'
import { isBoolean, isStringList, isText, useKeptState } from '@/composables/useKeptState'
import { type BranchNode, branchFolderKeys, branchFolders, branchTree, HEAD } from '@/lib/git'
import { cn } from '@/lib/utils'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The identifier of the repository. */
  repository: string
  /**
   * The value chosen, marked in the list: a branch, local or of a remote, or `HEAD`; or the branches chosen, a list
   * keeping the picker open while each is chosen or chosen again.
   */
  selected: string | readonly string[]
  /** The branch checked out, offered first as `HEAD`; undefined to offer branches only. */
  head?: string
  /** Tabs shown after those of the branches, their content given by the slot `tab`. */
  tabs?: { value: string, label: string, count?: number }[]
  /** Names the use of the picker, whether it is open and what it shows then kept under it for the session; none by default. */
  stateKey?: string
}>()

const emit = defineEmits<{
  /** A value was chosen: a branch, local or of a remote such as `origin/feat`, or `HEAD`. */
  choose: [value: string]
}>()

/** The height of a row of the list, in pixels. */
const ROW_HEIGHT = 28

/**
 * Gives a state of the screen of the picker, kept for the session under the name of its use when it has one.
 * @param name The state.
 * @param initial Gives the value at first.
 * @param valid Tells whether a value read back has the expected form.
 * @returns The value.
 */
function pickerState<T> (name: string, initial: () => T, valid: (value: unknown) => value is T): Ref<T> {
  return props.stateKey === undefined ? shallowRef(initial()) : useKeptState(() => `branch-picker:${props.stateKey}:${name}`, initial, valid)
}

const open = pickerState('open', () => false, isBoolean)
const filter = pickerState('filter', () => '', isText)
const tab = pickerState('tab', () => 'local', isText)
const expanded = pickerState('expanded', (): string[] => [], isStringList)
/** Whether the folder of the only remote was opened since the picker opened, never opened again once closed. */
let remoteOpened = open.value
watch(wsStore.ready, ready => {
  if (ready && open.value) {
    wsStore.gitBranchesRead(props.repository)
  }
}, { immediate: true })
onBeforeUnmount(() => {
  open.value = false
})

const chosen = computed(() => new Set(typeof props.selected === 'string' ? [props.selected] : props.selected))
/** Whether several branches are chosen, each marked by a box ticked. */
const multiple = computed(() => typeof props.selected !== 'string')
const branches = computed(() => gitStore.branches.value[props.repository] ?? null)
const names = computed(() => (tab.value === 'local' ? branches.value?.local : branches.value?.remote) ?? [])
const items = computed<BranchNode[]>(() => {
  const search = filter.value.trim().toLowerCase()
  if (!search) {
    return branchTree(names.value)
  }
  return names.value.filter(name => name.toLowerCase().includes(search)).map(name => ({ key: name, label: name, branch: name, count: 1, children: [] }))
})

/**
 * Reads the branches of the repository each time the picker opens, showing the tab and the folders of the value chosen.
 * @param value Whether the picker is open.
 */
function opened (value: boolean): void {
  open.value = value
  if (!value) {
    return
  }
  const first = [...chosen.value][0] ?? ''
  filter.value = ''
  tab.value = branches.value?.remote.includes(first) ? 'remote' : 'local'
  expanded.value = [...new Set([...chosen.value].flatMap(name => branchFolders(name)))]
  remoteOpened = false
  wsStore.gitBranchesRead(props.repository)
}

watch([open, tab, items], ([shown, current, nodes]) => {
  const only = nodes.length === 1 && nodes[0].branch === null ? nodes[0].key : null
  if (!shown || current !== 'remote' || filter.value.trim() || remoteOpened || only === null) {
    return
  }
  remoteOpened = true
  if (!expanded.value.includes(only)) {
    expanded.value = [...expanded.value, only]
  }
}, { immediate: true })

/**
 * Chooses a value, closing the picker unless several values are chosen.
 * @param value The branch or `HEAD`.
 */
function choose (value: string): void {
  if (typeof props.selected === 'string') {
    open.value = false
  }
  emit('choose', value)
}

/**
 * Chooses the branch of a node selected, or, from the keyboard, opens or closes a folder, which a click already does.
 * @param node The node.
 * @param event The selection.
 * @param event.detail The selection.
 * @param event.detail.originalEvent The click or the key pressed.
 */
function onSelect (node: BranchNode, event: { detail: { originalEvent: Event } }): void {
  if (node.branch !== null) {
    choose(node.branch)
  } else if (event.detail.originalEvent.type === 'keydown') {
    expanded.value = expanded.value.includes(node.key) ? expanded.value.filter(key => key !== node.key) : [...expanded.value, node.key]
  }
}
</script>

<template>
  <PopoverRoot
    :open="open"
    @update:open="opened"
  >
    <PopoverTrigger as-child>
      <slot />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 flex max-h-(--reka-popover-content-available-height) w-104 max-w-(--reka-popover-content-available-width) flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <div class="mb-1 flex shrink-0 items-center gap-0.5">
          <input
            v-model="filter"
            class="h-7 min-w-0 flex-1 rounded-sm border bg-transparent px-2 text-sm outline-none"
            placeholder="Search branches"
            aria-label="Search branches"
          >
          <GitFoldButtons
            v-if="!filter.trim()"
            @expand="expanded = branchFolderKeys(items)"
            @collapse="expanded = []"
          />
          <slot name="actions" />
        </div>
        <button
          v-if="head !== undefined"
          type="button"
          :class="cn('relative flex shrink-0 items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-left text-sm hover:bg-accent', chosen.has(HEAD) && 'font-medium')"
          @click="choose(HEAD)"
        >
          <CheckMark
            v-if="multiple"
            class="absolute left-1.5"
            :checked="chosen.has(HEAD)"
          />
          <Check
            v-else-if="chosen.has(HEAD)"
            class="absolute left-2 size-3.5"
          />
          <span class="min-w-0 flex-1 truncate">HEAD ({{ head || 'detached' }})</span>
        </button>
        <slot
          name="before"
          :close="() => opened(false)"
        />
        <div
          class="mb-1 flex h-7 shrink-0 items-center gap-0.5 rounded-md border p-0.5"
          role="tablist"
          aria-label="Kind of branches"
        >
          <button
            v-for="entry in [{ value: 'local', label: 'Local', count: branches?.local.length }, { value: 'remote', label: 'Remote', count: branches?.remote.length }, ...(tabs ?? [])]"
            :key="entry.value"
            type="button"
            role="tab"
            :aria-selected="tab === entry.value"
            :class="cn('flex h-full flex-1 items-center justify-center gap-1.5 rounded text-xs text-muted-foreground hover:text-foreground', tab === entry.value && 'bg-accent text-foreground')"
            @click="tab = entry.value"
          >
            {{ entry.label }}
            <span
              v-if="entry.count !== undefined"
              class="tabular-nums text-muted-foreground"
            >{{ entry.count }}</span>
          </button>
        </div>
        <div
          v-if="tab !== 'local' && tab !== 'remote'"
          class="min-h-0 overflow-y-auto"
          role="tabpanel"
        >
          <slot
            name="tab"
            :tab="tab"
            :search="filter.trim().toLowerCase()"
          />
        </div>
        <LoadingRows
          v-else-if="!branches"
          label="Reading the branches"
          icon
        />
        <p
          v-else-if="branches.error"
          class="px-2 py-1.5 text-sm text-destructive"
        >
          {{ branches.error }}
        </p>
        <p
          v-else-if="!items.length"
          class="px-2 py-1.5 text-sm text-muted-foreground"
        >
          {{ filter.trim() ? 'No branch matches.' : `No ${tab} branch.` }}
        </p>
        <TreeRoot
          v-else
          v-model:expanded="expanded"
          :items="items"
          :get-key="node => node.key"
          :aria-label="tab === 'local' ? 'Local branches' : 'Remote branches'"
          class="min-h-0 overflow-y-auto"
        >
          <TreeVirtualizer
            v-slot="{ item }"
            :estimate-size="ROW_HEIGHT"
            :text-content="node => (node as BranchNode).label"
          >
            <TreeItem
              v-slot="{ isExpanded }"
              v-bind="item.bind"
              :title="item.value.branch ?? undefined"
              class="group flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-sm pr-2 text-sm outline-none hover:bg-accent focus-visible:bg-accent"
              :style="{ paddingLeft: `${(item.level - 1) * 14 + 6}px` }"
              @select="event => onSelect(item.value as BranchNode, event)"
            >
              <template v-if="item.value.branch === null">
                <ChevronDown
                  v-if="isExpanded"
                  class="size-3.5 shrink-0 text-muted-foreground"
                />
                <ChevronRight
                  v-else
                  class="size-3.5 shrink-0 text-muted-foreground"
                />
                <Folder class="size-3.5 shrink-0 text-muted-foreground" />
                <span class="min-w-0 flex-1 truncate">{{ item.value.label }}</span>
                <span class="shrink-0 text-xs text-muted-foreground tabular-nums">{{ item.value.count }}</span>
              </template>
              <template v-else>
                <span
                  v-if="multiple"
                  role="checkbox"
                  :aria-checked="chosen.has(item.value.branch ?? '')"
                  :aria-label="`Choose ${item.value.branch}`"
                >
                  <CheckMark :checked="chosen.has(item.value.branch ?? '')" />
                </span>
                <span
                  v-else
                  class="size-3.5 shrink-0"
                />
                <GitBranch class="size-3.5 shrink-0 text-muted-foreground" />
                <span :class="cn('min-w-0 flex-1 truncate', chosen.has(item.value.branch ?? '') && 'font-medium')">{{ item.value.label }}</span>
                <slot
                  name="item"
                  :branch="item.value.branch ?? ''"
                />
                <Check
                  v-if="!multiple && chosen.has(item.value.branch ?? '')"
                  class="size-3.5 shrink-0"
                />
              </template>
            </TreeItem>
          </TreeVirtualizer>
        </TreeRoot>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

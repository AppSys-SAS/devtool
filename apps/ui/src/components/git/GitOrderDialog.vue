<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DialogClose, DialogContent, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from '@lucide/vue'
import { type GitRepositoryGroup, SORT_MODES, sortKeys, type SortMode } from '@appsys-sas/devtool-shared'
import ConfigFileChoice from '@/components/ConfigFileChoice.vue'
import SidebarOrderList from '@/components/sidebar-order/SidebarOrderList.vue'
import { Button } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { isStringList, useKeptState } from '@/composables/useKeptState'
import type { SidebarOrderItem } from '@/composables/useSidebarOrderEdit'
import configStore from '@/stores/config'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

const open = defineModel<boolean>('open', { required: true })

const SORT_LABELS: Record<SortMode, string> = { config: 'As configured', name: 'By name', manual: 'By hand' }
const SORT_OPTIONS = SORT_MODES.map(mode => ({ label: SORT_LABELS[mode], value: mode }))
/** The value of the selector of a repository in no group, a select never taking an empty value. */
const NO_GROUP = '__none__'

/** The file the order is written to. */
const file = ref<'local' | 'declared'>('declared')
/** How the repositories are ordered, as edited. */
const sort = ref<SortMode>('config')
/** The identifiers of the repositories in the order chosen by hand, as edited. */
const order = ref<string[]>([])
/** The groups, in their order, as edited. */
const groups = ref<GitRepositoryGroup[]>([])

/** The order and the groups as edited in the window, with the file they are written to. */
interface OrderDraft {
  file: 'local' | 'declared'
  sort: SortMode
  order: string[]
  groups: GitRepositoryGroup[]
}

/**
 * Tells whether a value read back is an order as edited in the window.
 * @param value The value.
 * @returns Whether it is one.
 */
function isOrderDraft (value: unknown): value is OrderDraft {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const draft = value as Record<string, unknown>
  return (draft.file === 'local' || draft.file === 'declared')
    && SORT_MODES.includes(draft.sort as SortMode)
    && isStringList(draft.order)
    && Array.isArray(draft.groups)
    && draft.groups.every((group: unknown) => typeof group === 'object' && group !== null && typeof (group as Record<string, unknown>).name === 'string' && isStringList((group as Record<string, unknown>).repositories))
}

/** The edits of the window while it is open, kept for the session so a reload shows them again. */
const draft = useKeptState<OrderDraft | null>(() => 'git-order', () => null, isOrderDraft)

watch([open, () => configStore.mcp.value !== null], ([shown, received]) => {
  if (!shown) {
    draft.value = null
    return
  }
  if (!received) {
    return
  }
  const settings = configStore.git.value
  const source: OrderDraft = draft.value ?? { file: configStore.mcp.value?.localFile ? 'local' : 'declared', sort: settings.sort, order: settings.order, groups: settings.groups }
  file.value = source.file
  sort.value = source.sort
  order.value = [...source.order]
  groups.value = source.groups.map(group => ({ name: group.name, repositories: [...group.repositories] }))
}, { immediate: true })
watch([file, sort, order, groups], () => {
  if (open.value && configStore.mcp.value !== null) {
    draft.value = { file: file.value, sort: sort.value, order: [...order.value], groups: groups.value.map(group => ({ name: group.name, repositories: [...group.repositories] })) }
  }
})

/** The repositories the list of the page shows, as items of an ordered list. */
const items = computed<SidebarOrderItem[]>(() => (gitStore.repositories.value ?? []).filter(repository => repository.listed).map(repository => ({ key: repository.id, name: repository.name, icon: 'lucide:git-branch' })))
/** The identifiers of the repositories in the order the list would show them, groups aside. */
const sorted = computed(() => sortKeys(items.value, sort.value, order.value))
/**
 * Gives the value of the selector choosing a group, from its place among the groups, which names a group even while
 * its name is empty or the same as another's.
 * @param index Its place among the groups.
 * @returns The value.
 */
function groupValue (index: number): string {
  return `group-${index}`
}

/** The options of the selector of the group of a repository. */
const groupOptions = computed(() => [{ label: 'No group', value: NO_GROUP }, ...groups.value.map((group, index) => ({ label: group.name.trim() || 'Unnamed group', value: groupValue(index) }))])
/** Why the groups cannot be saved, null when they can. */
const invalid = computed(() => {
  const names = groups.value.map(group => group.name.trim())
  return names.some(name => !name) ? 'Every group needs a name.' : new Set(names).size !== names.length ? 'Two groups have the same name.' : null
})

/**
 * Gives the group a repository is in.
 * @param id The identifier of the repository.
 * @returns The place of its group among the groups, null for none.
 */
function groupOf (id: string): number | null {
  const index = groups.value.findIndex(group => group.repositories.includes(id))
  return index === -1 ? null : index
}

/**
 * Gives the value the selector of the group of a repository shows.
 * @param id The identifier of the repository.
 * @returns The value of its group, as {@link groupValue} gives it, {@link NO_GROUP} for none.
 */
function selectedGroup (id: string): string {
  const group = groupOf(id)
  return group === null ? NO_GROUP : groupValue(group)
}

/**
 * Gives the repositories of a group, in the order the list shows them.
 * @param group The place of the group among the groups, null for the repositories of none.
 * @returns The items.
 */
function listOf (group: number | null): SidebarOrderItem[] {
  return sorted.value.filter(key => groupOf(key) === group).flatMap(key => items.value.find(item => item.key === key) ?? [])
}

/**
 * Gives the groups in the order the window shows them, the repositories of none first.
 * @returns Their places among the groups, null for the repositories of none.
 */
function shownGroups (): (number | null)[] {
  return [null, ...groups.value.map((_group, index) => index)]
}

/**
 * Changes how the repositories are ordered, an order by hand keeping the order shown.
 * @param value The mode chosen.
 */
function chooseSort (value: string | undefined): void {
  if (!value || !SORT_MODES.includes(value as SortMode)) {
    return
  }
  const shown = shownGroups().flatMap(group => listOf(group).map(item => item.key))
  sort.value = value as SortMode
  order.value = value === 'manual' ? shown : []
}

/**
 * Puts the repositories of a group in the order they were dragged to, the others kept where they are.
 * @param group The place of the group among the groups, null for the repositories of none.
 * @param keys The identifiers of its repositories, in the new order.
 */
function move (group: number | null, keys: string[]): void {
  order.value = shownGroups().flatMap(entry => (entry === group ? keys : listOf(entry).map(item => item.key)))
  sort.value = 'manual'
}

/**
 * Moves a repository to a group, or out of every group.
 * @param id The identifier of the repository.
 * @param value The value of the group chosen, as {@link groupValue} gives it, {@link NO_GROUP} for none.
 */
function chooseGroup (id: string, value: string | undefined): void {
  groups.value = groups.value.map((group, index) => ({
    name: group.name,
    repositories: value === groupValue(index) ? [...group.repositories.filter(entry => entry !== id), id] : group.repositories.filter(entry => entry !== id)
  }))
}

/**
 * Adds an empty group under the others, named so that no other group has its name.
 */
function addGroup (): void {
  let index = groups.value.length + 1
  while (groups.value.some(group => group.name === `Group ${index}`)) {
    index++
  }
  groups.value = [...groups.value, { name: `Group ${index}`, repositories: [] }]
}

/**
 * Renames a group.
 * @param index Its place among the groups.
 * @param name Its new name.
 */
function renameGroup (index: number, name: string | number): void {
  groups.value = groups.value.map((group, at) => (at === index ? { ...group, name: String(name) } : group))
}

/**
 * Moves a group one place up or down among the groups, the page showing them in that order.
 * @param index Its place among the groups.
 * @param offset -1 to move it up, 1 to move it down.
 */
function moveGroup (index: number, offset: -1 | 1): void {
  const target = index + offset
  if (target < 0 || target >= groups.value.length) {
    return
  }
  const moved = [...groups.value]
  ;[moved[index], moved[target]] = [moved[target], moved[index]]
  groups.value = moved
}

/**
 * Removes a group, its repositories going back to no group.
 * @param index Its place among the groups.
 */
function removeGroup (index: number): void {
  groups.value = groups.value.filter((_group, at) => at !== index)
}

/**
 * Writes the order and the groups to the file chosen, then closes the window.
 */
function save (): void {
  if (invalid.value) {
    return
  }
  const known = new Set(items.value.map(item => item.key))
  wsStore.gitOrderSet({
    sort: sort.value,
    order: sort.value === 'manual' ? order.value.filter(key => known.has(key)) : [],
    groups: groups.value.map(group => ({ name: group.name.trim(), repositories: group.repositories }))
  }, file.value)
  open.value = false
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border p-6 shadow-lg sm:max-w-xl"
      >
        <div class="flex items-center justify-between gap-2">
          <DialogTitle class="text-lg font-semibold">
            Order of the repositories
          </DialogTitle>
          <DialogClose
            class="rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="Close"
          >
            <X class="size-4" />
          </DialogClose>
        </div>
        <div class="min-h-0 space-y-4 overflow-y-auto">
          <ConfigFileChoice
            v-model="file"
            :local-file="configStore.mcp.value?.localFile ?? null"
            shared-hint="adt.git is written where it is declared, shared with the others once pushed or committed."
          />
          <div class="flex items-center gap-2 text-sm">
            <span class="font-medium">Sort</span>
            <Select
              :model-value="sort"
              :options="SORT_OPTIONS"
              class="h-7 w-36 text-xs"
              @update:model-value="chooseSort"
            />
            <span class="text-xs text-muted-foreground">Drag the repositories to order them by hand.</span>
          </div>
          <div class="space-y-1">
            <div class="text-xs font-medium text-muted-foreground">
              No group
            </div>
            <SidebarOrderList
              :items="listOf(null)"
              draggable
              @move="keys => move(null, keys)"
            >
              <template #actions="{ item }">
                <Select
                  :model-value="selectedGroup(item.key)"
                  :options="groupOptions"
                  class="h-6 w-32 text-xs"
                  @update:model-value="value => chooseGroup(item.key, value)"
                />
              </template>
            </SidebarOrderList>
            <p
              v-if="!listOf(null).length"
              class="px-2 text-xs text-muted-foreground"
            >
              Every repository is in a group.
            </p>
          </div>
          <div
            v-for="(group, index) in groups"
            :key="index"
            class="space-y-1"
          >
            <div class="flex items-center gap-1.5">
              <Input
                :model-value="group.name"
                class="h-7 flex-1 text-sm font-medium"
                aria-label="Name of the group"
                @update:model-value="name => renameGroup(index, name)"
              />
              <Button
                size="icon"
                variant="ghost"
                class="size-7 text-muted-foreground"
                :disabled="index === 0"
                :aria-label="`Move the group ${group.name} up`"
                @click="moveGroup(index, -1)"
              >
                <ArrowUp class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-7 text-muted-foreground"
                :disabled="index === groups.length - 1"
                :aria-label="`Move the group ${group.name} down`"
                @click="moveGroup(index, 1)"
              >
                <ArrowDown class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-7 text-muted-foreground"
                :aria-label="`Remove the group ${group.name}`"
                @click="removeGroup(index)"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </div>
            <SidebarOrderList
              :items="listOf(index)"
              draggable
              @move="keys => move(index, keys)"
            >
              <template #actions="{ item }">
                <Select
                  :model-value="selectedGroup(item.key)"
                  :options="groupOptions"
                  class="h-6 w-32 text-xs"
                  @update:model-value="value => chooseGroup(item.key, value)"
                />
              </template>
            </SidebarOrderList>
            <p
              v-if="!listOf(index).length"
              class="px-2 text-xs text-muted-foreground"
            >
              No repository yet: choose this group for one of them.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            class="gap-1.5"
            @click="addGroup"
          >
            <Plus class="size-3.5" />
            Add a group
          </Button>
        </div>
        <p
          v-if="invalid"
          class="text-xs text-destructive"
        >
          {{ invalid }}
        </p>
        <div class="flex justify-end gap-2">
          <DialogClose as-child>
            <Button variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <Button
            :disabled="invalid !== null"
            @click="save"
          >
            Save
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

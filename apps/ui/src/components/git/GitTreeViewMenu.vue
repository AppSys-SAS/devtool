<script setup lang="ts">
import { Check, Eye, FoldVertical, UnfoldVertical } from '@lucide/vue'
import { DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuItemIndicator, DropdownMenuLabel, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui'
import { Button } from '@/components/ui/button'
import type { GitTreeView } from '@/composables/useGitTreeView'

/** The view options, changed one at a time, the menu kept open. */
const view = defineModel<GitTreeView>({ required: true })

defineProps<{
  /** Whether the linear branches may be folded: no search leaves commits out. */
  foldable: boolean
}>()

const emit = defineEmits<{
  /** Asks to fold every linear branch of the graph, or to show every commit again. */
  fold: [on: boolean]
}>()

/** The options of the menu, by group. */
const GROUPS: { label: string, options: { key: keyof GitTreeView, label: string }[] }[] = [
  {
    label: 'Show',
    options: [
      { key: 'longEdges', label: 'Long edges' },
      { key: 'compactReferences', label: 'Compact references' },
      { key: 'tagNames', label: 'Tag names' },
      { key: 'referencesLeft', label: 'References on the left' },
      { key: 'forgeAvatars', label: 'Pictures from the forge' }
    ]
  },
  {
    label: 'Columns',
    options: [
      { key: 'avatar', label: 'Author avatar' },
      { key: 'author', label: 'Author' },
      { key: 'date', label: 'Date' },
      { key: 'hash', label: 'Hash' }
    ]
  },
  {
    label: 'Graph',
    options: [
      { key: 'avatarGraph', label: 'Avatar graph' },
      { key: 'dateOrder', label: 'Sort by commit date' },
      { key: 'firstParent', label: 'First parent only' }
    ]
  },
  {
    label: 'Highlight',
    options: [
      { key: 'myCommits', label: 'My commits' },
      { key: 'mergeCommits', label: 'Merge commits' },
      { key: 'currentBranch', label: 'Current branch' }
    ]
  }
]

/**
 * Turns a view option on or off.
 * @param key The option.
 * @param on Whether it is on.
 */
function set (key: keyof GitTreeView, on: boolean): void {
  view.value = { ...view.value, [key]: on }
}
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <Button
        size="icon"
        variant="ghost"
        class="size-8 shrink-0"
        title="View options"
        aria-label="View options"
      >
        <Eye class="size-3.5" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 max-h-(--reka-dropdown-menu-content-available-height) min-w-56 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <template
          v-for="(group, position) in GROUPS"
          :key="group.label"
        >
          <DropdownMenuSeparator
            v-if="position"
            class="-mx-1 my-1 h-px bg-border"
          />
          <DropdownMenuGroup>
            <DropdownMenuLabel class="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
              {{ group.label }}
            </DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              v-for="option in group.options"
              :key="option.key"
              :model-value="view[option.key]"
              class="relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              @update:model-value="on => set(option.key, on)"
              @select.prevent
            >
              <DropdownMenuItemIndicator class="absolute left-2 inline-flex items-center">
                <Check class="size-3.5" />
              </DropdownMenuItemIndicator>
              {{ option.label }}
            </DropdownMenuCheckboxItem>
            <template v-if="group.label === 'Graph'">
              <DropdownMenuItem
                v-for="action in [{ on: true, label: 'Collapse linear branches', icon: FoldVertical }, { on: false, label: 'Expand linear branches', icon: UnfoldVertical }]"
                :key="action.label"
                :disabled="!foldable"
                :title="foldable ? undefined : 'Not while a search or the first parents only limit the history'"
                class="relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-sm outline-none data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                @select="emit('fold', action.on)"
              >
                <component
                  :is="action.icon"
                  class="absolute left-2 size-3.5"
                />
                {{ action.label }}
              </DropdownMenuItem>
            </template>
          </DropdownMenuGroup>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

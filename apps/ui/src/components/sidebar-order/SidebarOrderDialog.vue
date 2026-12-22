<script setup lang="ts">
import { watch } from 'vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { X } from '@lucide/vue'
import { SORT_MODES, type SortMode } from '@appsys-sas/devtool-shared'
import ConfigFileChoice from '@/components/ConfigFileChoice.vue'
import SidebarOrderList from '@/components/sidebar-order/SidebarOrderList.vue'
import { Button } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { Select } from '@/components/ui/select'
import { type SidebarOrderList as OrderedList, useSidebarOrderEdit } from '@/composables/useSidebarOrderEdit'
import configStore from '@/stores/config'

const open = defineModel<boolean>('open', { required: true })

const SORT_LABELS: Record<SortMode, string> = { config: 'As configured', name: 'By name', manual: 'By hand' }
const SORT_OPTIONS = SORT_MODES.map(mode => ({ label: SORT_LABELS[mode], value: mode }))

const { file, changed, sections, contents, ordering, shown, setSort, move, start, save } = useSidebarOrderEdit()

watch(open, isOpen => {
  if (isOpen) {
    start()
  }
})

/**
 * Changes how a list is ordered from its selector.
 * @param list The list.
 * @param value The mode chosen.
 */
function choose (list: OrderedList, value: string | undefined): void {
  if (value && SORT_MODES.includes(value as SortMode)) {
    setSort(list, value as SortMode)
  }
}

/**
 * Writes the changes and closes the window.
 */
function saveAndClose (): void {
  save()
  open.value = false
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border p-6 shadow-lg sm:max-w-xl"
        @interact-outside="event => changed && event.preventDefault()"
      >
        <div class="flex items-center justify-between gap-2">
          <DialogTitle class="text-lg font-semibold">
            Order of the sidebar
          </DialogTitle>
          <DialogClose
            class="rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="Close"
          >
            <X class="size-4" />
          </DialogClose>
        </div>
        <DialogDescription class="-mt-2 text-sm text-muted-foreground">
          The order of the sections, and of the rows and projects of each section.
        </DialogDescription>
        <div class="min-h-0 space-y-3 overflow-y-auto">
          <ConfigFileChoice
            v-model="file"
            :local-file="configStore.mcp.value?.localFile ?? null"
            shared-hint="adt.sidebar and each section are written where they are declared, shared with the others once pushed or committed."
          />
          <div class="flex items-center gap-2 text-sm">
            <span class="font-medium">Sections</span>
            <Select
              :model-value="ordering(sections).sort"
              :options="SORT_OPTIONS"
              class="h-7 w-36 text-xs"
              aria-label="Order of the sections"
              @update:model-value="choose(sections, $event)"
            />
          </div>
          <SidebarOrderList
            :items="shown(sections)"
            :draggable="ordering(sections).sort === 'manual'"
            @move="move(sections, $event)"
          >
            <template #default="{ item }">
              <div
                v-if="contents[item.key]"
                class="mt-1 mb-2 ml-6 space-y-1"
              >
                <div class="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>Content</span>
                  <Select
                    :model-value="ordering(contents[item.key]).sort"
                    :options="SORT_OPTIONS"
                    class="h-6 w-32 text-xs"
                    :aria-label="`Order of the content of ${item.name}`"
                    @update:model-value="choose(contents[item.key], $event)"
                  />
                </div>
                <SidebarOrderList
                  :items="shown(contents[item.key])"
                  :draggable="ordering(contents[item.key]).sort === 'manual'"
                  @move="move(contents[item.key], $event)"
                />
              </div>
            </template>
          </SidebarOrderList>
        </div>
        <div class="flex justify-end gap-2">
          <DialogClose as-child>
            <Button variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <Button @click="saveAndClose">
            {{ changed ? `Save (${changed})` : 'Save' }}
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

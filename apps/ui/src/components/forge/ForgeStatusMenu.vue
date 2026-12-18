<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, Search } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import type { ForgeIssueStatus } from '@appsys-sas/devtool-shared'
import { FORGE_STATUS_ICONS } from '@/lib/forge'

const props = defineProps<{
  /** The statuses offered, in the order of the forge. */
  statuses: ForgeIssueStatus[]
}>()

/** The identifier of the status chosen. */
const chosen = defineModel<string>({ required: true })

const open = ref(false)
const search = ref('')

/** The status chosen, null when it is none of those offered. */
const current = computed(() => props.statuses.find(status => status.id === chosen.value) ?? null)

/** The statuses whose name holds the words searched. */
const shown = computed(() => {
  const words = search.value.trim().toLowerCase()
  return words ? props.statuses.filter(status => status.label.toLowerCase().includes(words)) : props.statuses
})

/**
 * Opens or closes the menu, the search emptied each time it opens.
 * @param value Whether the menu opens.
 */
function opened (value: boolean): void {
  open.value = value
  if (value) {
    search.value = ''
  }
}

/**
 * Chooses a status, then closes the menu.
 * @param id The identifier of the status.
 */
function choose (id: string): void {
  chosen.value = id
  opened(false)
}
</script>

<template>
  <PopoverRoot
    :open="open"
    @update:open="opened"
  >
    <PopoverTrigger as-child>
      <button
        type="button"
        class="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-card px-2.5 text-xs shadow-xs outline-none dark:bg-input/30 dark:hover:bg-input/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-label="Status"
      >
        <component
          :is="FORGE_STATUS_ICONS[current.state]"
          v-if="current"
          class="size-3.5 shrink-0"
          :style="{ color: current.color ?? undefined }"
        />
        <span class="min-w-0 flex-1 truncate text-left">{{ current?.label ?? "None" }}</span>
        <ChevronDown class="size-3.5 shrink-0 opacity-50" />
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 flex max-h-(--reka-popover-content-available-height) w-(--reka-popover-trigger-width) min-w-56 flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <p class="px-2 pt-1 pb-1.5 text-xs font-semibold">
          Select status
        </p>
        <label class="mb-1 flex h-7 shrink-0 items-center gap-1.5 rounded-sm border px-2 focus-within:border-ring">
          <Search class="size-3.5 shrink-0 text-muted-foreground" />
          <input
            v-model="search"
            class="min-w-0 flex-1 bg-transparent text-sm outline-none"
            placeholder="Search"
            aria-label="Search the statuses"
          >
        </label>
        <p
          v-if="!shown.length"
          class="px-2 py-1.5 text-sm text-muted-foreground"
        >
          Nothing matches.
        </p>
        <div
          v-else
          class="min-h-0 overflow-y-auto"
          role="listbox"
          aria-label="Statuses"
        >
          <button
            v-for="status in shown"
            :key="status.id"
            type="button"
            role="option"
            :aria-selected="status.id === chosen"
            class="flex w-full min-w-0 items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
            @click="choose(status.id)"
          >
            <Check
              class="size-3.5 shrink-0"
              :class="status.id === chosen ? 'opacity-100' : 'opacity-0'"
            />
            <component
              :is="FORGE_STATUS_ICONS[status.state]"
              class="size-3.5 shrink-0"
              :style="{ color: status.color ?? undefined }"
            />
            <span class="min-w-0 truncate">{{ status.label }}</span>
          </button>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

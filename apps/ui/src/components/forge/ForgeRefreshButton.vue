<script setup lang="ts">
import { computed } from 'vue'
import { useIntervalFn, useNow } from '@vueuse/core'
import { ChevronDown, RotateCw } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import type { ForgeItemsPayload } from '@appsys-sas/devtool-shared'
import { Button } from '@/components/ui/button'
import { askRefresh, useRefreshChoice } from '@/composables/useForgeRefresh'
import { formatRelativeDate } from '@/lib/format'
import { LIST_REFRESHES } from '@/lib/forge-refresh'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The items of the integration, as last read. */
  state: ForgeItemsPayload | null
}>()

/** The time, every second, so that how long ago the items were read follows it. */
const now = useNow({ scheduler: tick => useIntervalFn(tick, 1000) })
const { choice, refresh } = useRefreshChoice(() => props.state?.kind ?? 'pullRequests')
const intervalTitle = computed(() => (refresh.value.seconds ? `Read again every ${refresh.value.label}` : 'Read again only when opened'))
const readTitle = computed(() => {
  if (props.state?.loading) {
    return 'Reading'
  }
  return props.state?.updatedAt ? `Read them again now, last read at ${new Date(props.state.updatedAt).toLocaleTimeString()}` : 'Read them again now'
})

/**
 * Reads the items of the integration again now, and what the page shows of them.
 * @param key The integration.
 */
function readNow (key: string): void {
  wsStore.forgeItemsRefresh(key)
  askRefresh(key)
}
</script>

<template>
  <span
    v-if="state?.updatedAt"
    class="text-xs whitespace-nowrap text-muted-foreground @max-5xl/forge-bar:hidden"
    :title="new Date(state.updatedAt).toLocaleString()"
  >Read {{ formatRelativeDate(state.updatedAt, now.getTime()) }}</span>
  <div
    v-if="state"
    class="flex shrink-0 items-center rounded-md border"
  >
    <Button
      size="sm"
      variant="ghost"
      class="h-7 gap-1.5 rounded-r-none px-2 text-xs"
      :title="readTitle"
      aria-label="Refresh"
      :disabled="state.loading"
      @click="readNow(state.key)"
    >
      <RotateCw
        class="size-3.5"
        :class="state.loading && 'animate-spin'"
      />
      <span class="@max-4xl/forge-bar:hidden">Refresh</span>
    </Button>
    <DropdownMenuRoot>
      <DropdownMenuTrigger as-child>
        <Button
          size="sm"
          variant="ghost"
          class="h-7 gap-1 rounded-l-none border-l px-1.5 text-xs tabular-nums"
          :title="intervalTitle"
          :aria-label="intervalTitle"
        >
          {{ refresh.label }}
          <ChevronDown class="size-3 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          align="end"
          :side-offset="4"
          :collision-padding="8"
          class="z-50 min-w-20 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <DropdownMenuRadioGroup v-model="choice">
            <DropdownMenuRadioItem
              v-for="entry in LIST_REFRESHES"
              :key="entry.value"
              :value="entry.value"
              class="flex cursor-pointer items-center rounded-sm px-2 py-1.5 text-sm tabular-nums outline-none data-[highlighted]:bg-accent/60 data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground"
            >
              {{ entry.label }}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  </div>
</template>

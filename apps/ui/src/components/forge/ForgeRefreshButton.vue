<script setup lang="ts">
import { useIntervalFn, useNow } from '@vueuse/core'
import { RotateCw } from '@lucide/vue'
import type { ForgeItemsPayload } from '@appsys-sas/devtool-shared'
import { Button } from '@/components/ui/button'
import { formatRelativeDate } from '@/lib/format'
import wsStore from '@/stores/ws'

defineProps<{
  /** The items of the integration, as last read. */
  state: ForgeItemsPayload | null
}>()

/** The time, every second, so that how long ago the items were read follows it. */
const now = useNow({ scheduler: tick => useIntervalFn(tick, 1000) })
</script>

<template>
  <span
    v-if="state?.updatedAt"
    class="text-xs whitespace-nowrap text-muted-foreground"
    :title="new Date(state.updatedAt).toLocaleString()"
  >Read {{ formatRelativeDate(state.updatedAt, now.getTime()) }}</span>
  <Button
    v-if="state"
    size="icon"
    variant="ghost"
    class="size-7"
    :title="state.loading ? 'Reading' : 'Read them again'"
    :disabled="state.loading"
    @click="wsStore.forgeItemsRefresh(state.key)"
  >
    <RotateCw
      class="size-3.5"
      :class="state.loading && 'animate-spin'"
    />
  </Button>
</template>

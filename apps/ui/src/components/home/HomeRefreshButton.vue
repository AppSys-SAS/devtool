<script setup lang="ts">
import { computed } from 'vue'
import { useIntervalFn, useNow } from '@vueuse/core'
import { RotateCw } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { formatRelativeDate } from '@/lib/format'
import type { HomeRepository } from '@/lib/home'
import wsStore from '@/stores/ws'

const { repositories } = defineProps<{
  /** The repositories of the block, read again by the button. */
  repositories: HomeRepository[]
}>()

/** How often how long ago the items were read is told again, in milliseconds. */
const TOLD_EVERY_MS = 10_000

const now = useNow({ scheduler: tick => useIntervalFn(tick, TOLD_EVERY_MS) })
const unread = computed(() => repositories.filter(repository => repository.unread).length)
const reading = computed(() => unread.value > 0 || repositories.some(repository => repository.reading))
/** When the repository read the longest ago was. */
const readAt = computed(() => repositories.flatMap(repository => repository.readAt ?? []).sort()[0] ?? null)

/**
 * Reads the items of every repository again.
 */
function refresh (): void {
  repositories.flatMap(repository => repository.keys).forEach(key => wsStore.forgeItemsRefresh(key))
}
</script>

<template>
  <span
    v-if="unread"
    class="truncate text-xs font-normal text-muted-foreground tabular-nums"
  >{{ repositories.length > 1 ? `Reading ${repositories.length - unread} of ${repositories.length} repositories` : 'Reading' }}</span>
  <span
    v-else-if="readAt"
    class="truncate text-xs font-normal text-muted-foreground"
    :title="new Date(readAt).toLocaleString()"
  >Read {{ formatRelativeDate(readAt, Math.max(now.getTime(), Date.parse(readAt))) }}</span>
  <Button
    size="icon-sm"
    variant="ghost"
    class="size-7"
    :title="reading ? 'Reading' : 'Read them again now'"
    aria-label="Refresh"
    :disabled="reading"
    @click="refresh"
  >
    <RotateCw
      class="size-3.5"
      :class="reading && 'animate-spin'"
    />
  </Button>
</template>

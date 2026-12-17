<script setup lang="ts">
import { cn } from '@/lib/utils'

withDefaults(defineProps<{
  /** What is being read, told to screen readers. */
  label: string
  /** How many rows stand for the content. */
  rows?: number
  /** Whether each row starts with an icon. */
  icon?: boolean
  /** Whether each row holds a second, shorter line. */
  twoLines?: boolean
  /** Whether the rows are as tight as the lines of a text. */
  dense?: boolean
}>(), { rows: 6, icon: false, twoLines: false, dense: false })

/** The width of the text of each row, in percent, the rows taking them in turn. */
const WIDTHS = [62, 48, 71, 39, 56, 66, 44, 58]
</script>

<template>
  <div
    role="status"
    :aria-label="label"
    :class="cn('appear-late flex flex-col p-1', dense ? 'gap-0.5' : 'gap-1')"
  >
    <div
      v-for="row in rows"
      :key="row"
      :class="cn('flex shrink-0 items-center gap-2 px-1.5', dense ? 'h-5' : twoLines ? 'h-11' : 'h-7')"
    >
      <span
        v-if="icon"
        class="size-3.5 shrink-0 animate-pulse rounded-sm bg-foreground/10"
        :style="{ animationDelay: `${row * 90}ms` }"
      />
      <span class="flex min-w-0 flex-1 flex-col gap-1.5">
        <span
          :class="cn('animate-pulse rounded bg-foreground/10', dense ? 'h-2.5' : 'h-3')"
          :style="{ width: `${WIDTHS[(row - 1) % WIDTHS.length]}%`, animationDelay: `${row * 90}ms` }"
        />
        <span
          v-if="twoLines"
          class="h-2.5 w-1/3 animate-pulse rounded bg-foreground/5"
          :style="{ animationDelay: `${row * 90}ms` }"
        />
      </span>
    </div>
  </div>
</template>

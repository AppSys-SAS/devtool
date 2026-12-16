<script setup lang="ts">
import type { Component } from 'vue'
import { ContextMenuContent, ContextMenuItem, ContextMenuPortal, ContextMenuRoot, ContextMenuSeparator, ContextMenuTrigger } from 'reka-ui'
import { cn } from '@/lib/utils'

/** An entry of the menu, or a separator. */
export type ContextMenuEntry
  = | { label: string, icon?: Component, destructive?: boolean, disabled?: boolean, run: () => void }
    | 'separator'

defineProps<{
  /** The entries, in order; none leaves the menu of the browser. */
  entries: ContextMenuEntry[]
}>()
</script>

<template>
  <ContextMenuRoot>
    <ContextMenuTrigger
      as-child
      :disabled="!entries.length"
    >
      <slot />
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent
        :collision-padding="8"
        class="z-50 min-w-44 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <template
          v-for="(entry, index) in entries"
          :key="index"
        >
          <ContextMenuSeparator
            v-if="entry === 'separator'"
            class="my-1 h-px bg-border"
          />
          <ContextMenuItem
            v-else
            :disabled="entry.disabled"
            :class="cn('flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground', entry.destructive && 'text-destructive data-[highlighted]:text-destructive')"
            @select="entry.run"
          >
            <component
              :is="entry.icon"
              v-if="entry.icon"
              class="size-3.5 shrink-0"
            />
            {{ entry.label }}
          </ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
